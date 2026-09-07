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
  return (
    <>
      <div
        className={`queue-scrim ${open ? "is-open" : ""}`}
        onClick={onClose}
        aria-hidden={!open}
      />
      <aside
        className={`queue-drawer ${open ? "is-open" : ""}`}
        aria-hidden={!open}
        aria-label="播放队列"
      >
        <header className="queue-drawer__head">
          <div>
            <h2>播放队列</h2>
            <p>{queue.length} 首 · 当前置顶逻辑对齐 Kumone Up Next</p>
          </div>
          <button type="button" className="queue-drawer__close" onClick={onClose}>
            关闭
          </button>
        </header>
        <ul className="queue-drawer__list scroll-area">
          {queue.map((track, index) => {
            const active = track.id === currentId;
            return (
              <li key={`${track.id}-${index}`}>
                <button
                  type="button"
                  className={`queue-item ${active ? "is-active" : ""}`}
                  onClick={() => onJump(index)}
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
}
