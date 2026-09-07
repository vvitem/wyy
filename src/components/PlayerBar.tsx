import type { CSSProperties, MouseEvent } from "react";
import type { PlayerSnapshot, RepeatMode, Track } from "../lib/types";
import { CoverArt } from "./CoverArt";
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

function volLabel(volume: number, muted: boolean) {
  if (muted || volume === 0) return "静";
  if (volume < 0.5) return "弱";
  return "音";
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
  const bleed = track
    ? `color-mix(in srgb, ${guessAccent(track.id)} 40%, transparent)`
    : undefined;
  const progress = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;
  const volPct = muted ? 0 : Math.round(volume * 100);

  const onLikeClick = (e: MouseEvent) => {
    e.stopPropagation();
    onToggleLike();
  };

  return (
    <footer
      className="player artwork-bleed"
      style={bleed ? ({ ["--bleed"]: bleed } as CSSProperties) : undefined}
      aria-label="正在播放"
    >
      <div className="player__inner">
        <div className="player__now-group">
          <button
            type="button"
            className="player__now"
            onClick={onExpand}
            disabled={!track}
            aria-label={track ? "打开播放页" : undefined}
          >
            <CoverArt track={track} size={56} className="player__cover" />
            <div className="player__meta">
              {track ? (
                <>
                  <p className="player__title">{track.name}</p>
                  <p className="player__artists">{track.artists.join(" / ")}</p>
                </>
              ) : (
                <p className="player__title player__title--muted">尚未播放</p>
              )}
              {snapshot.via === "unblock" ? (
                <span className="player__via">灰歌已解锁</span>
              ) : null}
            </div>
          </button>
          {track && canLike ? (
            <button
              type="button"
              className={`player__like ${liked ? "is-liked" : ""}`}
              aria-label={liked ? "取消喜欢" : "喜欢"}
              aria-pressed={liked}
              onClick={onLikeClick}
            >
              {liked ? "♥" : "♡"}
            </button>
          ) : null}
        </div>

        <div className="player__transport">
          <div className="player__controls">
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
              aria-label={`循环：${repeatLabel(snapshot.repeat)}`}
              onClick={onRepeat}
            >
              {snapshot.repeat === "one" ? "①" : "↻"}
            </button>
          </div>
          <div className="player__scrub-row">
            <span className="player__time">{formatTime(positionMs)}</span>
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
              style={{ ["--seek"]: `${progress * 100}%` } as CSSProperties}
            />
            <span className="player__time">{formatTime(durationMs || track?.durationMs || 0)}</span>
          </div>
        </div>

        <div className="player__end">
          <div
            className={`player__volume ${muted || volume === 0 ? "is-muted" : ""}`}
          >
            <button
              type="button"
              className={`player__mute ${muted || volume === 0 ? "is-muted" : ""}`}
              aria-label={muted || volume === 0 ? "取消静音" : "静音"}
              aria-pressed={muted || volume === 0}
              onClick={onToggleMute}
            >
              {volLabel(volume, muted)}
            </button>
            <input
              type="range"
              className={`player__vol ${muted || volume === 0 ? "is-muted" : ""}`}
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
              style={{ ["--vol"]: `${volPct}%` } as CSSProperties}
            />
          </div>

          {track ? (
            <button
              type="button"
              className={`lyric-btn ${nowPlayingOpen ? "is-on" : ""}`}
              onClick={onExpand}
              aria-label="打开歌词"
            >
              歌词
            </button>
          ) : null}
          {track ? (
            <button
              type="button"
              className="lyric-btn"
              onClick={onOpenComments}
              aria-label="查看评论"
            >
              评论
            </button>
          ) : null}
          <button type="button" className="queue-btn" onClick={onOpenQueue}>
            播放队列
            <span className="queue-btn__count">{snapshot.queueLen}</span>
          </button>
        </div>
      </div>
    </footer>
  );
}
