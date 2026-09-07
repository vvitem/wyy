import type { CSSProperties } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Track } from "../lib/types";
import type { PulseEngine } from "../lib/usePulseEngine";
import { CoverArt } from "../components/CoverArt";
import { EmptyState } from "../components/EmptyState";
import {
  IconCompress,
  IconDislike,
  IconExpand,
  IconHeart,
  IconHeartOutline,
  IconPause,
  IconPlay,
} from "../components/Icon";
import { SyncedLyricLine } from "../components/SyncedLyricLine";
import { fmGet, fmTrash } from "../lib/api";
import { useWindowFullscreen } from "../lib/useWindowFullscreen";
import "./FmView.css";

/** Prefetch when this many (or fewer) tracks remain after the current one. */
const PREFETCH_REMAINING = 1;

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
  useEffect(() => {
    if (!activeId || !tracks.length) return;
    const i = tracks.findIndex((t) => t.id === activeId);
    if (i >= 0 && i !== index) setIndex(i);
  }, [activeId, tracks, index]);

  // If the player advanced into a track we don't have yet, pull it into the local list.
  useEffect(() => {
    if (!activeTrack || !tracks.length) return;
    if (tracks.some((t) => t.id === activeTrack.id)) return;
    const merged = mergeUnique(tracks, [activeTrack]);
    setTracks(merged);
    tracksRef.current = merged;
    const i = merged.findIndex((t) => t.id === activeTrack.id);
    if (i >= 0) setIndex(i);
  }, [activeTrack, tracks]);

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
        title="漫游还在门外"
        body="登录后开启私人漫游，下一首只为你选。"
        actionLabel="扫码登录"
        onAction={onLogin}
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
  const coverUrl = current?.coverUrl || "";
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
        title="今晚电台暂时静音"
        body={error}
        actionLabel="重试"
        onAction={() => void load(undefined, { autoPlay: !preservePlayback })}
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
      <div className="fm__chrome">
        <button
          type="button"
          className="fm__icon-btn"
          onClick={() => void toggleFullscreen()}
          aria-label={fullscreen ? "退出全屏" : "全屏"}
          title={fullscreen ? "退出全屏" : "全屏"}
        >
          {fullscreen ? <IconCompress size={16} /> : <IconExpand size={16} />}
        </button>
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
