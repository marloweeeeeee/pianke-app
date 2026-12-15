import { useState, useEffect } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { MonthPicker } from "./month";
import { photoURL } from "./api";
export type Summary = {
  counts: Record<string, number>;
  total: number;
  photos: number;
  days: number;
  memories: { date: string; text: string; photo: string }[];
};
const pad = (n: number) => String(n).padStart(2, "0");
export function localDay(d: Date) {
  return [
    String(d.getFullYear()).padStart(4, "0"),
    pad(d.getMonth() + 1),
    pad(d.getDate()),
  ].join("-");
}
export function useClock() {
  const read = () => ({
    today: localDay(new Date()),
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const [clock, set] = useState(read);
  useEffect(() => {
    const update = () => {
      const next = read();
      set((prev) =>
        prev.today === next.today && prev.zone === next.zone ? prev : next,
      );
    };
    const timer = setInterval(update, 30000);
    window.addEventListener("focus", update);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, []);
  return clock;
}
export function Memories({
  items,
  open,
}: {
  items: Summary["memories"];
  open: (day: string) => void;
}) {
  const [index, set] = useState(0);
  const [paused, pause] = useState(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  useEffect(() => {
    if (paused || items.length < 2) return;
    const timer = setInterval(() => set((i) => (i + 1) % items.length), 7000);
    return () => clearInterval(timer);
  }, [items.length, paused]);
  const m = items[index % items.length];
  if (!m) return null;
  return (
    <aside className="row memory">
      <button onClick={() => open(m.date)}>
        {m.photo && <img alt="" src={photoURL(m.photo) + "?size=thumb"} />}
        <span>
          <small>
            {Number(m.date.slice(0, 4)) === new Date().getFullYear() - 1
              ? "去年今日"
              : "往年今日"}{" "}
            · {m.date}
          </small>
          {m.text || "那天的照片"}
        </span>
      </button>
      {items.length > 1 && (
        <button
          aria-label={paused ? "继续轮播" : "暂停轮播"}
          onClick={() => pause(!paused)}
        >
          {paused ? <Play size={16} /> : <Pause size={16} />}
        </button>
      )}
    </aside>
  );
}
export function Calendar({
  day,
  open,
  data,
  today,
}: {
  day: string;
  open: (d: string) => void;
  data: Summary;
  today: string;
}) {
  const [, m] = day.split("-").map(Number);
  const first = new Date(day.slice(0, 7) + "-01T12:00:00");
  const last = new Date(first);
  last.setMonth(m, 0);
  const length = last.getDate();
  const shift = (n: number) => {
    const next = new Date(first);
    next.setMonth(m - 1 + n);
    open(localDay(next));
  };
  return (
    <section className="calendar" aria-label="日历">
      <div className="calendarBar">
        <button
          aria-label="上个月"
          disabled={day.startsWith("0001-01")}
          onClick={() => shift(-1)}
        >
          <ChevronLeft size={19} />
        </button>
        <MonthPicker
          label="跳转年月"
          value={day.slice(0, 7)}
          choose={(v) => open(v + "-01")}
        />
        <button className="today" onClick={() => open(today)}>
          今天
        </button>
        <button
          aria-label="下个月"
          disabled={day.startsWith("9999-12")}
          onClick={() => shift(1)}
        >
          <ChevronRight size={19} />
        </button>
      </div>
      <div className="week">
        {"一二三四五六日".split("").map((x) => (
          <small key={x}>{x}</small>
        ))}
        {Array.from({ length }, (_, i) => {
          const date = day.slice(0, 8) + pad(i + 1);
          const count = data.counts[date] || 0;
          return (
            <button
              key={date}
              style={
                i === 0
                  ? {
                      gridColumnStart: ((first.getDay() + 6) % 7) + 1,
                    }
                  : undefined
              }
              aria-label={date + "，" + count + " 条"}
              aria-current={date === today ? "date" : undefined}
              aria-pressed={date === day}
              onClick={() => open(date)}
            >
              {i + 1}
              <small>{count || " "}</small>
            </button>
          );
        })}
      </div>
      <div className="totals">
        动态 · {data.days} 天　{data.total} 条记录　{data.photos} 张照片
      </div>
    </section>
  );
}

// Use local noon so a UTC conversion cannot move the masthead to yesterday.
function lunarDate(date: Date) {
  const calendar = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", {
    month: "long",
    day: "numeric",
  });
  if (calendar.resolvedOptions().calendar !== "chinese") return "";
  const parts = calendar.formatToParts(date);
  const month = parts.find((p) => p.type === "month")?.value;
  const day = Number(parts.find((p) => p.type === "day")?.value);
  if (!month || !day) return "";
  const name =
    day === 20
      ? "二十"
      : day === 30
        ? "三十"
        : ["初", "十", "廿"][Math.floor((day - 1) / 10)] +
          "一二三四五六七八九十"[(day - 1) % 10];
  return "农历" + month + name;
}
export function Masthead({ today }: { today: string }) {
  const date = new Date(today + "T12:00:00");
  return (
    <div className="masthead">
      <span>
        {date.getFullYear()} 年 {date.getMonth() + 1} 月 {date.getDate()} 日 ·
        星期{"日一二三四五六"[date.getDay()]}
      </span>
      <small>{lunarDate(date)}</small>
      <span>一些随手写下的只言片语</span>
    </div>
  );
}

export function monthLabel(d: Date) {
  return d.getFullYear() + "年" + (d.getMonth() + 1) + "月";
}
export function DayHeading({
  d,
  date,
  newMonth,
}: {
  d: Date;
  date: string;
  newMonth: boolean;
}) {
  return (
    <h2 aria-label={date}>
      {newMonth && <span>{monthLabel(d)}</span>}
      <b>{String(d.getDate()).padStart(2, "0")}</b>星期
      {"日一二三四五六"[d.getDay()]}
    </h2>
  );
}
