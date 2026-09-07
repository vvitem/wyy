import type { Track } from "../lib/types";
import { TrackRow } from "../components/TrackRow";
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
  return (
    <div className="plist">
      <button type="button" className="plist__back" onClick={onBack}>
        ← 返回
      </button>
      <header className="plist__hero">
        {coverUrl ? (
          <img className="plist__cover" src={coverUrl} alt="" width={140} height={140} />
        ) : (
          <div className="plist__cover plist__cover--empty" />
        )}
        <div>
          <p className="plist__eyebrow">Playlist</p>
          <h1>{title}</h1>
          <p className="plist__sub">
            {loading ? "加载中…" : subtitle || `${tracks.length} 首`}
          </p>
        </div>
      </header>
      <div className="track-list" role="list">
        {tracks.map((track, i) => (
          <TrackRow
            key={`${track.id}-${i}`}
            track={track}
            index={i}
            active={track.id === activeId}
            liked={likedIds?.has(track.id)}
            canLike={canLike}
            onPlay={(t) => onPlay(t, tracks)}
            onToggleLike={onToggleLike}
          />
        ))}
        {!loading && tracks.length === 0 ? (
          <p className="plist__empty">歌单为空</p>
        ) : null}
      </div>
    </div>
  );
}
