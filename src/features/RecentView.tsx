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
  loading?: boolean;
  error?: string | null;
  loggedIn?: boolean;
  activeId: string | null;
  onPlay: (track: Track, queue: Track[]) => void;
  onOpenPlaylist: (playlist: PlaylistCard) => void;
  likedIds?: Set<string>;
  canLike?: boolean;
  onToggleLike?: (track: Track) => void;
  onRetrySync?: () => void;
  onLogin?: () => void;
}

export function RecentView({
  songs,
  playlists,
  loading = false,
  error = null,
  loggedIn = false,
  activeId,
  onPlay,
  onOpenPlaylist,
  likedIds,
  canLike,
  onToggleLike,
  onRetrySync,
  onLogin,
}: Props) {
  const [tab, setTab] = useState<TabId>("songs");

  return (
    <div className="recent">
      <header className="recent__hero">
        <p className="recent__eyebrow">Recent</p>
        <h1>最近播放</h1>
        <p className="recent__lead">
          {loggedIn
            ? "已同步账号最近播放，本机会话新增会排在前面。"
            : "未登录时仅显示本机记录；登录后可同步账号最近播放。"}
        </p>
        {!loggedIn && onLogin ? (
          <button type="button" className="recent__sync-btn" onClick={onLogin}>
            登录同步
          </button>
        ) : null}
        {loggedIn && onRetrySync ? (
          <button
            type="button"
            className="recent__sync-btn"
            onClick={onRetrySync}
            disabled={loading}
          >
            {loading ? "同步中…" : "重新同步"}
          </button>
        ) : null}
      </header>

      {error ? (
        <p className="recent__error" role="alert">
          {error}
        </p>
      ) : null}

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
            eyebrow="LISTENING HISTORY"
            title={loading ? "正在同步最近歌曲…" : "还没有最近歌曲"}
            body={
              loading
                ? "稍候片刻。"
                : loggedIn
                  ? "在网易云或本客户端播放后会出现在这里。"
                  : "播放歌曲后，会出现在这里。"
            }
            details={loading ? [] : ["播放后自动记录", "最新内容会排在最前"]}
            variant="history"
          />
        ) : (
          <div className="track-list" role="list" aria-busy={loading}>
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
          eyebrow="RECENT PLAYLISTS"
          title={loading ? "正在同步最近歌单…" : "还没有最近歌单"}
          body={
            loading
              ? "稍候片刻。"
              : loggedIn
                ? "打开歌单后会出现在这里。"
                : "打开歌单后，会出现在这里。"
          }
          variant="history"
        />
      ) : (
        <div className="playlist-grid" aria-busy={loading}>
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
                      referrerPolicy="no-referrer"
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
