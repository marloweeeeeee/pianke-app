import { MonthPicker } from "./month";
import { useEffect, useState } from "react";

export type Filters = {
  query?: string;
  location?: string;
  from?: string;
  until?: string;
  photos?: boolean;
  audio?: boolean;
};

export function SearchForm({
  apply,
  day,
}: {
  apply: (filters: Filters) => void;
  day: string;
}) {
  const [from, setFrom] = useState(""),
    [until, setUntil] = useState("");
  const [error, warn] = useState("");
  return (
    <form
      className="search"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const read = (key: string) => String(data.get(key) ?? "").trim();
        const query = read("q");
        if (from && until && from > until) {
          warn("开始日期不能晚于结束日期。");
          return;
        }
        if (new TextEncoder().encode(query).length > 512) {
          warn("关键词太长，请缩短后再搜索。");
          return;
        }
        warn("");
        apply({
          query,
          from,
          until,
          location: read("location"),
          photos: data.has("photos"),
          audio: data.has("audio"),
        });
      }}
      onReset={() => {
        warn("");
        setFrom("");
        setUntil("");
        apply({});
      }}
    >
      <div className="row">
        <input
          aria-label="关键词"
          autoFocus
          name="q"
          type="search"
          placeholder="搜索记录中的文字"
        />
        <button>搜索</button>
      </div>
      <details>
        <summary>筛选条件</summary>
        <div className="range">
          <MonthPicker
            dayPicker
            label="开始日期"
            value={from}
            choose={setFrom}
          />
          <MonthPicker
            dayPicker
            label="结束日期"
            value={until}
            choose={setUntil}
          />
        </div>
        {day && <small>不填日期时仅搜索 {day}。指定范围后跨天搜索。</small>}
        <input
          name="location"
          aria-label="地点包含"
          maxLength={80}
          placeholder="地点名称"
        />
        <div className="row">
          <label>
            <input type="checkbox" name="photos" />
            有照片
          </label>
          <label>
            <input type="checkbox" name="audio" />
            有录音
          </label>
          <button type="reset">清空</button>
        </div>
      </details>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

// The bookmark is a passive indicator. Read the first visible row via binary
// search, without walking every loaded record on each scroll event.
export function Bookmark({ scope }: { scope: string }) {
  const [label, set] = useState("");
  const [fading, fade] = useState(false);
  useEffect(() => {
    let frame = 0,
      timer = 0;
    function update() {
      frame = 0;
      const rows = document.getElementsByClassName("dated");
      let lo = 0,
        hi = rows.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (rows[mid].getBoundingClientRect().bottom <= 0) lo = mid + 1;
        else hi = mid;
      }
      const first = rows[lo] as HTMLElement | undefined;
      set(
        first && first.getBoundingClientRect().top < 80
          ? (first.dataset.month ?? "")
          : "",
      );
      window.clearTimeout(timer);
      fade(false);
      timer = window.setTimeout(() => {
        fade(true);
        timer = window.setTimeout(() => set(""), 180);
      }, 1020);
    }
    function scroll() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    set("");
    window.addEventListener("scroll", scroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", scroll);
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [scope]);
  return label ? (
    <span className="bookmark" data-fading={fading} aria-hidden="true">
      {label}
    </span>
  ) : null;
}

// Keep the first surviving visible record in place on browsers without native
// scroll anchoring. A scroll or navigation during the request wins.
export function captureReadingPosition() {
  const y = window.scrollY;
  if (y < 80 || document.querySelector("dialog[open],.yarl__root")) return;
  const visible = Array.from(
    document.querySelectorAll<HTMLElement>("[data-record],.album .cell"),
  )
    .map((node) => ({ node, rect: node.getBoundingClientRect() }))
    .filter(({ rect }) => rect.bottom > 0 && rect.top < innerHeight);
  return () => {
    if (
      window.scrollY !== y ||
      document.querySelector("dialog[open],.yarl__root")
    )
      return;
    const anchor = visible.find(
      ({ node }) => node.isConnected && node.getClientRects().length,
    );
    if (anchor)
      window.scrollBy(
        0,
        anchor.node.getBoundingClientRect().top - anchor.rect.top,
      );
  };
}
