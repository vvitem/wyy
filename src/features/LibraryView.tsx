import { useEffect, useRef, useState } from "react";
import type { PlaylistCard, Track } from "../lib/types";
import { EmptyState } from "../components/EmptyState";
import { AddTracksModal } from "../components/AddTracksModal";
import {
  getPlaylistDetail,
  getUserPlaylists,
  playlistTracksManipulate,
  setPlaylistSubscribe,
} from "../lib/api";
import { sizedCoverUrl } from "../lib/coverUrl";
import { pushRecentPlaylist } from "../lib/recentStore";
import { PlaylistDetailView } from "./PlaylistDetailView";
import "./LibraryView.css";

interface Props {
  loggedIn: boolean;
  userId: string | null;
  onLogin: () => void;
  activeId: string | null;
  onPlay: (track: Track, queue: Track[]) => void;
  onGoDiscover: () => void;
  likedIds?: Set<string>;
  onToggleLike?: (track: Track) => void;
  onToast?: (msg: string) => void;
}

export function LibraryView({
  loggedIn,
  userId,
  onLogin,
  activeId,
  onPlay,
  onGoDiscover,
  likedIds,
  onToggleLike,
  onToast,
}: Props) {
  const [tab, setTab] = useState<"liked" | "playlists">("liked");
  const [playlists, setPlaylists] = useState<PlaylistCard[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailTitle, setDetailTitle] = useState("");
  const [detailCover, setDetailCover] = useState("");
  const [detailTracks, setDetailTracks] = useState<Track[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailSubscribed, setDetailSubscribed] = useState(false);
  const [detailCreatorId, setDetailCreatorId] = useState("");
  const [detailSpecialType, setDetailSpecialType] = useState(0);
  const [collectBusy, setCollectBusy] = useState(false);
  const collectBusyRef = useRef(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addBusy, setAddBusy] = useState(false);

  useEffect(() => {
    if (!loggedIn || !userId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const list = await getUserPlaylists(userId);
        if (!cancelled) setPlaylists(list);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loggedIn, userId]);

  const openPlaylist = async (p: PlaylistCard) => {
    setDetailId(p.id);
    setDetailTitle(p.name);
    setDetailCover(p.coverUrl);
    setDetailCreatorId(p.creatorId ?? "");
    setDetailSpecialType(p.specialType ?? 0);
    setDetailSubscribed(false);
    setDetailLoading(true);
    pushRecentPlaylist(p);
    try {
      const detail = await getPlaylistDetail(p.id);
      setDetailTracks(detail.tracks);
      setDetailTitle(detail.playlist.name);
      setDetailCover(detail.playlist.coverUrl);
      setDetailSubscribed(!!detail.subscribed);
      setDetailCreatorId(
        detail.creatorId || detail.playlist.creatorId || p.creatorId || "",
      );
      setDetailSpecialType(detail.playlist.specialType ?? p.specialType ?? 0);
      pushRecentPlaylist({
        ...detail.playlist,
        creatorId:
          detail.creatorId || detail.playlist.creatorId || p.creatorId,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setDetailId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const toggleCollect = async () => {
    if (!detailId || !loggedIn) return;
    if (collectBusyRef.current) return;
    const next = !detailSubscribed;
    collectBusyRef.current = true;
    setCollectBusy(true);
    setDetailSubscribed(next);
    try {
      await setPlaylistSubscribe(detailId, next);
    } catch (e) {
      setDetailSubscribed(!next);
      setError(e instanceof Error ? e.message : String(e) || "收藏失败");
    } finally {
      collectBusyRef.current = false;
      setCollectBusy(false);
    }
  };

  const handleAddTracks = async (tracks: Track[]) => {
    if (!detailId || tracks.length === 0) return;
    setAddBusy(true);
    try {
      await playlistTracksManipulate(
        "add",
        detailId,
        tracks.map((t) => t.id),
      );
      setAddOpen(false);
      onToast?.(`已添加 ${tracks.length} 首`);
      const detail = await getPlaylistDetail(detailId);
      setDetailTracks(detail.tracks);
      setDetailCover(detail.playlist.coverUrl);
    } catch (e) {
      onToast?.(e instanceof Error ? e.message : String(e) || "添加失败");
    } finally {
      setAddBusy(false);
    }
  };

  if (!loggedIn) {
    return (
      <EmptyState
        eyebrow="YOUR COLLECTION"
        title="你的唱片柜是空的"
        body="登录后同步喜欢的音乐与歌单。"
        actionLabel="扫码登录"
        onAction={onLogin}
        details={["同步红心歌曲", "读取收藏歌单", "继续跨设备聆听"]}
        variant="library"
      />
    );
  }

  if (detailId) {
    const isOwn = !!userId && detailCreatorId === userId;
    const canAddTracks = isOwn && detailSpecialType !== 5;
    const canCollect = !!userId && !isOwn;
    return (
      <>
        <PlaylistDetailView
          title={detailTitle}
          coverUrl={detailCover}
          tracks={detailTracks}
          loading={detailLoading}
          activeId={activeId}
          onBack={() => setDetailId(null)}
          onPlay={onPlay}
          collected={detailSubscribed}
          canCollect={canCollect}
          collectBusy={collectBusy}
          onToggleCollect={() => void toggleCollect()}
          canAddTracks={canAddTracks}
          onAddTracks={() => setAddOpen(true)}
          likedIds={likedIds}
          canLike={loggedIn}
          onToggleLike={onToggleLike}
        />
        <AddTracksModal
          open={addOpen}
          busy={addBusy}
          userId={userId}
          excludeIds={new Set(detailTracks.map((t) => t.id))}
          onClose={() => {
            if (!addBusy) setAddOpen(false);
          }}
          onConfirm={(tracks) => void handleAddTracks(tracks)}
        />
      </>
    );
  }

  const liked = playlists[0] ?? null;
  const rest = playlists.slice(1);

  return (
    <div className="library">
      <header className="library__hero">
        <p className="library__eyebrow">Library</p>
        <h1>我的</h1>
        <p className="library__lead">喜欢的音乐与歌单，登录后与账号同步。</p>
      </header>

      {error ? <p className="library__error">{error}</p> : null}

      <div className="library__tabs" role="tablist" aria-label="我的音乐分类">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "liked"}
          className={tab === "liked" ? "is-active" : ""}
          onClick={() => setTab("liked")}
        >
          喜欢的音乐
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "playlists"}
          className={tab === "playlists" ? "is-active" : ""}
          onClick={() => setTab("playlists")}
        >
          歌单
        </button>
      </div>

      {tab === "liked" ? (
        liked ? (
          <button
            type="button"
            className="library__liked"
            onClick={() => void openPlaylist(liked)}
          >
            <img
              src={sizedCoverUrl(liked.coverUrl, 120)}
              alt=""
              width={120}
              height={120}
              loading="lazy"
              decoding="async"
                      referrerPolicy="no-referrer"
            />
            <div>
              <h2>{liked.name}</h2>
              <p>{liked.trackCount} 首 · 点击打开</p>
            </div>
          </button>
        ) : (
          <EmptyState
            eyebrow="LIKED SONGS"
            title={loading ? "加载中…" : "还没有红心"}
            body="在播放时点喜欢，歌曲会出现在这里。"
            actionLabel="去发现"
            onAction={onGoDiscover}
            variant="library"
          />
        )
      ) : (
        <div className="playlist-grid">
          {rest.map((p) => (
            <button
              key={p.id}
              type="button"
              className="playlist-card playlist-card--btn"
              onClick={() => void openPlaylist(p)}
            >
              <span className="playlist-card__cover">
                <img
                  src={sizedCoverUrl(p.coverUrl, 120)}
                  alt=""
                  width={120}
                  height={120}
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
          {!loading && rest.length === 0 ? (
            <EmptyState
              eyebrow="PLAYLISTS"
              title="还没有歌单"
              body="收藏或自建歌单后，会整齐排在这里。"
              variant="library"
            />
          ) : null}
        </div>
      )}
    </div>
  );
}
