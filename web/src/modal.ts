import { useLayoutEffect, useRef } from "react";
export function useModal(open: boolean) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!open || !panel) return;
    // 固定背景，避免 iOS 在遮罩或短面板上滚动底层动态。
    // Nested confirmations leave the outer settings scroll lock intact.
    if (document.body.classList.contains("settings-open")) {
      panel.showModal();
      return () => panel.close();
    }
    const y = window.scrollY;
    const body = document.body;
    body.style.setProperty("--settings-offset", -y + "px");
    body.classList.add("settings-open");
    panel.showModal();
    return () => {
      panel.close();
      body.classList.remove("settings-open");
      body.style.removeProperty("--settings-offset");
      window.scrollTo(0, y);
    };
  }, [open]);
  return dialog;
}
