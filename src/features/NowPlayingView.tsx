import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import type { CSSProperties } from "react";
import type { LyricLine, LyricPayload, PlayerSnapshot, Track } from "../lib/types";
import type { PulseEngine } from "../lib/usePulseEngine";
import { getSongLyric } from "../lib/api";
import { useWindowFullscreen } from "../lib/useWindowFullscreen";
import { CoverArt } from "../components/CoverArt";
import {
  IconChevronDown,
  IconComment,
  IconCompress,
  IconExpand,
  IconHeart,
  IconHeartOutline,
  IconPause,
  IconPlay,
  IconPrev,
  IconRepeat,
  IconRepeatOne,
  IconShuffle,
  IconSkip,
  IconVolume,
  IconVolumeMute,
} from "../components/Icon";
import "./NowPlayingView.css";

interface Props {
  open: boolean;
  snapshot: PlayerSnapshot;
  positionMs: number;
  durationMs: number;
  seeking: boolean;
  pulse: PulseEngine;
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

const CHROME_IDLE_MS = 2500;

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
  const [volOpen, setVolOpen] = useState(false);
  const [volDragging, setVolDragging] = useState(false);
  const { fullscreen, toggle: toggleFullscreen } = useWindowFullscreen();
  const closeRef = useRef<HTMLButtonElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const pinTimer = useRef<number | null>(null);
  const scrollHideTimer = useRef<number | null>(null);
  const lyricScrollRef = useRef<HTMLDivElement | null>(null);
  const chromeTimer = useRef<number | null>(null);
  const firstScroll = useRef(true);
  const trackIdRef = useRef<string | null>(null);
  const detachPulse = useRef<(() => void) | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const vinylRef = useRef<HTMLDivElement | null>(null);
  const volWrapRef = useRef<HTMLDivElement>(null);
  const volTrackRef = useRef<HTMLDivElement>(null);
  const ripplesRef = useRef<HTMLDivElement | null>(null);
  const rippleSlotRef = useRef(0);
  const playingRef = useRef(snapshot.playing);
  playingRef.current = snapshot.playing;

  const setPulseRoot = useCallback(
    (el: HTMLDivElement | null) => {
      rootRef.current = el;
      detachPulse.current?.();
      detachPulse.current = el ? pulse.attach(el) : null;
    },
    [pulse],
  );

  useEffect(
    () => () => {
      detachPulse.current?.();
      detachPulse.current = null;
    },
    [],
  );

  // Emit one expanding ring per beat — no React re-render
  useEffect(() => {
    if (!open) return;
    return pulse.onBeat(() => {
      if (!playingRef.current) return;
      const host = ripplesRef.current;
      if (!host) return;
      const rings = host.querySelectorAll<HTMLElement>(".nowplaying__ripple");
      if (!rings.length) return;
      const i = rippleSlotRef.current % rings.length;
      rippleSlotRef.current = i + 1;
      const el = rings[i];
      el.classList.remove("is-run");
      // Force restart of one-shot expand animation
      void el.offsetWidth;
      el.classList.add("is-run");
    });
  }, [open, pulse]);

  useEffect(() => {
    if (snapshot.playing) return;
    const host = ripplesRef.current;
    if (!host) return;
    host.querySelectorAll(".nowplaying__ripple.is-run").forEach((el) => {
      el.classList.remove("is-run");
    });
    rippleSlotRef.current = 0;
  }, [snapshot.playing]);

