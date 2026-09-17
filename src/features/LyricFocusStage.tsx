import { useLayoutEffect, useRef } from "react";

export interface LyricDisplayRow {
  timeMs: number;
  text: string;
  sub?: string;
}

interface Props {
  rows: LyricDisplayRow[];
  activeIndex: number;
  loading?: boolean;
  seeking?: boolean;
  onSeek: (timeMs: number) => void;
}

const CONTEXT_LINES = 3;

function ContextLine({
  row,
  depth,
  position,
  onSeek,
}: {
  row: LyricDisplayRow;
  depth: number;
  position: "past" | "next";
  onSeek: (timeMs: number) => void;
}) {
  return (
    <button
      type="button"
      className={`nowplaying__line is-${position}`}
      data-depth={Math.min(depth, CONTEXT_LINES)}
      data-lyric-time={row.timeMs}
      onClick={() => onSeek(row.timeMs)}
    >
      <span className="nowplaying__line-text">{row.text || "♪"}</span>
      {row.sub ? <span className="nowplaying__line-sub">{row.sub}</span> : null}
    </button>
  );
}

export function LyricFocusStage({
  rows,
  activeIndex,
  loading = false,
  seeking = false,
  onSeek,
}: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const focusedLyricTimeRef = useRef<string | null>(null);
  const safeIndex = Math.min(Math.max(activeIndex, 0), rows.length - 1);
  const active = rows[safeIndex];

  useLayoutEffect(() => {
    const focusedTime = focusedLyricTimeRef.current;
    if (focusedTime) {
      stageRef.current
        ?.querySelector<HTMLButtonElement>(
          `[data-lyric-time="${focusedTime}"]`,
        )
        ?.focus({ preventScroll: true });
      focusedLyricTimeRef.current = null;
    }
    return () => {
      const focused = document.activeElement;
      focusedLyricTimeRef.current =
        focused instanceof HTMLButtonElement &&
        stageRef.current?.contains(focused)
          ? (focused.dataset.lyricTime ?? null)
          : null;
    };
  }, [safeIndex]);

  if (!active) return null;

  const past = rows.slice(Math.max(0, safeIndex - CONTEXT_LINES), safeIndex);
  const next = rows.slice(safeIndex + 1, safeIndex + CONTEXT_LINES + 1);

  return (
    <div
      ref={stageRef}
      className={`nowplaying__lyric-stage${seeking ? " is-seeking" : ""}`}
    >
      {loading ? <p className="nowplaying__lyric-hint">更新歌词…</p> : null}
      <div className="nowplaying__lyric-context nowplaying__lyric-context--past">
        {past.map((row, index) => (
          <ContextLine
            key={`${row.timeMs}-${safeIndex - past.length + index}`}
            row={row}
            depth={past.length - index}
            position="past"
            onSeek={onSeek}
          />
        ))}
      </div>

      <div
        className="nowplaying__lyric-focus"
        data-lyric-slot="center"
        aria-live="polite"
        aria-atomic="true"
        key={`${active.timeMs}-${safeIndex}`}
      >
        <span className="nowplaying__lyric-beat" aria-hidden>
          <i />
          <i />
          <i />
        </span>
        <button
          type="button"
          className="nowplaying__line is-active"
          aria-current="true"
          data-offset="0"
          data-lyric-time={active.timeMs}
          onClick={() => onSeek(active.timeMs)}
        >
          <span className="nowplaying__line-text">{active.text || "♪"}</span>
          {active.sub ? (
            <span className="nowplaying__line-sub">{active.sub}</span>
          ) : null}
        </button>
      </div>

      <div className="nowplaying__lyric-context nowplaying__lyric-context--next">
        {next.map((row, index) => (
          <ContextLine
            key={`${row.timeMs}-${safeIndex + index + 1}`}
            row={row}
            depth={index + 1}
            position="next"
            onSeek={onSeek}
          />
        ))}
      </div>
    </div>
  );
}
