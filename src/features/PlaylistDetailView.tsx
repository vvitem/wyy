import type { CSSProperties } from "react";
import type { Track } from "../lib/types";
import { TrackRow } from "../components/TrackRow";
import { sizedCoverUrl } from "../lib/coverUrl";
import "./PlaylistDetailView.css";

interface Props {
  title: string;
  coverUrl?: string;
  subtitle?: string;
  tracks: Track[];
  loading?: boolean;
  activeId: string | null;
  onBack: () => void;
  onPlay: (track: Track, queue: Track[]) => void;
  likedIds?: Set<string>;
  canLike?: boolean;
  onToggleLike?: (track: Track) => void;
}

export function PlaylistDetailView({
  title,
  coverUrl,
  subtitle,
  tracks,
  loading,
  activeId,
  onBack,
  onPlay,
  likedIds,
  canLike,
  onToggleLike,
}: Props) {
  const showSkeleton = !!loading && tracks.length === 0;

  return (
    <div className="plist">
      <button type="button" className="plist__back" onClick={onBack}>
        ← 返回
      </button>
      <header className="plist__hero">
        {coverUrl ? (
          <img
            className="plist__cover"
            src={sizedCoverUrl(coverUrl, 140)}
            alt=""
            width={140}
            height={140}
            decoding="async"
          />
        ) : (
          <div className="plist__cover plist__cover--empty" />
        )}
        <div>
          <p className="plist__eyebrow">Playlist</p>
          <h1>{title}</h1>
          <p className="plist__sub">
            {loading && tracks.length === 0
              ? "加载中…"
              : subtitle || `${tracks.length} 首`}
          </p>
        </div>
      </header>

      {showSkeleton ? (
        <div className="plist__skeleton" aria-busy="true" aria-label="歌单加载中">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="plist__skel-row"
              style={{ ["--i"]: i } as CSSProperties}
            />
          ))}
        </div>
      ) : (
        <div className="track-list plist__list" role="list">
          {tracks.map((track, i) => (
            <div
              key={`${track.id}-${i}`}
              className="plist__row-wrap"
              style={{ ["--i"]: Math.min(i, 16) } as CSSProperties}
            >
              <TrackRow
                track={track}
                index={i}
                active={track.id === activeId}
                liked={likedIds?.has(track.id)}
                canLike={canLike}
                onPlay={(t) => onPlay(t, tracks)}
                onToggleLike={onToggleLike}
              />
            </div>
          ))}
          {!loading && tracks.length === 0 ? (
            <p className="plist__empty">歌单为空</p>
          ) : null}
        </div>
      )}
    </div>
  );
}
