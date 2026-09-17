import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import type { HomeFeed, PlaylistCard, Track } from "../lib/types";
import { TrackRow } from "../components/TrackRow";
import { SearchField } from "../components/SearchField";
import { EmptyState } from "../components/EmptyState";
import { searchPlaylists, searchSongs } from "../lib/api";
import { sizedCoverUrl } from "../lib/coverUrl";
import "./HomeView.css";

type SearchTab = "songs" | "playlists";

type HomeSearchSession = {
  draft: string;
  committed: string;
  searchTab: SearchTab;
  songHits: Track[] | null;
  playlistHits: PlaylistCard[] | null;
  searchError: string | null;
  scrollTop: number;
};

const homeSearchSession: HomeSearchSession = {
  draft: "",
  committed: "",
  searchTab: "songs",
  songHits: null,
  playlistHits: null,
  searchError: null,
  scrollTop: 0,
};

const PLAYLIST_DETAIL_BACK_EVENT = "wyyyy:playlist-detail-back";
let homePlaylistSession: PlaylistCard | null = null;
const quickSearches = ["华语流行", "轻音乐", "摇滚", "夜晚"] as const;

interface Props {
  feed: HomeFeed | null;
  loading: boolean;
  activeId: string | null;
  onPlay: (track: Track, queue: Track[]) => void;
  onOpenPlaylist: (playlist: PlaylistCard) => void;
  loggedIn: boolean;
  likedIds: Set<string>;
  onToggleLike: (track: Track) => void;
  onLogin: () => void;
}

