import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { LyricLine, LyricPayload, PlayerSnapshot, Track } from "../lib/types";
import type { AudioPulse } from "../lib/useAudioPulse";
import { getSongLyric } from "../lib/api";
import { CoverArt } from "../components/CoverArt";
import "./NowPlayingView.css";

interface Props {
  open: boolean;
  snapshot: PlayerSnapshot;
  positionMs: number;
  durationMs: number;
  seeking: boolean;
  pulse: AudioPulse;
  liked: boolean;
  canLike: boolean;
  volume: number;
  muted: boolean;
  onClose: () => void;
  onToggle: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onSeek: (ms: number) => void;
  onSeekingChange: (seeking: boolean) => void;
  onShuffle: () => void;
  onRepeat: () => void;
  onToggleLike: () => void;
  onOpenComments: () => void;
  onVolume: (v: number) => void;
  onToggleMute: () => void;
}

const CHROME_IDLE_MS = 2200;

function volLabel(volume: number, muted: boolean) {
  if (muted || volume === 0) return "静";
  if (volume < 0.5) return "弱";
  return "音";
}

function formatTime(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return "0:00";
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

function activeLyricIndex(lines: LyricLine[], positionMs: number): number {
  if (!lines.length) return -1;
  let idx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].timeMs <= positionMs + 80) idx = i;
    else break;
  }
  return idx;
}

function mergeTranslation(
  lines: LyricLine[],
  translated: LyricLine[],
): { timeMs: number; text: string; sub?: string }[] {
  if (!translated.length) {
    return lines.map((l) => ({ timeMs: l.timeMs, text: l.text }));
  }
  return lines.map((l) => {
    let best: LyricLine | null = null;
    let bestDiff = Infinity;
    for (const t of translated) {
      const d = Math.abs(t.timeMs - l.timeMs);
      if (d < bestDiff && d < 800) {
        bestDiff = d;
        best = t;
      }
    }
    return {
      timeMs: l.timeMs,
      text: l.text,
      sub: best?.text && best.text !== l.text ? best.text : undefined,
    };
  });
}

