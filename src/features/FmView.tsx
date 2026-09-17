import type { CSSProperties } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Track } from "../lib/types";
import type { PulseEngine } from "../lib/usePulseEngine";
import { CoverArt } from "../components/CoverArt";
import { EmptyState } from "../components/EmptyState";
import {
  IconComment,
  IconCompress,
  IconDislike,
  IconExpand,
  IconHeart,
  IconHeartOutline,
  IconPause,
  IconPlay,
  IconSliders,
} from "../components/Icon";
import { SyncedLyricLine } from "../components/SyncedLyricLine";
import { fmGet, fmTrash, playerQueue } from "../lib/api";
import { ambientCoverUrl } from "../lib/coverUrl";
import {
  AREA_LABELS,
  DENSITY_LABELS,
  SPEED_LABELS,
  readDanmakuEnabled,
  readDanmakuSettings,
  writeDanmakuEnabled,
  writeDanmakuSettings,
  type DanmakuArea,
  type DanmakuDensity,
  type DanmakuSettings,
  type DanmakuSpeed,
} from "../lib/fmDanmakuPrefs";
import { useWindowFullscreen } from "../lib/useWindowFullscreen";
import { FmDanmaku } from "./FmDanmaku";
import "./FmView.css";

/** Prefetch when this many (or fewer) tracks remain after the current one. */
const PREFETCH_REMAINING = 1;

const SPEEDS: DanmakuSpeed[] = ["slow", "normal", "fast"];
const DENSITIES: DanmakuDensity[] = ["sparse", "normal", "dense"];
const AREAS: DanmakuArea[] = ["top", "bottom", "full"];

interface Props {
  loggedIn: boolean;
  onLogin: () => void;
  onPlay: (track: Track, queue: Track[]) => void;
  onToggle: () => void;
  /** Sync extended FM queue into the global player without restarting. */
  onExtendQueue: (queue: Track[]) => void;
  /** Authoritative now-playing track from the global player. */
  activeTrack: Track | null;
  playing: boolean;
  /** Playback position for synced single-line lyrics. */
  positionMs: number;
  likedIds: Set<string>;
  onToggleLike: (track: Track) => void;
  /** When true, load must not call onPlay — user keeps current session. */
  preservePlayback: boolean;
  pulse: PulseEngine;
}

function mergeUnique(base: Track[], more: Track[]): Track[] {
  const seen = new Set(base.map((t) => t.id));
  const out = [...base];
  for (const t of more) {
    if (!seen.has(t.id)) {
      seen.add(t.id);
      out.push(t);
    }
  }
  return out;
}

