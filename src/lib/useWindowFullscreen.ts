import { useCallback, useEffect, useState } from "react";

const isTauri = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function setFullscreenClass(on: boolean) {
  document.documentElement.classList.toggle("is-window-fullscreen", on);
}

/** Toggle main window fullscreen (Tauri). No-op in browser-only preview. */
export function useWindowFullscreen() {
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().isFullscreen())
      .then((v) => {
        if (!cancelled) {
          setFullscreen(!!v);
          setFullscreenClass(!!v);
        }
      })
      .catch(() => {
        /* ignore */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = useCallback(async () => {
    if (!isTauri()) {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
        setFullscreen(true);
        setFullscreenClass(true);
      } else {
        await document.exitFullscreen?.();
        setFullscreen(false);
        setFullscreenClass(false);
      }
      return;
    }
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const win = getCurrentWindow();
      const next = !(await win.isFullscreen());
      await win.setFullscreen(next);
      setFullscreen(next);
      setFullscreenClass(next);
    } catch {
      /* ignore */
    }
  }, []);

  return { fullscreen, toggle };
}
