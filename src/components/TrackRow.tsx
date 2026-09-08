import { memo, type MouseEvent } from "react";
import type { Track } from "../lib/types";
import { CoverArt } from "./CoverArt";
import "./TrackRow.css";

interface Props {
  track: Track;
  index: number;
  active?: boolean;
  liked?: boolean;
  canLike?: boolean;
  onPlay: (track: Track) => void;
  onToggleLike?: (track: Track) => void;
}

function formatDuration(ms: number) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

function TrackRowInner({
  track,
  index,
  active,
  liked,
  canLike,
  onPlay,
  onToggleLike,
}: Props) {
  const privilegeLabel =
    track.privilege === "gray"
      ? "灰"
      : track.privilege === "trial"
        ? "试听"
        : null;

  const onLike = (e: MouseEvent) => {
    e.stopPropagation();
    onToggleLike?.(track);
  };

  return (
    <div
      className={`track-row ${active ? "is-active" : ""} privilege-${track.privilege}`}
      role="listitem"
    >
      <button
        type="button"
        className="track-row__main"
        onClick={() => onPlay(track)}
      >
        <span className="track-row__index">{index + 1}</span>
        <CoverArt track={track} size={44} />
        <span className="track-row__meta">
          <span className="track-row__title">
            {track.name}
            {privilegeLabel ? (
              <span className={`badge badge--${track.privilege}`}>
                {privilegeLabel}
              </span>
            ) : null}
          </span>
          <span className="track-row__artists">{track.artists.join(" / ")}</span>
        </span>
        <span className="track-row__album">{track.album}</span>
        <span className="track-row__duration">{formatDuration(track.durationMs)}</span>
      </button>
      {canLike && onToggleLike ? (
        <button
          type="button"
          className={`track-row__like ${liked ? "is-liked" : ""}`}
          aria-label={liked ? "取消喜欢" : "喜欢"}
          aria-pressed={!!liked}
          onClick={onLike}
        >
          {liked ? "♥" : "♡"}
        </button>
      ) : null}
    </div>
  );
}

export const TrackRow = memo(TrackRowInner);
