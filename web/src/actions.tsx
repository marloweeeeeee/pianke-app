import { ask } from "./confirm";
import { useState, useRef, useEffect } from "react";
import {
  Quote,
  EllipsisVertical,
  Archive,
  ArchiveRestore,
  Trash2,
  Copy,
} from "lucide-react";

import { type Entry, message, request } from "./api";

export function Actions({
  entry,
  csrf,
  archived,
  quote,
  onManaged,
}: {
  entry: Entry;
  csrf: string;
  archived: boolean;
  onManaged: (uid: string) => Promise<void>;
  quote: (e: Entry) => void;
}) {
  const box = useRef<HTMLDetailsElement>(null);
  const [status, setStatus] = useState("");
  const [busy, working] = useState(false);
  const [open, show] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (box.current && !box.current.contains(e.target as Node))
        box.current.open = false;
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && box.current?.open) {
        box.current.open = false;
        box.current.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  async function act(action: "archive" | "restore" | "delete" | "copy") {
    if (busy) return;
    if (box.current) {
      box.current.open = false;
      if (action === "delete")
        box.current.querySelector("summary")?.focus({ preventScroll: true });
    }
    if (
      action === "delete" &&
      !(await ask(
        "删除这条记录？",
        "照片和录音也会一并删除，删除后无法恢复。",
        "永久删除",
        true,
      ))
    )
      return;
    working(true);
    setStatus("");
    try {
      if (action === "copy") {
        await navigator.clipboard.writeText(entry.body);
        setStatus("已复制");
        return;
      }
      await request("manage", csrf, { uid: entry.uid, action });
      await onManaged(entry.uid);
    } catch (e) {
      setStatus(action === "copy" ? "复制失败，请手动选择文字" : message(e));
    } finally {
      working(false);
    }
  }
  return (
    <div className="actions">
      <span role="status">{status}</span>
      <details ref={box} onToggle={(e) => show(e.currentTarget.open)}>
        <summary aria-label="更多" onClick={() => setStatus("")}>
          <EllipsisVertical size={16} />
        </summary>
        <div className="menu">
          {!archived && !entry.referenced && (
            <button
              disabled={busy}
              onClick={() => {
                if (box.current) box.current.open = false;
                quote(entry);
              }}
            >
              <Quote />
              引用
            </button>
          )}
          {!archived && entry.body && (
            <button disabled={busy} onClick={() => act("copy")}>
              <Copy />
              复制正文
            </button>
          )}
          <button
            disabled={busy}
            onClick={() => act(archived ? "restore" : "archive")}
          >
            {archived ? (
              <>
                <ArchiveRestore />
                恢复
              </>
            ) : (
              <>
                <Archive />
                归档
              </>
            )}
          </button>
          <button
            className="danger"
            disabled={busy}
            onClick={() => act("delete")}
          >
            <Trash2 />
            删除
          </button>
        </div>
      </details>
    </div>
  );
}
