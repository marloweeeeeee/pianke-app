import { useLayoutEffect, useState, useRef } from "react";
import { useModal } from "./modal";

type Question = {
  title: string;
  detail: string;
  action: string;
  danger: boolean;
  resolve: (yes: boolean) => void;
};
let present: ((question: Question) => void) | undefined;

// One prompt at a time. Only an explicit action resolves to true.
export function ask(
  title: string,
  detail: string,
  action: string,
  danger = false,
) {
  return new Promise<boolean>((resolve) => {
    if (!present) return resolve(false);
    present({ title, detail, action, danger, resolve });
  });
}

export function Confirmation() {
  const [question, set] = useState<Question>();
  const dialog = useModal(!!question);
  const pending = useRef<Question | undefined>(undefined);
  useLayoutEffect(() => {
    present = (q) => {
      if (pending.current) {
        q.resolve(false);
        return;
      }
      pending.current = q;
      set(q);
    };
    return () => {
      present = undefined;
      pending.current?.resolve(false);
    };
  }, []);
  function finish(yes = false) {
    pending.current?.resolve(yes);
    pending.current = undefined;
    set(undefined);
  }
  return (
    <dialog
      ref={dialog}
      className="confirmation"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-detail"
      onCancel={(e) => {
        e.preventDefault();
        finish();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) finish();
      }}
    >
      {question && (
        <div>
          <h2 id="confirm-title">{question.title}</h2>
          <p id="confirm-detail">{question.detail}</p>
          <div className="row">
            <button type="button" onClick={() => finish()}>
              取消
            </button>
            <button
              type="button"
              className={question.danger ? "primary destructive" : "primary"}
              onClick={() => finish(true)}
            >
              {question.action}
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}

// Keep native validity checks and present only the first error inline.
export function inlineError(warn: (text: string) => void) {
  return (e: React.InvalidEvent<HTMLFormElement>) => {
    e.preventDefault();
    const input = e.target as HTMLInputElement;
    if (input !== input.form?.querySelector(":invalid")) return;
    input.focus();
    warn(
      input.validity.tooShort
        ? "密码至少需要 10 个字符。"
        : "请填写" + (input.labels?.[0]?.textContent?.trim() || "此项") + "。",
    );
  };
}
