import { useRef, useState, useEffect } from "react";
import { X, ChevronLeft, ChevronRight } from "lucide-react";
import Lightbox, { type ControllerRef } from "yet-another-react-lightbox";
import Zoom from "yet-another-react-lightbox/plugins/zoom";
import "yet-another-react-lightbox/styles.css";

// Probe a tiny local still, not the device or browser name.
let nativeHEIC = false;
const probe = new Image();
probe.onload = () => {
  nativeHEIC = true;
};
probe.src = "/assets/probe.heic";

export function Photos({
  urls,
  pending: previews = [],
  album,
  openOriginal,
  move,
  remove,
}: {
  urls: string[];
  pending?: string[];
  album?: boolean;
  openOriginal?: (index: number) => void;
  move?: (a: number, b: number) => void;
  remove?: (i: number) => void;
}) {
  // A new upload can reorder an open album. Track the photo itself.
  const [current, select] = useState<string>();
  const index = current === undefined ? -1 : urls.indexOf(current);
  const controller = useRef<ControllerRef>(null);
  const origin = useRef("0px 0px");
  function set(i: number) {
    const rect = buttons.current[i]?.getBoundingClientRect();
    if (rect) {
      origin.current =
        rect.left +
        rect.width / 2 -
        innerWidth / 2 +
        "px " +
        (rect.top + rect.height / 2 - innerHeight / 2) +
        "px";
    }
    select(urls[i]);
  }
  useEffect(() => {
    if (index < 0) select(undefined);
  }, [index]);
  const start = useRef<{ x: number; y: number; i: number } | null>(null);
  const skip = useRef(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const zoom = useRef(1);
  const cancel = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  };
  useEffect(() => cancel, []);
  function close() {
    cancel();
    buttons.current[index]?.focus({ preventScroll: true });
    set(-1);
  }
  const pending = previews.length;
  const total = urls.length + pending;
  if (!total) return null;
  return (
    <div className={album ? "grid" : "grid n" + total}>
      {urls.map((url, i) => (
        <div key={url} className="cell">
          <button
            type="button"
            className={move ? "photo sortable" : "photo"}
            ref={(el) => {
              buttons.current[i] = el;
            }}
            aria-label={"预览照片 " + (i + 1)}
            onPointerDown={(e) => {
              if (!pending && move && e.isPrimary) {
                start.current = { x: e.clientX, y: e.clientY, i };
                e.currentTarget.setPointerCapture(e.pointerId);
              }
            }}
            onPointerCancel={() => (start.current = null)}
            onPointerUp={(e) => {
              const a = start.current;
              start.current = null;
              if (pending || !a || !move) return;
              if (Math.hypot(e.clientX - a.x, e.clientY - a.y) >= 10) {
                skip.current = performance.now() + 700;
                const dest = document
                  .elementFromPoint(e.clientX, e.clientY)
                  ?.closest("button");
                // Releasing over a published photo must not reorder the editor.
                const target = dest ? buttons.current.indexOf(dest) : -1;
                if (target >= 0) move(a.i, target);
              } else if (e.pointerType === "touch") {
                skip.current = performance.now() + 700;
                set(i);
              }
            }}
            onClick={(e) => {
              if (!e.detail || performance.now() > skip.current) set(i);
            }}
          >
            <img
              loading="lazy"
              decoding="async"
              draggable={false}
              alt=""
              src={move ? url : url + "?size=thumb"}
            />
          </button>
          {!pending && remove && (
            <button
              type="button"
              className="remove"
              aria-label={"移除照片 " + (i + 1)}
              onClick={() => remove(i)}
            >
              <X size={15} />
            </button>
          )}
          {!pending && move && urls.length > 1 && (
            <div className="reorder">
              {i > 0 && (
                <button
                  type="button"
                  aria-label={"前移照片 " + (i + 1)}
                  onClick={() => move(i, i - 1)}
                >
                  <ChevronLeft size={17} />
                </button>
              )}
              {i < urls.length - 1 && (
                <button
                  type="button"
                  aria-label={"后移照片 " + (i + 1)}
                  onClick={() => move(i, i + 1)}
                >
                  <ChevronRight size={17} />
                </button>
              )}
            </div>
          )}
        </div>
      ))}
      {previews.map((preview, i) => (
        <div
          className="preparing"
          key={preview || "pending" + i}
          aria-label={"正在处理照片 " + (urls.length + i + 1)}
        >
          {preview && (
            <img
              key={preview}
              src={preview}
              decoding="async"
              alt=""
              onError={(e) => (e.currentTarget.hidden = true)}
            />
          )}
        </div>
      ))}
      <Lightbox
        className="journalViewer"
        portal={{
          root: () =>
            buttons.current[index]?.closest("dialog[open]") ?? document.body,
        }}
        animation={{ fade: 200 }}
        styles={{ root: { "--yarl__thumb_offset": origin.current } }}
        render={{
          controls: () =>
            urls.length > 1 ? (
              <span className="photoCount">
                {index + 1} / {urls.length}
              </span>
            ) : null,
        }}
        toolbar={
          openOriginal
            ? {
                buttons: [
                  <button
                    type="button"
                    key="original"
                    className="yarl__button"
                    onClick={() => {
                      close();
                      openOriginal(index);
                    }}
                  >
                    查看原动态
                  </button>,
                  "close",
                ],
              }
            : undefined
        }
        open={index >= 0 && index < urls.length}
        close={close}
        zoom={{
          doubleTapDelay: 300,
          doubleClickDelay: 300,
          maxZoomPixelRatio: 3,
        }}
        on={{
          exiting: cancel,
          zoom: ({ zoom: z }) => {
            zoom.current = z;
            if (z > 1) cancel();
          },
          view: ({ index: i }) => {
            cancel();
            zoom.current = 1;
            set(i);
          },
          click: () => {
            if (timer.current !== undefined) {
              cancel();
              return;
            }
            if (zoom.current <= 1)
              timer.current = window.setTimeout(
                () => controller.current?.close(),
                320,
              );
          },
        }}
        index={Math.max(0, index)}
        slides={urls.map((src) => ({
          src: move || nativeHEIC ? src : src + "?size=view",
        }))}
        plugins={[Zoom]}
        controller={{
          ref: controller,
          closeOnBackdropClick: true,
          closeOnPullDown: true,
        }}
        carousel={{ finite: true, preload: 1 }}
        labels={{
          "Zoom in": "放大",
          "Zoom out": "缩小",
          Close: "关闭",
          Previous: "上一张",
          Next: "下一张",
        }}
      />
    </div>
  );
}
