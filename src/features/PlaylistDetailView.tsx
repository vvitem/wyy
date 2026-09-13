import type { CSSProperties } from "react";
import type { Track } from "../lib/types";
import { TrackRow } from "../components/TrackRow";
import { sizedCoverUrl } from "../lib/coverUrl";
import "./PlaylistDetailView.css";

const PLAYLIST_DETAIL_BACK_EVENT = "wyyyy:playlist-detail-back";

interface Props {
  title: string;
  coverUrl?: string;
  subtitle?: string;
  tracks: Track[];
  loading?: boolean;
  activeId: string | null;
  onBack: () => void;
  onPlay: (track: Track, queue: Track[]) => void;
  onPlayAll?: () => void;
  collected?: boolean;
  canCollect?: boolean;
  collectBusy?: boolean;
  onToggleCollect?: () => void;
  /** Own playlist: show 添加歌曲 instead of collect. */
  canAddTracks?: boolean;
  onAddTracks?: () => void;
  canRename?: boolean;
  onRename?: () => void;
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
  onPlayAll,
  collected = false,
  canCollect = false,
  collectBusy = false,
  onToggleCollect,
  canAddTracks = false,
  onAddTracks,
  canRename = false,
  onRename,
  likedIds,
  canLike,
  onToggleLike,
}: Props) {
  const showSkeleton = !!loading && tracks.length === 0;
  const canPlayAll = tracks.length > 0;

  const handlePlayAll = () => {
    if (onPlayAll) {
      onPlayAll();
    } else if (tracks[0]) {
      onPlay(tracks[0], tracks);
    }
  };

  const handleBack = () => {
    window.dispatchEvent(new Event(PLAYLIST_DETAIL_BACK_EVENT));
    onBack();
  };

  return (
    <div className="plist">
      <button type="button" className="plist__back" onClick={handleBack}>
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
            referrerPolicy="no-referrer"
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
          <div className="plist__actions">
            <button
              type="button"
              className="plist__btn plist__btn--primary"
              disabled={!canPlayAll}
              onClick={handlePlayAll}
            >
              播放全部
            </button>
            {canAddTracks ? (
              <button
                type="button"
                className="plist__btn plist__btn--ghost"
                onClick={onAddTracks}
              >
                添加歌曲
              </button>
            ) : canCollect ? (
              <button
                type="button"
                className={`plist__btn plist__btn--ghost${collected ? " is-collected" : ""}`}
                aria-pressed={collected}
                disabled={collectBusy}
                onClick={onToggleCollect}
              >
                {collected ? "已收藏" : "收藏歌单"}
              </button>
            ) : null}
            {canRename ? (
              <button
                type="button"
                className="plist__btn plist__btn--ghost"
                onClick={onRename}
              >
                重命名
              </button>
            ) : null}
          </div>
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