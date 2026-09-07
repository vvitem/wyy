import { useEffect, useState } from "react";
import type { HomeFeed, PlaylistCard, Track } from "../lib/types";
import { TrackRow } from "../components/TrackRow";
import { SearchField } from "../components/SearchField";
import { EmptyState } from "../components/EmptyState";
import { searchSongs } from "../lib/api";
import "./HomeView.css";

interface Props {
  feed: HomeFeed | null;
  loading: boolean;
  query: string;
  onQuery: (q: string) => void;
  activeId: string | null;
  onPlay: (track: Track, queue: Track[]) => void;
  onOpenPlaylist: (playlist: PlaylistCard) => void;
  loggedIn: boolean;
  likedIds: Set<string>;
  onToggleLike: (track: Track) => void;
  onLogin: () => void;
}

export function HomeView({
  feed,
  loading,
  query,
  onQuery,
  activeId,
  onPlay,
  onOpenPlaylist,
  loggedIn,
  likedIds,
  onToggleLike,
  onLogin,
}: Props) {
  const [searchHits, setSearchHits] = useState<Track[] | null>(null);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setSearchHits(null);
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(async () => {
      setSearching(true);
      const hits = await searchSongs(q);
      if (!cancelled) {
        setSearchHits(hits);
        setSearching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [query]);

  const searchingMode = query.trim().length > 0;
  const daily = feed?.daily ?? [];
  const playlists = feed?.playlists ?? [];

  return (
    <div className="home">
      <header className="home__hero">
        <div>
          <p className="home__eyebrow">今日 · Discover</p>
          <h1 className="home__title">发现</h1>
          <p className="home__lead">
            {loggedIn
              ? "每日推荐与精选歌单，点封面打开详情。"
              : "未登录也可浏览精选歌单与搜索；登录后同步每日推荐。"}
          </p>
        </div>
        <SearchField value={query} onChange={onQuery} />
      </header>

      {searchingMode ? (
        <section className="home__section" aria-label="搜索结果">
          <div className="home__section-head">
            <h2>搜索 · {query.trim()}</h2>
            <span>{searching ? "搜索中…" : `${searchHits?.length ?? 0} 首`}</span>
          </div>
          {!searching && (searchHits?.length ?? 0) === 0 ? (
            <EmptyState
              title={`没有找到「${query.trim()}」`}
              body="换个歌名、歌手或歌单关键词试试。"
            />
          ) : (
            <div className="track-list" role="list">
              {(searchHits ?? []).map((track, i) => (
                <TrackRow
                  key={track.id}
                  track={track}
                  index={i}
                  active={track.id === activeId}
                  liked={likedIds.has(track.id)}
                  canLike={loggedIn}
                  onPlay={(t) => onPlay(t, searchHits ?? [t])}
                  onToggleLike={onToggleLike}
                />
              ))}
            </div>
          )}
        </section>
      ) : (
        <>
          <section className="home__section" aria-label="精选歌单">
            <div className="home__section-head">
              <h2>精选歌单</h2>
              <span>{loading ? "加载中…" : `${playlists.length} 个`}</span>
            </div>
            {playlists.length > 0 ? (
              <div className="playlist-grid">
                {playlists.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="playlist-card playlist-card--btn"
                    onClick={() => onOpenPlaylist(p)}
                  >
                    <img src={p.coverUrl} alt="" />
                    <div>
                      <h3>{p.name}</h3>
                      <p>{p.trackCount} 首</p>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              !loading && (
                <EmptyState
                  title="暂无推荐歌单"
                  body={
                    loggedIn
                      ? "登录后仍为空时，可稍后再试或使用搜索。"
                      : "公开歌单暂时拉不到，可先用顶部搜索，或登录后再试。"
                  }
                  actionLabel={loggedIn ? undefined : "扫码登录"}
                  onAction={loggedIn ? undefined : onLogin}
                />
              )
            )}
          </section>

          <section
            className="home__section"
            aria-label={loggedIn ? "每日推荐" : "热门精选"}
          >
            <div className="home__section-head">
              <h2>{loggedIn ? "每日推荐" : "热门精选"}</h2>
              <span>{loading ? "加载中…" : `${daily.length} 首`}</span>
            </div>
            {daily.length > 0 ? (
              <div className="track-list" role="list">
                {daily.map((track, i) => (
                  <TrackRow
                    key={track.id}
                    track={track}
                    index={i}
                    active={track.id === activeId}
                    liked={likedIds.has(track.id)}
                    canLike={loggedIn}
                    onPlay={(t) => onPlay(t, daily)}
                    onToggleLike={onToggleLike}
                  />
                ))}
              </div>
            ) : (
              !loading && (
                <EmptyState
                  title={loggedIn ? "今日暂无推荐" : "登录后看每日推荐"}
                  body={
                    loggedIn
                      ? "稍后再试，或用顶部搜索找歌。"
                      : "扫码登录网易云账号后，这里会显示你的每日推荐。"
                  }
                  actionLabel={loggedIn ? undefined : "扫码登录"}
                  onAction={loggedIn ? undefined : onLogin}
                />
              )
            )}
          </section>
        </>
      )}
    </div>
  );
}
