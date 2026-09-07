import { useState } from "react";
import type { PlaylistCard, Track } from "../lib/types";
import { TrackRow } from "../components/TrackRow";
import { EmptyState } from "../components/EmptyState";
import { sizedCoverUrl } from "../lib/coverUrl";
import "./RecentView.css";

type TabId = "songs" | "playlists";

interface Props {
  songs: Track[];
  playlists: PlaylistCard[];
  activeId: string | null;
  onPlay: (track: Track, queue: Track[]) => void;
  onOpenPlaylist: (playlist: PlaylistCard) => void;
  likedIds?: Set<string>;
  canLike?: boolean;
  onToggleLike?: (track: Track) => void;
}

export function RecentView({
  songs,
  playlists,
  activeId,
  onPlay,
  onOpenPlaylist,
  likedIds,
  canLike,
  onToggleLike,
}: Props) {
  const [tab, setTab] = useState<TabId>("songs");

  return (
    <div className="recent">
      <header className="recent__hero">
        <p className="recent__eyebrow">Recent</p>
        <h1>最近播放</h1>
        <p className="recent__lead">本机记录的歌曲与歌单，登录无关。</p>
      </header>

      <div className="recent__tabs" role="tablist" aria-label="最近播放分类">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "songs"}
          className={tab === "songs" ? "is-active" : ""}
          onClick={() => setTab("songs")}
        >
          歌曲{songs.length > 0 ? ` · ${songs.length}` : ""}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "playlists"}
          className={tab === "playlists" ? "is-active" : ""}
          onClick={() => setTab("playlists")}
        >
          歌单{playlists.length > 0 ? ` · ${playlists.length}` : ""}
        </button>
      </div>

      {tab === "songs" ? (
        songs.length === 0 ? (
          <EmptyState
            title="还没有最近歌曲"
            body="播放歌曲后，会出现在这里。"
          />
        ) : (
          <div className="track-list" role="list">
            {songs.map((track, i) => (
              <TrackRow
                key={track.id}
                track={track}
                index={i}
                active={track.id === activeId}
                liked={likedIds?.has(track.id)}
                canLike={canLike}
                onPlay={(t) => onPlay(t, songs)}
                onToggleLike={onToggleLike}
              />
            ))}
          </div>
        )
      ) : playlists.length === 0 ? (
        <EmptyState
          title="还没有最近歌单"
          body="打开歌单后，会出现在这里。"
        />
      ) : (
        <div className="playlist-grid">
          {playlists.map((p) => (
            <button
              key={p.id}
              type="button"
              className="playlist-card playlist-card--btn"
              onClick={() => onOpenPlaylist(p)}
            >
              <span className="playlist-card__cover">
                {p.coverUrl ? (
                  <img
                    src={sizedCoverUrl(p.coverUrl, 160)}
                    alt=""
                    width={160}
                    height={160}
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <span className="recent__cover-empty" aria-hidden />
                )}
              </span>
              <div>
                <h3>{p.name}</h3>
                <p>{p.trackCount > 0 ? `${p.trackCount} 首` : "歌单"}</p>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