  // Anchor full-screen ripples to the vinyl center
  useEffect(() => {
    if (!open) return;
    const sync = () => {
      const root = rootRef.current;
      const vinyl = vinylRef.current;
      if (!root || !vinyl) return;
      const rr = root.getBoundingClientRect();
      const vr = vinyl.getBoundingClientRect();
      root.style.setProperty(
        "--ripple-x",
        `${vr.left + vr.width / 2 - rr.left}px`,
      );
      root.style.setProperty(
        "--ripple-y",
        `${vr.top + vr.height / 2 - rr.top}px`,
      );
      root.style.setProperty(
        "--ripple-base",
        `${Math.max(vr.width, vr.height)}px`,
      );
    };
    sync();
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    if (rootRef.current) ro?.observe(rootRef.current);
    if (vinylRef.current) ro?.observe(vinylRef.current);
    window.addEventListener("resize", sync);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [open, track?.id, fullscreen]);

  useEffect(() => {
    if (!volOpen) return;
    const onDoc = (e: Event) => {
      if (volDragging) return;
      const t = e.target as Node | null;
      if (volWrapRef.current && t && !volWrapRef.current.contains(t)) {
        setVolOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setVolOpen(false);
    };
    document.addEventListener("pointerdown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [volOpen, volDragging]);

  const setVolumeFromClientY = (clientY: number) => {
    const el = volTrackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.height <= 0) return;
    const ratio = 1 - (clientY - rect.top) / rect.height;
    onVolume(Math.min(1, Math.max(0, ratio)));
  };

  useEffect(() => {
    if (!volDragging) return;
    const onMove = (e: PointerEvent) => setVolumeFromClientY(e.clientY);
    const onUp = () => setVolDragging(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [volDragging, onVolume]);

  const bumpChrome = () => {
    setChromeVisible(true);
    if (chromeTimer.current) window.clearTimeout(chromeTimer.current);
    chromeTimer.current = window.setTimeout(() => {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        (active === closeRef.current ||
          active.closest(".nowplaying__close") ||
          active.closest(".nowplaying__fs") ||
          active.closest(".nowplaying__volume") ||
          active.closest(".player__vol-pop"))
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

  const revealLyricScrollbar = () => {
    const el = lyricScrollRef.current;
    if (!el) return;
    el.classList.add("is-scrolling");
    if (scrollHideTimer.current) window.clearTimeout(scrollHideTimer.current);
    scrollHideTimer.current = window.setTimeout(() => {
      el.classList.remove("is-scrolling");
    }, 1000);
  };

  useEffect(
    () => () => {
      if (scrollHideTimer.current) window.clearTimeout(scrollHideTimer.current);
    },
    [],
  );

  if (!open || !track) return null;

  const progress = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;
  const accent = guessAccent(track.id);
  const volPct = muted ? 0 : Math.round(volume * 100);

  return (
    <div
      ref={setPulseRoot}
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
        } as CSSProperties
      }
    >
      <div className="nowplaying__bg" aria-hidden />
      <div
        ref={ripplesRef}
        className={`nowplaying__screen-ripples ${snapshot.playing ? "is-playing" : ""}`}
        aria-hidden
      >
        <span className="nowplaying__ripple nowplaying__ripple--1" />
        <span className="nowplaying__ripple nowplaying__ripple--2" />
        <span className="nowplaying__ripple nowplaying__ripple--3" />
        <span className="nowplaying__ripple nowplaying__ripple--4" />
        <span className="nowplaying__ripple nowplaying__ripple--5" />
        <span className="nowplaying__ripple nowplaying__ripple--6" />
        <span className="nowplaying__ripple nowplaying__ripple--7" />
        <span className="nowplaying__ripple nowplaying__ripple--8" />
        <span className="nowplaying__ripple nowplaying__ripple--9" />
        <span className="nowplaying__ripple nowplaying__ripple--10" />
      </div>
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
          aria-label="收起"
          title="收起"
        >
          <IconChevronDown size={18} />
        </button>
        <p className="nowplaying__eyebrow">正在播放</p>
        <button
          type="button"
          className="nowplaying__fs"
          onClick={() => void toggleFullscreen()}
          onFocus={bumpChrome}
          tabIndex={chromeVisible ? 0 : -1}
          aria-hidden={!chromeVisible}
          aria-label={fullscreen ? "退出全屏" : "全屏"}
          title={fullscreen ? "退出全屏" : "全屏"}
        >
          {fullscreen ? <IconCompress size={16} /> : <IconExpand size={16} />}
        </button>
      </header>

      <div className="nowplaying__body">
        <section className="nowplaying__stage" aria-label="封面" key={track.id}>
          <div
            ref={vinylRef}
            className={`nowplaying__vinyl-wrap ${snapshot.playing ? "is-playing" : ""}`}
          >
            <div
              className={`nowplaying__vinyl ${snapshot.playing ? "is-spinning" : ""}`}
            >
              <div className="nowplaying__vinyl-disc">
                <div className="nowplaying__vinyl-ring" />
                <CoverArt
                  key={track.id}
                  track={track}
                  size={220}
                  className="nowplaying__cover"
                />
              </div>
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
                {liked ? <IconHeart size={16} /> : <IconHeartOutline size={16} />}
              </button>
            ) : null}
            <button
              type="button"
              className="nowplaying__comments"
              onClick={onOpenComments}
              aria-label="查看评论"
            >
              <IconComment size={15} />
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
              ref={lyricScrollRef}
              className={`nowplaying__lyric-scroll scroll-area ${seeking ? "is-seeking" : ""}`}
              onScroll={onLyricScroll}
              onWheel={() => {
                onLyricScroll();
                revealLyricScrollbar();
              }}
              onPointerDown={revealLyricScrollbar}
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
            className={`nowplaying__volume player__volume ${muted || volume === 0 ? "is-muted" : ""} ${volOpen ? "is-open" : ""}`}
            ref={volWrapRef}
          >
            <button
              type="button"
              className={`icon-btn player__tool ${muted || volume === 0 ? "is-muted" : ""}`}
              aria-label={volOpen ? "关闭音量" : "音量"}
              aria-expanded={volOpen}
              aria-haspopup="true"
              onClick={() => {
                setVolOpen((v) => !v);
                bumpChrome();
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                onToggleMute();
              }}
              onFocus={bumpChrome}
              title="点击调节 · 右键静音"
            >
              {muted || volume === 0 ? (
                <IconVolumeMute size={15} />
              ) : (
                <IconVolume size={15} />
              )}
            </button>
            {volOpen ? (
              <div
                className="player__vol-pop"
                role="dialog"
                aria-label="音量"
                onPointerDown={(e) => e.stopPropagation()}
                onMouseMove={bumpChrome}
              >
                <span className="player__vol-pct">{volPct}</span>
                <div
                  ref={volTrackRef}
                  className="player__vol"
                  role="slider"
                  tabIndex={0}
                  aria-label="音量"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={volPct}
                  aria-valuetext={`${volPct}%`}
                  aria-orientation="vertical"
                  style={{ ["--vol"]: `${volPct}%` } as CSSProperties}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.currentTarget.setPointerCapture?.(e.pointerId);
                    setVolDragging(true);
                    setVolumeFromClientY(e.clientY);
                    bumpChrome();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowUp" || e.key === "ArrowRight") {
                      e.preventDefault();
                      onVolume(Math.min(1, volume + 0.05));
                    } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
                      e.preventDefault();
                      onVolume(Math.max(0, volume - 0.05));
                    } else if (e.key === "Home") {
                      e.preventDefault();
                      onVolume(1);
                    } else if (e.key === "End") {
                      e.preventDefault();
                      onVolume(0);
                    }
                  }}
                >
                  <span className="player__vol-fill" aria-hidden />
                  <span className="player__vol-thumb" aria-hidden />
                </div>
                <button
                  type="button"
                  className="player__vol-mute"
                  onClick={onToggleMute}
                  aria-label={muted || volume === 0 ? "取消静音" : "静音"}
                >
                  {muted || volume === 0 ? (
                    <IconVolumeMute size={14} />
                  ) : (
                    <IconVolume size={14} />
                  )}
                </button>
              </div>
            ) : null}
          </div>
          <div className="nowplaying__controls">
            <button
              type="button"
              className={`icon-btn ${snapshot.shuffle ? "is-on" : ""}`}
              aria-label="随机播放"
              aria-pressed={snapshot.shuffle}
              onClick={onShuffle}
            >
              <IconShuffle size={16} />
            </button>
            <button type="button" className="icon-btn" aria-label="上一首" onClick={onPrevious}>
              <IconPrev size={18} />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--primary"
              aria-label={snapshot.playing ? "暂停" : "播放"}
              onClick={onToggle}
            >
              {snapshot.playing ? (
                <IconPause size={18} />
              ) : (
                <IconPlay size={18} className="icon-btn__play" />
              )}
            </button>
            <button type="button" className="icon-btn" aria-label="下一首" onClick={onNext}>
              <IconSkip size={18} />
            </button>
            <button
              type="button"
              className={`icon-btn ${snapshot.repeat !== "off" ? "is-on" : ""}`}
              aria-label="循环"
              onClick={onRepeat}
            >
              {snapshot.repeat === "one" ? (
                <IconRepeatOne size={16} />
              ) : (
                <IconRepeat size={16} />
              )}
            </button>
          </div>
          <span className="nowplaying__dock-spacer" aria-hidden />
        </div>
      </footer>
    </div>
  );
}
