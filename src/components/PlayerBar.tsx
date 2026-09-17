import { useEffect, useRef, useState } from "react";
import type { CSSProperties, MouseEvent } from "react";
import type { PlayerSnapshot, RepeatMode, Track } from "../lib/types";
import { CoverArt } from "./CoverArt";
import {
  IconComment,
  IconHeart,
  IconHeartOutline,
  IconLyric,
  IconPause,
  IconPlay,
  IconPrev,
  IconQueue,
  IconRepeat,
  IconRepeatOne,
  IconShuffle,
  IconSkip,
  IconVolume,
  IconVolumeMute,
} from "./Icon";
import "./PlayerBar.css";

interface Props {
  snapshot: PlayerSnapshot;
  positionMs: number;
  durationMs: number;
  volume: number;
  muted: boolean;
  liked: boolean;
  canLike: boolean;
  nowPlayingOpen: boolean;
  onToggle: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onShuffle: () => void;
  onRepeat: () => void;
  onSeek: (ms: number) => void;
  onSeekingChange: (seeking: boolean) => void;
  onVolume: (v: number) => void;
  onToggleMute: () => void;
  onToggleLike: () => void;
  onOpenComments: () => void;
  onOpenQueue: () => void;
  onExpand: () => void;
}

function repeatLabel(mode: RepeatMode) {
  if (mode === "one") return "单曲";
  if (mode === "all") return "列表";
  return "循环";
}