function SearchSkeleton({ mode }: { mode: SearchTab }) {
  if (mode === "playlists") {
    return (
      <div
        className="playlist-grid home__skel-playlists"
        aria-busy="true"
        aria-label="歌单搜索中"
      >
        {Array.from({ length: 8 }).map((_, i) => (
          <div
            key={i}
            className="home__skel-card"
            style={{ ["--i"]: i } as CSSProperties}
          >
            <span className="home__skel-cover" />
            <span className="home__skel-line" />
            <span className="home__skel-line home__skel-line--short" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      className="home__skel-tracks"
      aria-busy="true"
      aria-label="歌曲搜索中"
    >
      {Array.from({ length: 8 }).map((_, i) => (
        <div
          key={i}
          className="home__skel-row"
          style={{ ["--i"]: i } as CSSProperties}
        />
      ))}
    </div>
  );
}

export function HomeView({
  feed,
  loading,
  activeId,
  onPlay,
  onOpenPlaylist,
  loggedIn,
  likedIds,
  onToggleLike,
  onLogin,
}: Props) {
  const homeRef = useRef<HTMLDivElement>(null);
  const songTabRef = useRef<HTMLButtonElement>(null);
  const playlistTabRef = useRef<HTMLButtonElement>(null);
  const restorePlaylistRef = useRef(homePlaylistSession);
  const [draft, setDraft] = useState(() => homeSearchSession.draft);
  const [committed, setCommitted] = useState(() => homeSearchSession.committed);
  const [searchGen, setSearchGen] = useState(0);
  const [searchTab, setSearchTab] = useState<SearchTab>(() => homeSearchSession.searchTab);
  const [songHits, setSongHits] = useState<Track[] | null>(() => homeSearchSession.songHits);
  const [playlistHits, setPlaylistHits] = useState<PlaylistCard[] | null>(
    () => homeSearchSession.playlistHits,
  );
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(
    () => homeSearchSession.searchError,
  );
  const restoredSearchRef = useRef(
    homeSearchSession.committed.trim().length > 0 &&
      homeSearchSession.songHits !== null &&
      homeSearchSession.playlistHits !== null,
  );

  useEffect(() => {
    const clearPlaylistSession = () => {
      homePlaylistSession = null;
      restorePlaylistRef.current = null;
    };
    window.addEventListener(PLAYLIST_DETAIL_BACK_EVENT, clearPlaylistSession);
    return () => {
      window.removeEventListener(PLAYLIST_DETAIL_BACK_EVENT, clearPlaylistSession);
    };
  }, []);

  useEffect(() => {
    const playlist = restorePlaylistRef.current;
    if (!playlist) return;
    restorePlaylistRef.current = null;
    const frame = window.requestAnimationFrame(() => onOpenPlaylist(playlist));
    return () => window.cancelAnimationFrame(frame);
  }, [onOpenPlaylist]);

  useEffect(() => {
    const scroller = homeRef.current?.closest(".shell__content") as HTMLElement | null;
    if (!scroller) return;

    const frame = window.requestAnimationFrame(() => {
      scroller.scrollTop = homeSearchSession.scrollTop;
    });

    return () => {
      window.cancelAnimationFrame(frame);
      homeSearchSession.scrollTop = scroller.scrollTop;
    };
  }, []);

  useEffect(() => {
    const q = committed.trim();
    if (!q) {
      setSongHits(null);
      setPlaylistHits(null);
      setSearching(false);
      setSearchError(null);
      return;
    }

    if (restoredSearchRef.current) {
      restoredSearchRef.current = false;
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    setSearchError(null);
    setSongHits(null);
    setPlaylistHits(null);
    void (async () => {
      try {
        const [songs, playlists] = await Promise.all([
          searchSongs(q),
          searchPlaylists(q),
        ]);
        if (!cancelled) {
          setSongHits(songs);
          setPlaylistHits(playlists);
        }
      } catch (error) {
        if (!cancelled) {
          setSongHits([]);
          setPlaylistHits([]);
          setSearchError(
            error instanceof Error ? error.message : String(error) || "搜索失败",
          );
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [committed, searchGen]);

  useEffect(() => {
    homeSearchSession.draft = draft;
    homeSearchSession.committed = committed;
    homeSearchSession.searchTab = searchTab;
    homeSearchSession.songHits = songHits;
    homeSearchSession.playlistHits = playlistHits;
    homeSearchSession.searchError = searchError;
  }, [draft, committed, searchTab, songHits, playlistHits, searchError]);

  const searchingMode = committed.trim().length > 0;
  const playlists = feed?.playlists ?? [];
  const songCount = songHits?.length ?? 0;
  const playlistCount = playlistHits?.length ?? 0;
  const activeCount = searchTab === "songs" ? songCount : playlistCount;
  const countLabel =
    searchTab === "songs" ? `${activeCount} 首` : `${activeCount} 个`;
  const keyword = committed.trim();

  const resetScroll = () => {
    homeSearchSession.scrollTop = 0;
    const scroller = homeRef.current?.closest(".shell__content") as HTMLElement | null;
    scroller?.scrollTo({ top: 0, behavior: "auto" });
  };

  const submitSearch = (raw: string) => {
    const q = raw.trim();
    if (!q) {
      setDraft("");
      setCommitted("");
      resetScroll();
      return;
    }
    setDraft(q);
    setSearching(true);
    setSearchError(null);
    setSongHits(null);
    setPlaylistHits(null);
    setCommitted(q);
    setSearchGen((n) => n + 1);
    resetScroll();
  };

  const openPlaylistFromHome = (playlist: PlaylistCard) => {
    homePlaylistSession = playlist;
    onOpenPlaylist(playlist);
  };

  const selectSearchTab = (next: SearchTab, focus = false) => {
    setSearchTab(next);
    if (!focus) return;
    window.requestAnimationFrame(() => {
      (next === "songs" ? songTabRef : playlistTabRef).current?.focus();
    });
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    let next: SearchTab | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      next = searchTab === "songs" ? "playlists" : "songs";
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      next = searchTab === "songs" ? "playlists" : "songs";
    } else if (event.key === "Home") {
      next = "songs";
    } else if (event.key === "End") {
      next = "playlists";
    }
    if (!next) return;
    event.preventDefault();
    selectSearchTab(next, true);
  };

  return (
    <div ref={homeRef} className="home">
      <header className="home__hero">
        <div className="home__intro">
          <p className="home__eyebrow">今日 · Discover</p>
          <h1 className="home__title">发现</h1>
          <p className="home__lead">
            {loggedIn
              ? "精选歌单与搜索，点封面打开详情。"
              : "未登录也可浏览精选歌单与搜索；登录后可看每日推荐。"}
          </p>
        </div>
        <div className="home__search-station">
          <div className="home__search-label">
            <span>即时检索</span>
            <span>歌曲 · 歌手 · 歌单</span>
          </div>
          <SearchField
            value={draft}
            onChange={(v) => {
              setDraft(v);
              if (!v.trim()) {
                setCommitted("");
                resetScroll();
              }
            }}
            onSubmit={submitSearch}
            placeholder="输入关键词，按回车搜索"
          />
          <div className="home__quick" aria-label="快速搜索">
            <span>快速开始</span>
            {quickSearches.map((query) => (
              <button key={query} type="button" onClick={() => submitSearch(query)}>
                {query}
              </button>
            ))}
          </div>
        </div>
      </header>

      {searchingMode ? (
        <section className="home__section" aria-label="搜索结果">
          <div className="home__section-head">
            <h2 title={keyword}>搜索 · {keyword}</h2>
            <span aria-live="polite">
              {searching ? "搜索中…" : searchError ? "搜索失败" : countLabel}
            </span>
          </div>

          <div className="home__tabs" role="tablist" aria-label="搜索分类">
            <button
              ref={songTabRef}
              type="button"
              role="tab"
              aria-selected={searchTab === "songs"}
              tabIndex={searchTab === "songs" ? 0 : -1}
              className={searchTab === "songs" ? "is-active" : undefined}
              onClick={() => selectSearchTab("songs")}
              onKeyDown={onTabKeyDown}
            >
              歌曲{!searching && !searchError && songHits ? ` · ${songCount}` : ""}
            </button>
            <button
              ref={playlistTabRef}
              type="button"
              role="tab"
              aria-selected={searchTab === "playlists"}
              tabIndex={searchTab === "playlists" ? 0 : -1}
              className={searchTab === "playlists" ? "is-active" : undefined}
              onClick={() => selectSearchTab("playlists")}
              onKeyDown={onTabKeyDown}
            >
              歌单{!searching && !searchError && playlistHits ? ` · ${playlistCount}` : ""}
            </button>
          </div>

          <div className="home__results" role="tabpanel" tabIndex={-1}>
            {searching ? (
              <SearchSkeleton mode={searchTab} />
            ) : searchError ? (
              <EmptyState
                eyebrow="SEARCH OFFLINE"
                title="搜索失败"
                body={searchError}
                actionLabel="重试"
                onAction={() => setSearchGen((n) => n + 1)}
                variant="error"
              />
            ) : searchTab === "songs" ? (
              songCount === 0 ? (
                <EmptyState
                  eyebrow="NO MATCH"
                  title={`没有找到「${keyword}」相关歌曲`}
                  body="换个歌名或歌手试试，或切到歌单看看。"
                  variant="search"
                />
              ) : (
                <div className="track-list" role="list">
                  {(songHits ?? []).map((track, i) => (
                    <TrackRow
                      key={track.id}
                      track={track}
                      index={i}
                      active={track.id === activeId}
                      liked={likedIds.has(track.id)}
                      canLike={loggedIn}
                      onPlay={(t) => onPlay(t, songHits ?? [t])}
                      onToggleLike={onToggleLike}
                    />
                  ))}
                </div>
              )
            ) : playlistCount === 0 ? (
              <EmptyState
                eyebrow="NO MATCH"
                title={`没有找到「${keyword}」相关歌单`}
                body="换个关键词试试，或切到歌曲看看。"
                variant="search"
              />
            ) : (
              <div className="playlist-grid">
                {(playlistHits ?? []).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="playlist-card playlist-card--btn"
                    onClick={() => openPlaylistFromHome(p)}
                    title={p.name}
                  >
                    <span className="playlist-card__cover">
                      <img
                        src={sizedCoverUrl(p.coverUrl, 160)}
                        alt=""
                        width={160}
                        height={160}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                      />
                    </span>
                    <div>
                      <h3>{p.name}</h3>
                      <p>{p.trackCount} 首</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      ) : (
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
                  onClick={() => openPlaylistFromHome(p)}
                  title={p.name}
                >
                  <span className="playlist-card__cover">
                    <img
                      src={sizedCoverUrl(p.coverUrl, 160)}
                      alt=""
                      width={160}
                      height={160}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                    />
                  </span>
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
                eyebrow="DISCOVERY READY"
                title="暂无推荐歌单"
                body={
                  loggedIn
                    ? "登录后仍为空时，可稍后再试或使用搜索。"
                    : "公开歌单暂时拉不到，可先用顶部搜索，或登录后再试。"
                }
                actionLabel={loggedIn ? undefined : "扫码登录"}
                onAction={loggedIn ? undefined : onLogin}
                details={["上方可直接搜索全部曲库", "登录后解锁个性化推荐"]}
                variant="search"
              />
            )
          )}
        </section>
      )}
    </div>
  );
}