function guessAccent(id: string) {
  const hues = ["#ec4141", "#ff6b4a", "#c73a3a", "#e85d5d", "#b91c1c"];
  const n = Number(id) || id.length;
  return hues[n % hues.length];
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function NowPlayingView({
  open,
  snapshot,
  positionMs,
  durationMs,
  seeking,
  pulse,
  liked,
  canLike,
  volume,
  muted,
  onClose,
  onToggle,
  onNext,
  onPrevious,
  onSeek,
  onSeekingChange,
  onShuffle,
  onRepeat,
  onToggleLike,
  onOpenComments,
  onVolume,
  onToggleMute,
}: Props) {
  const track: Track | null = snapshot.current;
  const [lyric, setLyric] = useState<LyricPayload | null>(null);
  const [lyricError, setLyricError] = useState<string | null>(null);
  const [loadingLyric, setLoadingLyric] = useState(false);
  const [userPinned, setUserPinned] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const closeRef = useRef<HTMLButtonElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const pinTimer = useRef<number | null>(null);
  const chromeTimer = useRef<number | null>(null);
  const firstScroll = useRef(true);
  const trackIdRef = useRef<string | null>(null);

  const bumpChrome = () => {
    setChromeVisible(true);
    if (chromeTimer.current) window.clearTimeout(chromeTimer.current);
    chromeTimer.current = window.setTimeout(() => {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        (active === closeRef.current ||
          active.closest(".nowplaying__close") ||
          active.closest(".nowplaying__volume"))
      ) {
        return;
      }
      setChromeVisible(false);
    }, CHROME_IDLE_MS);
  };

  useEffect(() => {
    if (!open || !track) return;
    const sameTrack = trackIdRef.current === track.id;
    trackIdRef.current = track.id;
    let cancelled = false;
    if (!sameTrack) {
      setLoadingLyric(true);
      setLyricError(null);
      firstScroll.current = true;
    } else {
      setLoadingLyric(true);
    }
    void getSongLyric(track.id)
      .then((payload) => {
        if (!cancelled) {
          setLyric(payload);
          setLoadingLyric(false);
          setLyricError(null);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          if (!sameTrack) setLyric(null);
          setLyricError(e instanceof Error ? e.message : "歌词加载失败");
          setLoadingLyric(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, track?.id]);

  useEffect(() => {
    if (!open) return;
    bumpChrome();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === " ") {
        const t = e.target as HTMLElement | null;
        if (t?.tagName === "INPUT") return;
        e.preventDefault();
        onToggle();
      }
      bumpChrome();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (chromeTimer.current) window.clearTimeout(chromeTimer.current);
    };
  }, [open, onClose, onToggle]);

  useEffect(() => {
    if (!open) {
      setChromeVisible(true);
      return;
    }
    bumpChrome();
  }, [open]);

  const rows = useMemo(
    () => mergeTranslation(lyric?.lines ?? [], lyric?.translated ?? []),
    [lyric],
  );
  const activeIdx = activeLyricIndex(
    rows.map((r) => ({ timeMs: r.timeMs, text: r.text })),
    positionMs,
  );

  useEffect(() => {
    if (!open || activeIdx < 0 || userPinned || seeking) return;
    const behavior = prefersReducedMotion() || firstScroll.current ? "auto" : "smooth";
    firstScroll.current = false;
    activeRef.current?.scrollIntoView({ block: "center", behavior });
  }, [activeIdx, open, userPinned, seeking]);

  const onLyricScroll = () => {
    setUserPinned(true);
    if (pinTimer.current) window.clearTimeout(pinTimer.current);
    pinTimer.current = window.setTimeout(() => setUserPinned(false), 4000);
  };

  if (!open || !track) return null;

  const progress = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;
  const accent = guessAccent(track.id);
  const pulseEnergy = Math.min(1, Math.max(0, pulse.energy));
  const pulseBass = Math.min(1, Math.max(0, pulse.bass));
  const volPct = muted ? 0 : Math.round(volume * 100);

  return (
    <div
      className={`nowplaying ${chromeVisible ? "is-chrome" : "is-chrome-hidden"}`}
      role="dialog"
      aria-modal="true"
      aria-label="正在播放"
      onMouseMove={bumpChrome}
      onMouseEnter={bumpChrome}
      style={
        {
          ["--np-accent"]: accent,
          ["--np-bleed"]: `color-mix(in srgb, ${accent} 45%, transparent)`,
          ["--cover"]: track.coverUrl ? `url(${track.coverUrl})` : "none",
          ["--pulse"]: String(pulseEnergy),
          ["--bass"]: String(pulseBass),
        } as CSSProperties
      }
    >
      <div className="nowplaying__bg" aria-hidden />
      <header className="nowplaying__top">
        <button
          ref={closeRef}
          type="button"
          className="nowplaying__close"
          onClick={onClose}
          onFocus={bumpChrome}
          onMouseEnter={() => {
            setChromeVisible(true);
            if (chromeTimer.current) window.clearTimeout(chromeTimer.current);
          }}
          onMouseLeave={bumpChrome}
          tabIndex={chromeVisible ? 0 : -1}
          aria-hidden={!chromeVisible}
        >
          收起
        </button>
        <p className="nowplaying__eyebrow">正在播放</p>
        <span className="nowplaying__spacer" />
      </header>

      <div className="nowplaying__body">
        <section className="nowplaying__stage" aria-label="封面">
          <div
            className={`nowplaying__vinyl-wrap ${snapshot.playing ? "is-playing" : ""}`}
          >
            <div className="nowplaying__ripples" aria-hidden>
              <span className="nowplaying__ripple nowplaying__ripple--1" />
              <span className="nowplaying__ripple nowplaying__ripple--2" />
              <span className="nowplaying__ripple nowplaying__ripple--3" />
            </div>
            <div
              className={`nowplaying__vinyl ${snapshot.playing ? "is-spinning" : ""}`}
            >
              <div className="nowplaying__vinyl-ring" />
              <CoverArt track={track} size={220} className="nowplaying__cover" />
            </div>
          </div>
          <h1 className="nowplaying__title">{track.name}</h1>
          <p className="nowplaying__artists">{track.artists.join(" / ")}</p>
          <div className="nowplaying__actions">
            {canLike ? (
              <button
                type="button"
                className={`nowplaying__like ${liked ? "is-liked" : ""}`}
                aria-label={liked ? "取消喜欢" : "喜欢"}
                aria-pressed={liked}
                onClick={onToggleLike}
              >
                {liked ? "♥ 已喜欢" : "♡ 喜欢"}
              </button>
            ) : null}
            <button
              type="button"
              className="nowplaying__comments"
              onClick={onOpenComments}
              aria-label="查看评论"
            >
              评论
            </button>
          </div>
          {track.album ? <p className="nowplaying__album">{track.album}</p> : null}
          {snapshot.via === "unblock" ? (
            <span className="nowplaying__via">灰歌已解锁</span>
          ) : null}
        </section>

        <section className="nowplaying__lyrics" aria-label="歌词">
          {loadingLyric && rows.length === 0 ? (
            <p className="nowplaying__lyric-empty">歌词加载中…</p>
          ) : lyricError && rows.length === 0 ? (
            <p className="nowplaying__lyric-empty">{lyricError}</p>
          ) : rows.length === 0 ? (
            <p className="nowplaying__lyric-empty">暂无歌词</p>
          ) : (
            <div
              className={`nowplaying__lyric-scroll scroll-area scroll-area--ghost ${seeking ? "is-seeking" : ""}`}
              onScroll={onLyricScroll}
              onWheel={onLyricScroll}
            >
              {loadingLyric ? (
                <p className="nowplaying__lyric-hint">更新歌词…</p>
              ) : null}
              {rows.map((row, i) => (
                <button
                  key={`${row.timeMs}-${i}`}
                  type="button"
                  ref={i === activeIdx ? activeRef : undefined}
                  className={`nowplaying__line ${i === activeIdx ? "is-active" : ""} ${i < activeIdx ? "is-past" : ""}`}
                  aria-current={i === activeIdx ? "true" : undefined}
                  onClick={() => onSeek(row.timeMs)}
                >
                  <span className="nowplaying__line-text">{row.text || "♪"}</span>
                  {row.sub ? (
                    <span className="nowplaying__line-sub">{row.sub}</span>
                  ) : null}
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      <footer className="nowplaying__dock">
        <div className="nowplaying__seek">
          <span>{formatTime(positionMs)}</span>
          <input
            type="range"
            min={0}
            max={Math.max(durationMs, 1)}
            value={Math.min(positionMs, durationMs || 0)}
            aria-label="播放进度"
            onPointerDown={() => onSeekingChange(true)}
            onPointerUp={() => onSeekingChange(false)}
            onPointerCancel={() => onSeekingChange(false)}
            onChange={(e) => onSeek(Number(e.target.value))}
            style={{ ["--seek"]: `${progress * 100}%` } as CSSProperties}
          />
          <span>{formatTime(durationMs)}</span>
        </div>
        <div className="nowplaying__dock-row">
          <div
            className={`nowplaying__volume ${muted || volume === 0 ? "is-muted" : ""}`}
          >
            <button
              type="button"
              className={`nowplaying__mute ${muted || volume === 0 ? "is-muted" : ""}`}
              aria-label={muted || volume === 0 ? "取消静音" : "静音"}
              aria-pressed={muted || volume === 0}
              onClick={onToggleMute}
              onFocus={bumpChrome}
            >
              {volLabel(volume, muted)}
            </button>
            <input
              type="range"
              className="nowplaying__vol"
              min={0}
              max={100}
              step={1}
              value={volPct}
              aria-label="音量"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={volPct}
              aria-valuetext={`${volPct}%`}
              onChange={(e) => onVolume(Number(e.target.value) / 100)}
              onFocus={bumpChrome}
              style={{ ["--vol"]: `${volPct}%` } as CSSProperties}
            />
          </div>
          <div className="nowplaying__controls">
            <button
              type="button"
              className={`icon-btn ${snapshot.shuffle ? "is-on" : ""}`}
              aria-label="随机播放"
              aria-pressed={snapshot.shuffle}
              onClick={onShuffle}
            >
              ⇄
            </button>
            <button type="button" className="icon-btn" aria-label="上一首" onClick={onPrevious}>
              ⏮
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--primary"
              aria-label={snapshot.playing ? "暂停" : "播放"}
              onClick={onToggle}
            >
              {snapshot.playing ? "❚❚" : "▶"}
            </button>
            <button type="button" className="icon-btn" aria-label="下一首" onClick={onNext}>
              ⏭
            </button>
            <button
              type="button"
              className={`icon-btn ${snapshot.repeat !== "off" ? "is-on" : ""}`}
              aria-label="循环"
              onClick={onRepeat}
            >
              {snapshot.repeat === "one" ? "①" : "↻"}
            </button>
          </div>
          <span className="nowplaying__dock-spacer" aria-hidden />
        </div>
      </footer>
    </div>
  );
}
