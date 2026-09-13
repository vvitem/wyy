import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { Track } from "../lib/types";
import { CoverArt } from "./CoverArt";
import "./QueueDrawer.css";

interface Props {
  open: boolean;
  queue: Track[];
  currentId: string | null;
  onClose: () => void;
  onJump: (index: number) => void;
}

export function QueueDrawer({
  open,
  queue,
  currentId,
  onClose,
  onJump,
}: Props) {
  const activeItemRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;

    const sidebar = document.querySelector(".sidebar");
    const accountDock = document.querySelector(".account-dock");
    const shell = document.querySelector(".shell");
    const observer = new MutationObserver((mutations) => {
      const navigationChanged = mutations.some((mutation) => {
        if (mutation.type !== "attributes") return false;
        const target = mutation.target as HTMLElement;
        if (target === shell && mutation.attributeName === "class") return true;
        return target.matches(
          ".sidebar__link, .sidebar__playlist-row, .account-dock__settings",
        );
      });
      if (navigationChanged) onClose();
    });

    if (sidebar) {
      observer.observe(sidebar, {
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "aria-current"],
      });
    }
    if (accountDock) {
      observer.observe(accountDock, {
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "aria-pressed"],
      });
    }
    if (shell) {
      observer.observe(shell, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }

    return () => observer.disconnect();
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !currentId) return;
    activeItemRef.current?.scrollIntoView({ block: "nearest" });
  }, [open, currentId]);

  const drawer = (
    <>
      <div
        className={`queue-scrim ${open ? "is-open" : ""}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={`queue-drawer ${open ? "is-open" : ""}`}
        aria-hidden={!open}
        aria-label="播放队列"
      >
        <header className="queue-drawer__head">
          <div className="queue-drawer__heading">
            <h2>播放队列</h2>
            <p>{queue.length} 首</p>
          </div>
          <button
            type="button"
            className="queue-drawer__close"
            onClick={onClose}
            aria-label="关闭播放队列"
            tabIndex={open ? 0 : -1}
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              aria-hidden="true"
              focusable="false"
            >
              <path
                d="M6.5 6.5l11 11m0-11-11 11"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </header>
        <ul className="queue-drawer__list scroll-area">
          {queue.map((track, index) => {
            const active = track.id === currentId;
            return (
              <li key={`${track.id}-${index}`}>
                <button
                  ref={active ? activeItemRef : undefined}
                  type="button"
                  className={`queue-item ${active ? "is-active" : ""}`}
                  onClick={() => onJump(index)}
                  aria-current={active ? "true" : undefined}
                  tabIndex={open ? 0 : -1}
                >
                  <CoverArt track={track} size={40} />
                  <span className="queue-item__meta">
                    <span className="queue-item__title">
                      {active ? "正在播放 · " : ""}
                      {track.name}
                    </span>
                    <span className="queue-item__artists">
                      {track.artists.join(" / ")}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
          {queue.length === 0 ? (
            <li className="queue-empty">队列为空 — 从发现页点一首开始</li>
          ) : null}
        </ul>
      </aside>
    </>
  );

  // `.shell` is transformed to keep the native rounded window clipped. A
  // transformed ancestor becomes the containing block for `position: fixed`,
  // which can make this drawer stop at the grid content edge and leave a blank
  // strip on the right. Portal the overlay to `body` so fixed positioning is
  // always relative to the actual WebView viewport and never participates in
  // the app grid layout.
  return createPortal(drawer, document.body);
}
