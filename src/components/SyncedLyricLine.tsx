import { useEffect, useState } from "react";
import type { LyricLine } from "../lib/types";
import { getSongLyric } from "../lib/api";

type Props = {
  trackId: string | null;
  /** When false, freeze on the last synced line (or clear). */
  active: boolean;
  positionMs: number;
  className?: string;
};

function activeLineText(lines: LyricLine[], positionMs: number): string {
  if (!lines.length) return "";
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].timeMs <= positionMs + 80) idx = i;
    else break;
  }
  for (let i = idx; i >= 0; i--) {
    const t = lines[i].text.trim();
    if (t) return t;
  }
  return "";
}

/** Single synced lyric line — fetches once per track, updates with position. */
export function SyncedLyricLine({
  trackId,
  active,
  positionMs,
  className,
}: Props) {
  const [lines, setLines] = useState<LyricLine[]>([]);

  useEffect(() => {
    if (!trackId) {
      setLines([]);
      return;
    }
    let cancelled = false;
    setLines([]);
    void getSongLyric(trackId)
      .then((payload) => {
        if (!cancelled) setLines(payload.lines ?? []);
      })
      .catch(() => {
        if (!cancelled) setLines([]);
      });
    return () => {
      cancelled = true;
    };
  }, [trackId]);

  const text = active ? activeLineText(lines, positionMs) : "";

  return (
    <div className={className} aria-live="polite" aria-atomic="true">
      {text ? (
        <p key={text} className="synced-lyric__text">
          {text}
        </p>
      ) : (
        <p className="synced-lyric__text synced-lyric__text--empty" aria-hidden>
          &nbsp;
        </p>
      )}
    </div>
  );
}
