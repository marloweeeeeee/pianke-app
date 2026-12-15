import { Preuploads } from "./preupload";
import { Reference } from "./content";
import { preparePhotos, totalError, totalLimit } from "./photo-input";
import { useVoice } from "./voice";
import { PlaceEditor } from "./place";
import type { Place } from "./api";
import { useEffect, useRef, useState } from "react";
import { ImageIcon } from "lucide-react";
import { type Entry, request, message, StagedPhotoExpired } from "./api";
import { Photos } from "./photos";

type Photo = { file: File; src: string; converted: boolean };
export function Compose({
  place,
  locate,
  csrf,
  onPosted,
  active,
  source,
  cancel,
}: {
  place?: Place;
  locate: (place?: Place) => void;
  csrf: string;
  active: boolean;
  source?: Entry;
  cancel: () => void;
  onPosted: () => void;
}) {
  const voice = useVoice(active);
  const [session, reset] = useState(0);

  const [body, write] = useState("");
  const [photos, set] = useState<Photo[]>([]);
  const [busy, working] = useState(false);
  const [error, warn] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const uid = useRef("");
  useEffect(() => {
    uid.current = "";
  }, [source, voice.file, place]);
  const live = useRef(new Set<string>());
  function release() {
    for (const url of live.current) URL.revokeObjectURL(url);
    live.current.clear();
  }
  useEffect(() => release, []);
  function change(list: Photo[]) {
    uid.current = "";
    set(list);
    warn("");
  }
  const [pending, show] = useState<string[]>([]);
  const preparation = useRef<Promise<Photo[] | undefined> | null>(null);
  const [uploads] = useState(() => new Preuploads(csrf));
  useEffect(() => {
    const abandon = () => uploads.clear();
    window.addEventListener("pagehide", abandon);
    return () => {
      window.removeEventListener("pagehide", abandon);
      abandon();
    };
  }, [uploads]);
  const checking = pending.length > 0;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const photoBytes = photos.reduce((n, p) => n + p.file.size, 0);

  const copies = photos.filter((p) => p.converted).length;
  async function add(files: FileList | null) {
    if (!files?.length || busy || checking) return;
    if (photos.length + files.length > 9) {
      warn(
        "一次最多发 9 张照片，已选 " +
          photos.length +
          " 张，本次又选了 " +
          files.length +
          " 张。",
      );
      return;
    }
    const batch = Array.from(files);
    // All native previews are independent of compression and upload.
    const previews = batch.map((file) => {
      if (file.size > 64 * 1024 * 1024) return "";
      const url = URL.createObjectURL(file);
      live.current.add(url);
      return url;
    });
    show(previews);
    warn("");
    const ready = [...photos];
    let next = 0;
    const job = preparePhotos(
      batch,
      photos.length,
      photoBytes,
      (item) => {
        const url = previews[next++];
        if (url) {
          URL.revokeObjectURL(url);
          live.current.delete(url);
        }
        if (!mounted.current) return;
        show((rest) => rest.slice(1));
        if (!item) return;
        const src = URL.createObjectURL(item.display ?? item.file);
        live.current.add(src);
        uid.current = "";
        uploads.add(src, item.file);
        ready.push({ file: item.file, converted: item.converted, src });
        set([...ready]);
      },
      () => !mounted.current,
    )
      .then((error) => {
        if (error) {
          warn(error);
          return undefined;
        }
        return ready;
      })
      .catch(() => {
        warn("照片读取失败，请重新选择。");
        return undefined;
      });
    preparation.current = job;
    await job;
    preparation.current = null;
    show([]);
  }
  const empty =
    voice.recording ||
    (!body.trim() && !photos.length && !voice.file && !checking);
  async function post() {
    if (!active || empty || busy) return;
    working(true);
    warn("");
    try {
      // A publish click covers exactly the selected batch. Never silently
      // submit a partial post if decoding fails after the click.
      const selected = preparation.current ? await preparation.current : photos;
      if (!selected || !mounted.current) return;
      const used = selected.reduce(
        (sum, p) => sum + p.file.size,
        voice.file?.size ?? 0,
      );
      if (used > totalLimit) {
        warn(totalError(used));
        return;
      }
      uid.current ||= crypto.randomUUID();
      await uploads.ready();
      if (!mounted.current) return;
      const postID = uid.current;
      const submit = async (useTickets: boolean) => {
        const form = new FormData();
        form.append(
          "meta",
          JSON.stringify({
            uid: postID,
            ref: source?.uid,
            place,
            body,
            zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          }),
        );
        for (const p of selected) {
          const ticket = useTickets && uploads.ticket(p.src);
          if (ticket) form.append("staged", ticket);
          else form.append("photo", p.file);
        }
        if (voice.file) form.append("audio", voice.file);
        const result = await request<{ uid: string }>("entries", csrf, form);
        if (result?.uid !== postID)
          throw new Error("未收到发布确认，请先核对动态。");
      };
      try {
        await submit(true);
      } catch (e) {
        // 410 is returned before any record is written. Never retry an ambiguous response.
        if (!(e instanceof StagedPhotoExpired) || !mounted.current) throw e;
        uploads.clear();
        await submit(false);
      }
      uploads.clear(true);
      release();
      write("");
      change([]);
      locate(undefined);
      voice.clear();
      reset((n) => n + 1);
      onPosted();
    } catch (e) {
      warn(message(e));
    } finally {
      working(false);
    }
  }
  // Portal form submissions bubble through React. Publishing is an explicit
  // action, never a generic submit handler on the composer.
  return (
    <fieldset
      className="writer"
      disabled={busy}
      aria-busy={checking || busy}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        add(e.dataTransfer.files);
      }}
    >
      <textarea
        aria-label="记录内容"
        placeholder="记录此刻…"
        value={body}
        onChange={(e) => {
          uid.current = "";
          write(e.target.value);
        }}
        onKeyDown={(e) => {
          if (
            !e.nativeEvent.isComposing &&
            !e.repeat &&
            e.nativeEvent.keyCode !== 229 &&
            e.key === "Enter" &&
            (e.ctrlKey || e.metaKey)
          ) {
            e.preventDefault();
            void post();
          }
        }}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault();
            add(e.clipboardData.files);
          }
        }}
      />
      <Photos
        pending={pending}
        urls={photos.map((p) => p.src)}
        remove={(i) => {
          uploads.remove(photos[i].src);
          URL.revokeObjectURL(photos[i].src);
          live.current.delete(photos[i].src);
          change(photos.filter((_, j) => j !== i));
        }}
        move={(i, j) => {
          if (i === j) return;
          const copy = [...photos];
          copy.splice(j, 0, ...copy.splice(i, 1));
          change(copy);
        }}
      />
      {voice.panel}
      {source && <Reference entry={source} cancel={cancel} />}
      {place && (
        <button
          type="button"
          className="place"
          onClick={() => locate(undefined)}
          aria-label="移除地点"
        >
          {place.name} ×
        </button>
      )}
      {photos.some((p) => p.file.type === "image/heic") && (
        <small className="place">HEIC 原件可能包含精确位置。</small>
      )}
      {copies > 0 && (
        <small className="place">
          {copies} 张将发布为静态副本，原图不变，副本尽量保留拍摄时间和位置。
        </small>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="row tools">
        <input
          hidden
          ref={input}
          type="file"
          disabled={checking}
          multiple
          accept="image/*"
          onChange={(e) => {
            add(e.target.files);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          disabled={checking}
          onClick={() => input.current?.click()}
        >
          <ImageIcon size={17} />
          照片
        </button>
        <PlaceEditor key={session + JSON.stringify(place)} change={locate} />
        {voice.control}
        <button
          type="button"
          className="primary"
          disabled={empty}
          onClick={() => void post()}
        >
          {busy ? "发布中…" : "发布"}
        </button>
      </div>
    </fieldset>
  );
}