export function FmView({
  loggedIn,
  onLogin,
  onPlay,
  onToggle,
  onExtendQueue,
  activeTrack,
  playing,
  positionMs,
  likedIds,
  onToggleLike,
  preservePlayback,
  pulse,
}: Props) {
  const activeId = activeTrack?.id ?? null;
  const [tracks, setTracks] = useState<Track[]>([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { fullscreen, toggle: toggleFullscreen } = useWindowFullscreen();
  const [danmakuOn, setDanmakuOn] = useState(readDanmakuEnabled);
  const [danmakuSettings, setDanmakuSettings] = useState(readDanmakuSettings);
  const [danmakuPanelOpen, setDanmakuPanelOpen] = useState(false);
  const danmakuPanelRef = useRef<HTMLDivElement>(null);
  const prefetchingRef = useRef(false);
  const detachPulse = useRef<(() => void) | null>(null);
  const tracksRef = useRef(tracks);
  tracksRef.current = tracks;

  const setPulseRoot = useCallback(
    (el: HTMLDivElement | null) => {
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

  useEffect(() => {
    if (!danmakuPanelOpen) return;
    const onDown = (e: MouseEvent) => {
      if (danmakuPanelRef.current?.contains(e.target as Node)) return;
      setDanmakuPanelOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDanmakuPanelOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [danmakuPanelOpen]);

  const patchDanmakuSettings = useCallback(
    <K extends keyof DanmakuSettings>(key: K, value: DanmakuSettings[K]) => {
      setDanmakuSettings((prev) => {
        const next = { ...prev, [key]: value };
        writeDanmakuSettings(next);
        return next;
      });
    },
    [],
  );

  const extendWith = useCallback(
    (batch: Track[], opts?: { playFirst?: boolean }) => {
      const merged = mergeUnique(tracksRef.current, batch);
      if (merged.length === tracksRef.current.length && !opts?.playFirst) {
        return merged;
      }
      setTracks(merged);
      tracksRef.current = merged;
      onExtendQueue(merged);
      return merged;
    },
    [onExtendQueue],
  );

  const prefetchMore = useCallback(async () => {
    if (prefetchingRef.current) return;
    prefetchingRef.current = true;
    try {
      const batch = await fmGet();
      if (batch.length) extendWith(batch);
    } catch {
      /* soft-fail: next() will hard-fetch */
    } finally {
      prefetchingRef.current = false;
    }
  }, [extendWith]);

  const load = async (
    signal?: { cancelled: boolean },
    opts?: { autoPlay?: boolean },
  ) => {
    setLoading(true);
    setError(null);
    try {
      // Coming back to FM while something is already playing: restore the
      // live player queue instead of fetching a brand-new fmGet() batch
      // (that made the stage jump to unrelated songs).
      if (preservePlayback && activeTrack) {
        const queue = await playerQueue();
        if (signal?.cancelled) return;
        if (queue.length > 0 && queue.some((t) => t.id === activeTrack.id)) {
          setTracks(queue);
          tracksRef.current = queue;
          setIndex(Math.max(0, queue.findIndex((t) => t.id === activeTrack.id)));
          return;
        }
        // Foreign / empty queue — show the current track, don't steal playback.
        setTracks([activeTrack]);
        tracksRef.current = [activeTrack];
        setIndex(0);
        return;
      }

      const list = await fmGet();
      if (signal?.cancelled) return;
      setTracks(list);
      tracksRef.current = list;
      const activeIdx = activeId
        ? list.findIndex((t) => t.id === activeId)
        : -1;
      if (activeIdx >= 0) {
        setIndex(activeIdx);
        onExtendQueue(list);
      } else {
        setIndex(0);
        const shouldAuto = opts?.autoPlay ?? !preservePlayback;
        if (shouldAuto && list[0]) onPlay(list[0], list);
        else onExtendQueue(list);
      }
    } catch (e) {
      if (signal?.cancelled) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (!signal?.cancelled) setLoading(false);
    }
  };

  useEffect(() => {
    if (!loggedIn) return;
    const signal = { cancelled: false };
    void load(signal, { autoPlay: !preservePlayback });
    return () => {
      signal.cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loggedIn]);

  // Keep FM stage index in sync when the global player advances (ended / bar next).
  // Do NOT inject a foreign (non-FM) activeTrack into the local list — that made
  // "next" from another session look like the FM head and required two skips.
  useEffect(() => {
    if (!activeId || !tracks.length) return;
    const i = tracks.findIndex((t) => t.id === activeId);
    if (i >= 0 && i !== index) setIndex(i);
  }, [activeId, tracks, index]);

  // Prefetch next FM batch while still playing near the end of the local queue.
  useEffect(() => {
    if (!loggedIn || !tracks.length) return;
    const remaining = tracks.length - 1 - index;
    const onFmSession =
      !!activeId && tracks.some((t) => t.id === activeId);
    if (!onFmSession) return;
    if (remaining > PREFETCH_REMAINING) return;
    void prefetchMore();
  }, [loggedIn, tracks, index, activeId, prefetchMore]);

  if (!loggedIn) {
    return (
      <EmptyState
        eyebrow="PRIVATE RADIO"
        title="漫游还在门外"
        body="登录后开启私人漫游，下一首只为你选。"
        actionLabel="扫码登录"
        onAction={onLogin}
        details={["连续个性化选曲", "不喜欢即可跳过", "选择会持续影响推荐"]}
        variant="radio"
      />
    );
  }

  // Prefer the global player's track so auto-next always updates the stage.
  const current =
    (activeTrack && tracks.some((t) => t.id === activeTrack.id)
      ? activeTrack
      : null) ??
    tracks[index] ??
    null;
  const stageIndex = current
    ? Math.max(
        0,
        tracks.findIndex((t) => t.id === current.id),
      )
    : index;
  const bleed = current
    ? `color-mix(in srgb, var(--accent) 45%, transparent)`
    : undefined;
  const coverUrl = ambientCoverUrl(current?.coverUrl);
  const isThisPlaying = !!current && activeId === current.id && playing;
  const liked = !!current && likedIds.has(current.id);

  const next = async () => {
    const from = stageIndex >= 0 ? stageIndex : index;
    if (from + 1 < tracks.length) {
      const n = from + 1;
      setIndex(n);
      onPlay(tracks[n], tracks);
      if (n >= tracks.length - 1 - PREFETCH_REMAINING) {
        void prefetchMore();
      }
      return;
    }
    // Exhausted — fetch a fresh batch and play the first new song
    setLoading(true);
    setError(null);
    try {
      const batch = await fmGet();
      const before = tracksRef.current.length;
      const merged = extendWith(batch);
      const playTarget = merged[before] ?? merged[merged.length - 1] ?? batch[0];
      if (playTarget) {
        const idx = merged.findIndex((t) => t.id === playTarget.id);
        setIndex(idx >= 0 ? idx : 0);
        onPlay(playTarget, merged);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  const trash = async () => {
    if (!current) return;
    try {
      await fmTrash(current.id);
    } catch {
      /* still skip */
    }
    await next();
  };

  const playOrToggle = () => {
    if (!current) return;
    if (activeId === current.id) {
      onToggle();
      return;
    }
    onPlay(current, tracks);
  };

  if (error) {
    return (
      <EmptyState
        eyebrow="RADIO OFFLINE"
        title="今晚电台暂时静音"
        body={error}
        actionLabel="重试"
        onAction={() => void load(undefined, { autoPlay: !preservePlayback })}
        variant="error"
      />
    );
  }

  return (
    <div
      ref={setPulseRoot}
      className="fm artwork-bleed"
      style={
        {
          ["--bleed"]: bleed,
          ["--cover"]: coverUrl ? `url(${coverUrl})` : "none",
        } as CSSProperties
      }
      aria-label="私人漫游"
    >
      <div className="fm__ambient" aria-hidden />
      <FmDanmaku
        trackId={current?.id ?? null}
        enabled={danmakuOn}
        playing={isThisPlaying}
        settings={danmakuSettings}
      />
      <div className="fm__depth-veil" aria-hidden />
      <div className="fm__chrome" ref={danmakuPanelRef}>
        <button
          type="button"
          className={`fm__icon-btn${danmakuOn ? " is-active" : ""}`}
          onClick={() => {
            setDanmakuOn((on) => {
              const next = !on;
              writeDanmakuEnabled(next);
              if (!next) setDanmakuPanelOpen(false);
              return next;
            });
          }}
          aria-label={danmakuOn ? "关闭弹幕评论" : "开启弹幕评论"}
          aria-pressed={danmakuOn}
          title={danmakuOn ? "关闭弹幕" : "开启弹幕"}
        >
          <IconComment size={16} />
        </button>
        {danmakuOn ? (
          <button
            type="button"
            className={`fm__icon-btn${danmakuPanelOpen ? " is-active" : ""}`}
            onClick={() => setDanmakuPanelOpen((o) => !o)}
            aria-label="弹幕设置"
            aria-expanded={danmakuPanelOpen}
            title="弹幕设置"
          >
            <IconSliders size={16} />
          </button>
        ) : null}
        <button
          type="button"
          className="fm__icon-btn"
          onClick={() => void toggleFullscreen()}
          aria-label={fullscreen ? "退出全屏" : "全屏"}
          title={fullscreen ? "退出全屏" : "全屏"}
        >
          {fullscreen ? <IconCompress size={16} /> : <IconExpand size={16} />}
        </button>

        {danmakuOn && danmakuPanelOpen ? (
          <div
            className="fm-danmaku-panel"
            role="dialog"
            aria-label="弹幕设置"
          >
            <p className="fm-danmaku-panel__title">弹幕</p>

            <div className="fm-danmaku-panel__row">
              <span className="fm-danmaku-panel__label">速度</span>
              <div className="fm-danmaku-panel__seg" role="group" aria-label="速度">
                {SPEEDS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={danmakuSettings.speed === id ? "is-active" : ""}
                    aria-pressed={danmakuSettings.speed === id}
                    onClick={() => patchDanmakuSettings("speed", id)}
                  >
                    {SPEED_LABELS[id]}
                  </button>
                ))}
              </div>
            </div>

            <div className="fm-danmaku-panel__row">
              <span className="fm-danmaku-panel__label">密度</span>
              <div className="fm-danmaku-panel__seg" role="group" aria-label="密度">
                {DENSITIES.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={danmakuSettings.density === id ? "is-active" : ""}
                    aria-pressed={danmakuSettings.density === id}
                    onClick={() => patchDanmakuSettings("density", id)}
                  >
                    {DENSITY_LABELS[id]}
                  </button>
                ))}
              </div>
            </div>

            <div className="fm-danmaku-panel__row">
              <span className="fm-danmaku-panel__label">区域</span>
              <div className="fm-danmaku-panel__seg" role="group" aria-label="区域">
                {AREAS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className={danmakuSettings.area === id ? "is-active" : ""}
                    aria-pressed={danmakuSettings.area === id}
                    onClick={() => patchDanmakuSettings("area", id)}
                  >
                    {AREA_LABELS[id]}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </div>
      <div className="fm__body">
        <div className="fm__stage">
          <p className="fm__eyebrow">私人漫游 · Private FM</p>
          <div className={`fm__cover-wrap ${isThisPlaying ? "is-playing" : ""}`}>
            <div className="fm__ripples" aria-hidden>
              <span className="fm__ripple fm__ripple--1" />
              <span className="fm__ripple fm__ripple--2" />
              <span className="fm__ripple fm__ripple--3" />
              <span className="fm__ripple fm__ripple--4" />
              <span className="fm__ripple fm__ripple--5" />
              <span className="fm__ripple fm__ripple--6" />
            </div>
            <CoverArt
              key={current?.id ?? "empty"}
              track={current}
              size={280}
              className="fm__cover"
              loading="eager"
            />
          </div>
          <h1 className="fm__title">
            {loading && !current ? "加载中…" : current?.name || "暂无曲目"}
          </h1>
          <p className="fm__artists">{current?.artists.join(" / ") || "—"}</p>
        </div>
        <div className="fm__actions">
          <div className="fm__actions-side fm__actions-side--left">
            <button
              type="button"
              className="fm__icon-btn fm__icon-btn--lg"
              onClick={() => void trash()}
              disabled={!current || loading}
              aria-label="不感兴趣"
              title="不感兴趣"
            >
              <IconDislike size={18} />
            </button>
          </div>
          <div className="fm__actions-center">
            <button
              type="button"
              className="fm__icon-btn fm__icon-btn--primary fm__icon-btn--lg"
              onClick={playOrToggle}
              disabled={!current}
              aria-label={isThisPlaying ? "播放中" : "播放"}
              title={isThisPlaying ? "播放中" : "播放"}
            >
              {isThisPlaying ? <IconPause size={20} /> : <IconPlay size={20} />}
            </button>
          </div>
          <div className="fm__actions-side fm__actions-side--right">
            <button
              type="button"
              className={`fm__icon-btn fm__icon-btn--lg ${liked ? "is-liked" : ""}`}
              onClick={() => current && onToggleLike(current)}
              disabled={!current}
              aria-label={liked ? "取消喜欢" : "喜欢"}
              aria-pressed={liked}
              title={liked ? "取消喜欢" : "喜欢"}
            >
              {liked ? <IconHeart size={18} /> : <IconHeartOutline size={18} />}
            </button>
          </div>
        </div>
        <SyncedLyricLine
          className="fm__lyric"
          trackId={current?.id ?? null}
          active={!!current && activeId === current.id}
          positionMs={positionMs}
        />
        {preservePlayback && activeId && activeId !== current?.id ? (
          <p className="fm__hint">正在播放其他曲目 — 点播放开始漫游</p>
        ) : null}
      </div>
    </div>
  );
}
