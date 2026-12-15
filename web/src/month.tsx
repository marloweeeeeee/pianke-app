import { useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useModal } from "./modal";

// An empty month means the complete album. Navigation in the dialog stays
// local until a month is chosen, so cancellation never changes the feed.
export function MonthPicker({
  value,
  choose,
  label,
  dayPicker = false,
}: {
  value: string;
  choose: (month: string) => void;
  label: string;
  dayPicker?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [year, show] = useState(0);
  const [years, browse] = useState(false);
  const dialog = useModal(open);
  const [month, selectMonth] = useState(0);
  const [y, m] = value.split("-").map(Number);
  const start = Math.max(1, Math.min(9988, year - 6));
  const ym =
    String(year).padStart(4, "0") + "-" + String(month).padStart(2, "0");
  const first = new Date(ym + "-01T12:00:00Z");
  const last = new Date(first);
  last.setUTCMonth(month, 0);
  const title = dayPicker
    ? value || label
    : value
      ? y + " 年 " + m + " 月"
      : "全部照片";
  return (
    <>
      <button
        type="button"
        className="monthTrigger"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          show(y || new Date().getFullYear());
          selectMonth(dayPicker ? m || new Date().getMonth() + 1 : 0);
          browse(false);
          setOpen(true);
        }}
      >
        {title}
        <ChevronDown size={15} />
      </button>
      <dialog
        className="monthPicker"
        ref={dialog}
        aria-label={dayPicker ? label : "选择年月"}
        onCancel={() => setOpen(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) setOpen(false);
        }}
      >
        <div>
          <div className="row">
            <h2>{dayPicker ? label : years ? "选择年份" : "选择月份"}</h2>
            <button
              type="button"
              aria-label="关闭年月选择"
              onClick={() => setOpen(false)}
            >
              <X size={18} />
            </button>
          </div>
          {month ? (
            <>
              <div className="yearBar">
                <button
                  type="button"
                  aria-label="上个月"
                  disabled={year === 1 && month === 1}
                  onClick={() => {
                    if (month === 1) show(year - 1);
                    selectMonth(month === 1 ? 12 : month - 1);
                  }}
                >
                  <ChevronLeft size={18} />
                </button>
                <button
                  type="button"
                  aria-label="切换年月"
                  onClick={() => selectMonth(0)}
                >
                  {year} 年 {month} 月 <ChevronDown size={14} />
                </button>
                <button
                  type="button"
                  aria-label="下个月"
                  disabled={year === 9999 && month === 12}
                  onClick={() => {
                    if (month === 12) show(year + 1);
                    selectMonth(month === 12 ? 1 : month + 1);
                  }}
                >
                  <ChevronRight size={18} />
                </button>
              </div>
              <div className="week">
                {Array.from("一二三四五六日", (d) => (
                  <small key={d}>{d}</small>
                ))}
                {Array.from({ length: last.getUTCDate() }, (_, i) => {
                  const day = ym + "-" + String(i + 1).padStart(2, "0");
                  return (
                    <button
                      type="button"
                      key={day}
                      aria-label={day}
                      aria-pressed={day === value}
                      style={
                        i === 0
                          ? { gridColumn: ((first.getUTCDay() + 6) % 7) + 1 }
                          : undefined
                      }
                      onClick={() => {
                        choose(day);
                        setOpen(false);
                      }}
                    >
                      {i + 1}
                    </button>
                  );
                })}
              </div>
              {value && (
                <button
                  type="button"
                  onClick={() => {
                    choose("");
                    setOpen(false);
                  }}
                >
                  清除日期
                </button>
              )}
            </>
          ) : (
            <>
              <div className="yearBar">
                <button
                  type="button"
                  aria-label={years ? "前十二年" : "上一年"}
                  disabled={years ? start === 1 : year === 1}
                  onClick={() => show(Math.max(1, year - (years ? 12 : 1)))}
                >
                  <ChevronLeft size={18} />
                </button>
                <button
                  type="button"
                  aria-label={years ? "返回月份" : "选择年份"}
                  onClick={() => browse(!years)}
                >
                  {years ? start + " – " + (start + 11) : year + " 年"}
                  <ChevronDown size={14} />
                </button>
                <button
                  type="button"
                  aria-label={years ? "后十二年" : "下一年"}
                  disabled={years ? start === 9988 : year === 9999}
                  onClick={() => show(Math.min(9999, year + (years ? 12 : 1)))}
                >
                  <ChevronRight size={18} />
                </button>
              </div>
              <div className="months">
                {Array.from({ length: 12 }, (_, i) => {
                  const n = years ? start + i : i + 1;
                  return (
                    <button
                      type="button"
                      key={(years ? "y" : "m") + n}
                      aria-pressed={years ? n === year : year === y && n === m}
                      onClick={() => {
                        if (years) {
                          show(n);
                          browse(false);
                          return;
                        }
                        if (dayPicker) {
                          selectMonth(n);
                          return;
                        }
                        setOpen(false);
                        choose(
                          String(year).padStart(4, "0") +
                            "-" +
                            String(n).padStart(2, "0"),
                        );
                      }}
                    >
                      {years ? n : n + " 月"}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