function formatTime(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return "0:00";
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

function guessAccent(id: string) {
  const hues = ["#ec4141", "#ff6b4a", "#c73a3a", "#e85d5d", "#b91c1c"];
  const n = Number(id) || id.length;
  return hues[n % hues.length];
}

export function PlayerBar({
  snapshot,
  positionMs,
  durationMs,
  volume,
  muted,
  liked,
  canLike,
  nowPlayingOpen,
  onToggle,
  onNext,
  onPrevious,
  onShuffle,
  onRepeat,
  onSeek,
  onSeekingChange,
  onVolume,
  onToggleMute,
  onToggleLike,
  onOpenComments,
  onOpenQueue,
  onExpand,
}: Props) {
  const track: Track | null = snapshot.current;
  const [volOpen, setVolOpen] = useState(false);
  const [volDragging, setVolDragging] = useState(false);
  const volWrapRef = useRef<HTMLDivElement>(null);
  const volTrackRef = useRef<HTMLDivElement>(null);
  const bleed = track
    ? `color-mix(in srgb, ${guessAccent(track.id)} 40%, transparent)`
    : undefined;
  const progress = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;
  const volPct = muted ? 0 : Math.round(volume * 100);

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
    const track = volTrackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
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

  const onLikeClick = (e: MouseEvent) => {
    e.stopPropagation();
    onToggleLike();
  };

  return (
    <footer
      className={`player artwork-bleed ${track ? "has-track" : "is-empty"} ${volOpen ? "is-vol-open" : ""}`}
      style={bleed ? ({ ["--bleed"]: bleed } as CSSProperties) : undefined}
      aria-label="正在播放"
    >
      <div
        className={`player__edge-seek ${track ? "" : "is-empty"}`}
        style={{ ["--seek"]: `${progress * 100}%` } as CSSProperties}
      >
        <input
          type="range"
          className="player__scrub"
          min={0}
          max={Math.max(durationMs, 1)}
          value={Math.min(positionMs, durationMs || 0)}
          disabled={!track}
          aria-label="播放进度"
          onPointerDown={() => onSeekingChange(true)}
          onPointerUp={() => onSeekingChange(false)}
          onPointerCancel={() => onSeekingChange(false)}
          onChange={(e) => onSeek(Number(e.target.value))}
        />
        <div className="player__edge-times" aria-hidden={!track}>
          <span>{formatTime(positionMs)}</span>
          <span>{formatTime(durationMs || track?.durationMs || 0)}</span>
        </div>
      </div>

      <div className="player__inner">
        <div className="player__now-group">
          <button
            type="button"
            className="player__now"
            onClick={onExpand}
            disabled={!track}
            aria-label={track ? "打开播放页" : undefined}
          >
            <span className="player__cover-wrap">
              <CoverArt track={track} size={52} className="player__cover" key={track?.id ?? "empty"} loading="eager" />
              {snapshot.via === "unblock" ? (
                <span className="player__via-badge" title="灰歌已解锁" aria-label="灰歌已解锁">
                  解
                </span>
              ) : null}
            </span>
            <div className="player__meta">
              {track ? (
                <>
                  <p className="player__title">{track.name}</p>
                  <p className="player__artists">{track.artists.join(" / ")}</p>
                </>
              ) : (
                <>
                  <p className="player__title player__title--muted">准备播放</p>
                  <p className="player__artists">从发现页挑一首喜欢的歌</p>
                </>
              )}
            </div>
          </button>
        </div>

        <div className="player__transport">
          <div className="player__controls">
            <button
              type="button"
              className={`icon-btn ${snapshot.shuffle ? "is-on" : ""}`}
              aria-label="随机播放"
              aria-pressed={snapshot.shuffle}
              onClick={onShuffle}
              disabled={!track}
            >
              <IconShuffle size={16} />
            </button>
            <button type="button" className="icon-btn" aria-label="上一首" onClick={onPrevious} disabled={!track}>
              <IconPrev size={18} />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--primary"
              aria-label={snapshot.playing ? "暂停" : "播放"}
              onClick={onToggle}
              disabled={!track}
            >
              {snapshot.playing ? (
                <IconPause size={18} />
              ) : (
                <IconPlay size={18} className="icon-btn__play" />
              )}
            </button>
            <button type="button" className="icon-btn" aria-label="下一首" onClick={onNext} disabled={!track}>
              <IconSkip size={18} />
            </button>
            <button
              type="button"
              className={`icon-btn ${snapshot.repeat !== "off" ? "is-on" : ""}`}
              aria-label={`循环：${repeatLabel(snapshot.repeat)}`}
              onClick={onRepeat}
              disabled={!track}
            >
              {snapshot.repeat === "one" ? (
                <IconRepeatOne size={16} />
              ) : (
                <IconRepeat size={16} />
              )}
            </button>
          </div>
        </div>

        <div className="player__end">
          {track && canLike ? (
            <button
              type="button"
              className={`icon-btn player__tool ${liked ? "is-liked" : ""}`}
              aria-label={liked ? "取消喜欢" : "喜欢"}
              aria-pressed={liked}
              onClick={onLikeClick}
            >
              {liked ? <IconHeart size={15} /> : <IconHeartOutline size={15} />}
            </button>
          ) : null}

          <div
            className={`player__volume ${muted || volume === 0 ? "is-muted" : ""} ${volOpen ? "is-open" : ""}`}
            ref={volWrapRef}
          >
            <button
              type="button"
              className={`icon-btn player__tool ${muted || volume === 0 ? "is-muted" : ""}`}
              aria-label={volOpen ? "关闭音量" : "音量"}
              aria-expanded={volOpen}
              aria-haspopup="true"
              onClick={() => setVolOpen((v) => !v)}
              onContextMenu={(e) => {
                e.preventDefault();
                onToggleMute();
              }}
              title="点击调节 · 右键静音"
            >
              {muted || volume === 0 ? <IconVolumeMute size={15} /> : <IconVolume size={15} />}
            </button>
            {volOpen ? (
              <div
                className="player__vol-pop"
                role="dialog"
                aria-label="音量"
                onPointerDown={(e) => e.stopPropagation()}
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
                  {muted || volume === 0 ? <IconVolumeMute size={14} /> : <IconVolume size={14} />}
                </button>
              </div>
            ) : null}
          </div>

          {track ? (
            <button
              type="button"
              className={`icon-btn player__tool ${nowPlayingOpen ? "is-on" : ""}`}
              onClick={onExpand}
              aria-label="歌词"
              title="歌词"
            >
              <IconLyric size={15} />
            </button>
          ) : null}
          {track ? (
            <button
              type="button"
              className="icon-btn player__tool"
              onClick={onOpenComments}
              aria-label="评论"
              title="评论"
            >
              <IconComment size={15} />
            </button>
          ) : null}
          <button
            type="button"
            className="icon-btn player__tool player__queue"
            onClick={onOpenQueue}
            aria-label={`播放队列，${snapshot.queueLen} 首`}
            title="播放队列"
          >
            <IconQueue size={15} />
            <span className="player__queue-count">{snapshot.queueLen}</span>
          </button>
        </div>
      </div>
    </footer>
  );
}
