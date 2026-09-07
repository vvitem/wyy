import { getCurrentWindow } from "@tauri-apps/api/window";
import type { PointerEvent } from "react";

export const isTauriRuntime = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Start OS window drag from a pointerdown on a drag surface. */
export function onWindowDragPointerDown(e: PointerEvent) {
  if (e.button !== 0) return;
  if (e.detail > 1) return;
  if (!isTauriRuntime()) return;
  void getCurrentWindow().startDragging().catch(() => undefined);
}

export async function toggleWindowMaximize() {
  if (!isTauriRuntime()) return;
  const win = getCurrentWindow();
  await win.toggleMaximize();
}
