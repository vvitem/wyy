import { useCallback, useEffect, useState, type PointerEvent } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./TitleBar.css";

type Platform = "macos" | "windows" | "linux";

interface Props {
  title?: string;
  playing?: boolean;
}

function detectPlatform(): Platform {
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes("mac")) return "macos";
  if (ua.includes("win")) return "windows";
  return "linux";
}

const isTauri = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function TitleBar({ title = "WYYYY", playing = false }: Props) {
  const [platform] = useState<Platform>(() => detectPlatform());
  const [maximized, setMaximized] = useState(false);

  const refreshMaximized = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const win = getCurrentWindow();
      const [maxed, fs] = await Promise.all([
        win.isMaximized(),
        win.isFullscreen(),
      ]);
      setMaximized(maxed);
      document.documentElement.classList.toggle("is-window-tiled", maxed);
      document.documentElement.classList.toggle("is-window-fullscreen", fs);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    void refreshMaximized();
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    void win
      .onResized(() => {
        void refreshMaximized();
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, [refreshMaximized]);

  const minimize = async () => {
    if (!isTauri()) return;
    await getCurrentWindow().minimize();
  };

  const toggleMaximize = async () => {
    if (!isTauri()) return;
    await getCurrentWindow().toggleMaximize();
    await refreshMaximized();
  };

  const close = async () => {
    if (!isTauri()) return;
    await getCurrentWindow().close();
  };

  /**
   * Prefer startDragging on pointerdown — data-tauri-drag-region alone
   * flaps under overlays / WKWebView. Skip multi-click (zoom) and
   * non-primary buttons. Do not preventDefault — it cancels drag on macOS.
   */
  const onDragPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (e.detail > 1) return;
    if (!isTauri()) return;
    void getCurrentWindow().startDragging().catch(() => undefined);
  };

  const onDragDoubleClick = () => {
    void toggleMaximize();
  };

  const mac = platform === "macos";
  const controls = (
    <div
      className={`titlebar__controls ${mac ? "titlebar__controls--mac" : "titlebar__controls--win"}`}
      data-tauri-drag-region="false"
    >
      {mac ? (
        <>
          <button
            type="button"
            className="titlebar__light titlebar__light--close"
            aria-label="关闭"
            onClick={() => void close()}
          >
            <span className="titlebar__light-icon" aria-hidden>
              ×
            </span>
          </button>
          <button
            type="button"
            className="titlebar__light titlebar__light--min"
            aria-label="最小化"
            onClick={() => void minimize()}
          >
            <span className="titlebar__light-icon" aria-hidden>
              −
            </span>
          </button>
          <button
            type="button"
            className="titlebar__light titlebar__light--zoom"
            aria-label={maximized ? "还原" : "全屏缩放"}
            onClick={() => void toggleMaximize()}
          >
            <span className="titlebar__light-icon" aria-hidden>
              {maximized ? "□" : "+"}
            </span>
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            className="titlebar__winbtn"
            aria-label="最小化"
            onClick={() => void minimize()}
          >
            <span className="titlebar__glyph titlebar__glyph--min" aria-hidden />
          </button>
          <button
            type="button"
            className="titlebar__winbtn"
            aria-label={maximized ? "还原" : "最大化"}
            onClick={() => void toggleMaximize()}
          >
            <span
              className={`titlebar__glyph ${maximized ? "titlebar__glyph--restore" : "titlebar__glyph--max"}`}
              aria-hidden
            />
          </button>
          <button
            type="button"
            className="titlebar__winbtn titlebar__winbtn--close"
            aria-label="关闭"
            onClick={() => void close()}
          >
            <span className="titlebar__glyph titlebar__glyph--close" aria-hidden />
          </button>
        </>
      )}
    </div>
  );

  return (
    <header
      className={`titlebar titlebar--${platform} ${playing ? "is-playing" : ""} ${maximized ? "is-maximized" : ""}`}
      data-platform={platform}
    >
      {mac ? controls : null}
      <div
        className="titlebar__drag"
        data-tauri-drag-region
        onPointerDown={onDragPointerDown}
        onDoubleClick={onDragDoubleClick}
      >
        <p className="titlebar__label">{title}</p>
      </div>
      {!mac ? controls : null}
    </header>
  );
}
