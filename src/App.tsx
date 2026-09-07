import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import {
  authLogout,
  authQrPoll,
  authQrStart,
  authStatus,
  createPlaylist,
  getHomeFeed,
  getLikedIds,
  getPlaylistDetail,
  getRecordRecentPlaylists,
  getRecordRecentSongs,
  getUserPlaylists,
  playTrack,
  playerCycleRepeat,
  playerJumpQueue,
  playerNext,
  playerPrevious,
  playerQueue,
  playerSetQueue,
  playerSetShuffle,
  playerToggle,
  playlistTracksManipulate,
  renamePlaylist,
  resolvePlayUrl,
  setPlaylistSubscribe,
  setSongLike,
} from "./lib/api";
import { ambientCoverUrl } from "./lib/coverUrl";
import {
  loadRecentPlaylists,
  loadRecentSongs,
  mergeRecentPlaylists,
  mergeRecentSongs,
  pushRecentPlaylist,
  pushRecentSong,
  renameRecentPlaylist,
} from "./lib/recentStore";
import type {
  AccountProfile,
  HomeFeed,
  PlayerSnapshot,
  PlaylistCard,
  Track,
} from "./lib/types";
import { Sidebar, AccountDock, type NavId } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { PlayerBar } from "./components/PlayerBar";
import { AppToast } from "./components/AppToast";
import { QueueDrawer } from "./components/QueueDrawer";
import { CommentsDrawer } from "./components/CommentsDrawer";
import { LoginModal } from "./components/LoginModal";
import { CreatePlaylistModal } from "./components/CreatePlaylistModal";
import { AddTracksModal } from "./components/AddTracksModal";
import { HomeView } from "./features/HomeView";
import { DailyView } from "./features/DailyView";
import { PlaylistDetailView } from "./features/PlaylistDetailView";
import { FmView } from "./features/FmView";
import { LibraryView } from "./features/LibraryView";
import { CloudView } from "./features/CloudView";
import { RecentView } from "./features/RecentView";
import { NowPlayingView } from "./features/NowPlayingView";
import { usePulseEngine } from "./lib/usePulseEngine";
import "./App.css";

const emptySnapshot: PlayerSnapshot = {
  current: null,
  playing: false,
  positionMs: 0,
  shuffle: false,
  repeat: "off",
  queueLen: 0,
  via: null,
};

function qrStatusLabel(code: number): string {
  switch (code) {
    case 800:
      return "二维码已过期，请刷新";
    case 801:
      return "等待扫码…";
    case 802:
      return "已扫码，请在手机上确认";
    case 803:
      return "登录成功";
    case 8821:
      return "登录被拦截，请刷新二维码";
    default:
      return `状态码 ${code}`;
  }
}

function App() {
  const [nav, setNav] = useState<NavId>("daily");
  const [feed, setFeed] = useState<HomeFeed | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [snapshot, setSnapshot] = useState<PlayerSnapshot>(emptySnapshot);
  const [queue, setQueue] = useState<Track[]>([]);
  const [queueOpen, setQueueOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [positionMs, setPositionMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [volume, setVolume] = useState(() => {
    try {
      const raw = localStorage.getItem("wyyyy.volume");
      // Fresh install: getItem is null → Number(null) === 0, must not treat as mute.
      if (raw === null || raw === "") return 0.3;
      const v = Number(raw);
      return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.3;
    } catch {
      return 0.3;
    }
  });
  const [muted, setMuted] = useState(() => {
    try {
      const raw = localStorage.getItem("wyyyy.muted");
      if (raw === null) return false;
      return raw === "1";
    } catch {
      return false;
    }
  });
  const [seeking, setSeeking] = useState(false);
  const seekingRef = useRef(false);
  const volumeBeforeMute = useRef(0.3);
  const [likedIds, setLikedIds] = useState<Set<string>>(() => new Set());
  const likeBusyRef = useRef(false);
  /** Bumps on every play request — stale async URL resolves must not apply. */
  const playGenRef = useRef(0);
  /** Prefetched play URLs keyed by track id (next-in-queue warm cache). Cap size. */
  const urlCacheRef = useRef<Map<string, string>>(new Map());
  const URL_CACHE_MAX = 6;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);

  const [loggedIn, setLoggedIn] = useState(false);
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [qrUnikey, setQrUnikey] = useState<string | null>(null);
  const [qrStatus, setQrStatus] = useState("准备二维码…");
  const [qrError, setQrError] = useState<string | null>(null);
  const pollRef = useRef<number | null>(null);
  const qrGenRef = useRef(0);
  const startQrRef = useRef<() => Promise<void>>(async () => undefined);
  const queueRef = useRef<Track[]>([]);

  const [homeDetail, setHomeDetail] = useState<{
    id: string;
    title: string;
    coverUrl: string;
    tracks: Track[];
    loading: boolean;
    subscribed: boolean;
    creatorId: string;
    specialType: number;
  } | null>(null);
  const [createdPlaylists, setCreatedPlaylists] = useState<PlaylistCard[]>([]);
  const collectBusyRef = useRef(false);
  const [collectBusy, setCollectBusy] = useState(false);
  const [createPlOpen, setCreatePlOpen] = useState(false);
  const [createPlBusy, setCreatePlBusy] = useState(false);
  const [renameTarget, setRenameTarget] = useState<PlaylistCard | null>(null);
  const [renameBusy, setRenameBusy] = useState(false);
  const [addTracksOpen, setAddTracksOpen] = useState(false);
  const [addTracksBusy, setAddTracksBusy] = useState(false);
  const [recentSongs, setRecentSongs] = useState<Track[]>(() => loadRecentSongs());
  const [recentPlaylists, setRecentPlaylists] = useState<PlaylistCard[]>(() =>
    loadRecentPlaylists(),
  );
  const [recentLoading, setRecentLoading] = useState(false);
  const [recentError, setRecentError] = useState<string | null>(null);

  const syncAccountRecent = useCallback(async () => {
    setRecentLoading(true);
    setRecentError(null);
    try {
      const [songs, playlists] = await Promise.all([
        getRecordRecentSongs(100),
        getRecordRecentPlaylists(100),
      ]);
      setRecentSongs(mergeRecentSongs(songs, loadRecentSongs()));
      setRecentPlaylists(mergeRecentPlaylists(playlists, loadRecentPlaylists()));
    } catch (e) {
      setRecentError(e instanceof Error ? e.message : String(e) || "同步最近播放失败");
    } finally {
      setRecentLoading(false);
    }
  }, []);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getHomeFeed();
      setFeed(data);
    } catch (e) {
      setToast(e instanceof Error ? e.message : "首页加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLiked = useCallback(async (uid: string) => {
    const ids = await getLikedIds(uid);
    setLikedIds(new Set(ids));
  }, []);

  const loadCreatedPlaylists = useCallback(async (uid: string) => {
    try {
      const list = await getUserPlaylists(uid);
      const created = list.filter(
        (p) =>
          (p.specialType ?? 0) !== 5 &&
          (!p.creatorId || p.creatorId === uid),
      );
      setCreatedPlaylists(created.slice(0, 12));
    } catch {
      setCreatedPlaylists([]);
    }
  }, []);

  const refreshAuth = useCallback(async () => {
    const status = await authStatus();
    setLoggedIn(status.loggedIn);
    setProfile(status.profile);
    if (status.loggedIn && status.profile?.userId) {
      void loadLiked(status.profile.userId);
      void loadCreatedPlaylists(status.profile.userId);
      void syncAccountRecent();
    } else {
      setLikedIds(new Set());
      setCreatedPlaylists([]);
      setRecentError(null);
      setRecentSongs(loadRecentSongs());
      setRecentPlaylists(loadRecentPlaylists());
    }
    return status.loggedIn;
  }, [loadLiked, loadCreatedPlaylists, syncAccountRecent]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await refreshAuth();
      if (!cancelled) await loadFeed();
    })();
    return () => {
      cancelled = true;
    };
  }, [loadFeed, refreshAuth]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  const stopPoll = useCallback(() => {
    if (pollRef.current != null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const startQr = useCallback(async () => {
    const gen = ++qrGenRef.current;
    setQrError(null);
    setQrStatus("获取二维码…");
    setQrSvg(null);
    stopPoll();
    try {
      const start = await authQrStart();
      if (gen !== qrGenRef.current) return;
      setQrSvg(start.qrSvg);
      setQrUnikey(start.unikey);
      setQrStatus("等待扫码…");
      let finishing = false;
      pollRef.current = window.setInterval(async () => {
        if (finishing || gen !== qrGenRef.current) return;
        try {
          const result = await authQrPoll(start.unikey);
          if (gen !== qrGenRef.current) return;
          setQrStatus(qrStatusLabel(result.code));

          if (result.code === 800) {
            stopPoll();
            setQrError("二维码已过期，请刷新");
            return;
          }

          if (result.code === 8821) {
            stopPoll();
            setQrError(
              result.message ||
                "登录被风控拦截 (8821)。请点击「刷新二维码」后重试。",
            );
            return;
          }

          if (result.code === 803 || result.loggedIn) {
            if (!result.loggedIn) {
              setQrError(
                result.message ||
                  `扫码成功但会话未建立（cookies: ${result.cookieNames?.join(",") || "无"}）`,
              );
              stopPoll();
              return;
            }
            finishing = true;
            stopPoll();
            setQrStatus("登录成功，正在加载…");
            setToast("登录成功");
            await refreshAuth();
            await loadFeed();
            setLoginOpen(false);
          }
        } catch (e) {
          if (gen !== qrGenRef.current) return;
          setQrError(e instanceof Error ? e.message : String(e));
          stopPoll();
        }
      }, 2000);
    } catch (e) {
      if (gen !== qrGenRef.current) return;
      setQrError(e instanceof Error ? e.message : String(e));
    }
  }, [loadFeed, refreshAuth, stopPoll]);

  startQrRef.current = startQr;

  useEffect(() => {
    if (!loginOpen) {
      stopPoll();
      return;
    }
    void startQrRef.current();
    return () => stopPoll();
  }, [loginOpen, stopPoll]);

  // Single HTMLAudioElement for the app lifetime — always pause+detach on cleanup
  // so Strict Mode remount / HMR cannot leave orphan streams playing.
  useEffect(() => {
    if (typeof Audio === "undefined") return;
    const el = new Audio();
    el.preload = "metadata";
    audioRef.current = el;
    setAudio(el);
    return () => {
      playGenRef.current += 1;
      el.pause();
      el.removeAttribute("src");
      el.load();
      if (audioRef.current === el) audioRef.current = null;
      setAudio(null);
    };
  }, []);

  const pulse = usePulseEngine(!!snapshot.current && snapshot.playing);

  useEffect(() => {
    if (!audio) return;
    audio.volume = muted ? 0 : volume;
  }, [audio, volume, muted]);

  useEffect(() => {
    try {
      localStorage.setItem("wyyyy.volume", String(volume));
      localStorage.setItem("wyyyy.muted", muted ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [volume, muted]);

  const stopAudioElement = useCallback((el: HTMLAudioElement) => {
    el.pause();
    try {
      el.currentTime = 0;
    } catch {
      /* ignore */
    }
  }, []);

  /** Apply a new media URL to the singleton element (never spawn another). */
  const loadAudioUrl = useCallback(
    (url: string, autoplay: boolean) => {
      const el = audioRef.current;
      if (!el) return;
      stopAudioElement(el);
      el.src = url;
      setPositionMs(0);
      if (autoplay) {
        void el.play().catch(() => undefined);
      }
    },
    [stopAudioElement],
  );

  useEffect(() => {
    if (!audio || !audioUrl) return;
    loadAudioUrl(audioUrl, true);
  }, [audio, audioUrl, loadAudioUrl]);

  useEffect(() => {
    if (!audio) return;
    if (snapshot.playing) {
      if (audio.paused && audio.getAttribute("src")) {
        void audio.play().catch(() => undefined);
      }
    } else {
      audio.pause();
    }
  }, [audio, snapshot.playing]);

  const refreshQueue = useCallback(async () => {
    const q = await playerQueue();
    if (q.length) {
      setQueue(q);
      queueRef.current = q;
    }
  }, []);

  const prefetchNextUrl = useCallback((list: Track[], currentId: string | null) => {
    if (!list.length) return;
    const i = currentId ? list.findIndex((t) => t.id === currentId) : -1;
    const next = i >= 0 ? list[i + 1] : list[0];
    if (!next || urlCacheRef.current.has(next.id)) return;
    void resolvePlayUrl(next)
      .then((url) => {
        if (!url.url) return;
        const cache = urlCacheRef.current;
        cache.set(next.id, url.url);
        while (cache.size > URL_CACHE_MAX) {
          const oldest = cache.keys().next().value;
          if (oldest === undefined) break;
          cache.delete(oldest);
        }
      })
      .catch(() => undefined);
  }, []);

  const handleExtendQueue = useCallback(
    async (list: Track[]) => {
      if (!list.length) return;
      const snap = await playerSetQueue(list);
      // Backend may prepend the still-playing track when it wasn't in `list`
      // (e.g. entered FM while another session was playing). Prefer authoritative queue.
      const q = await playerQueue();
      const effective = q.length ? q : list;
      setQueue(effective);
      queueRef.current = effective;
      // Only bump queueLen / align current when ids match — never clobber a
      // concurrent auto-next with a stale extend snapshot.
      if (snap) {
        setSnapshot((s) => ({
          ...s,
          queueLen: snap.queueLen,
          current:
            s.current?.id && snap.current?.id === s.current.id
              ? snap.current
              : s.current,
        }));
      }
      prefetchNextUrl(effective, snapshot.current?.id ?? null);
    },
    [prefetchNextUrl, snapshot.current?.id],
  );

  useEffect(() => {
    if (!audio) return;
    let raf = 0;
    let lastShown = -1;
    const onTime = () => {
      if (seekingRef.current) return;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const ms = Math.floor(audio.currentTime * 1000);
        // Skip tiny deltas — cuts App re-renders while scrub UI stays smooth enough
        if (Math.abs(ms - lastShown) < 120) return;
        lastShown = ms;
        setPositionMs(ms);
      });
    };
    const onMeta = () => {
      const d = Math.floor(audio.duration * 1000);
      if (Number.isFinite(d) && d > 0) setDurationMs(d);
    };
    const onEnded = () => {
      void (async () => {
        const gen = ++playGenRef.current;
        const next = await playerNext();
        if (gen !== playGenRef.current) return;
        const list = queueRef.current;
        if (next?.current) {
          setPositionMs(0);
          setDurationMs(next.current.durationMs || 0);
          setSnapshot(next);
          setRecentSongs(pushRecentSong(next.current));
          try {
            const cached = urlCacheRef.current.get(next.current.id);
            if (cached) {
              urlCacheRef.current.delete(next.current.id);
              setAudioUrl(cached);
              loadAudioUrl(cached, true);
            } else {
              const { snapshot: played, url } = await playTrack(
                next.current,
                list,
              );
              if (gen !== playGenRef.current) return;
              setSnapshot(played);
              setAudioUrl(url.url);
              loadAudioUrl(url.url, true);
              setDurationMs(played.current?.durationMs || next.current.durationMs || 0);
            }
            prefetchNextUrl(list, next.current.id);
          } catch (e) {
            if (gen !== playGenRef.current) return;
            setToast(e instanceof Error ? e.message : "下一首失败");
            setSnapshot((s) => ({ ...s, playing: false }));
          }
        } else {
          setSnapshot((s) => ({ ...s, playing: false }));
        }
      })();
    };
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("loadedmetadata", onMeta);
    audio.addEventListener("durationchange", onMeta);
    audio.addEventListener("ended", onEnded);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("loadedmetadata", onMeta);
      audio.removeEventListener("durationchange", onMeta);
      audio.removeEventListener("ended", onEnded);
    };
  }, [audio, loadAudioUrl, prefetchNextUrl]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) {
        return;
      }
      if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        setMuted((m) => {
          if (!m) volumeBeforeMute.current = volume || 0.3;
          else if (volume === 0) setVolume(volumeBeforeMute.current || 0.3);
          return !m;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [volume]);

  const handlePlay = useCallback(
    async (track: Track, list: Track[]) => {
      const gen = ++playGenRef.current;
      // Immediately silence current stream so rapid clicks can't layer audio
      if (audioRef.current) stopAudioElement(audioRef.current);
      try {
        const cached = urlCacheRef.current.get(track.id);
        const { snapshot: next, url } = await playTrack(track, list);
        if (gen !== playGenRef.current) return;
        setSnapshot(next);
        const playUrl = cached || url.url;
        if (cached) urlCacheRef.current.delete(track.id);
        setAudioUrl(playUrl);
        loadAudioUrl(playUrl, true);
        setDurationMs(track.durationMs || 0);
        setQueue(list.length ? list : [track]);
        queueRef.current = list.length ? list : [track];
        setRecentSongs(pushRecentSong(track));
        if (url.message) setToast(url.message);
        else if (url.via === "unblock") setToast(`已解锁 · ${track.name}`);
        await refreshQueue();
        prefetchNextUrl(list.length ? list : [track], track.id);
      } catch (e) {
        if (gen !== playGenRef.current) return;
        setToast(e instanceof Error ? e.message : "播放失败");
      }
    },
    [loadAudioUrl, prefetchNextUrl, refreshQueue, stopAudioElement],
  );

  const handleSeek = useCallback(
    (ms: number) => {
      if (!audio) return;
      audio.currentTime = Math.max(0, ms / 1000);
      setPositionMs(Math.floor(ms));
    },
    [audio],
  );

  const handleSeekingChange = useCallback((next: boolean) => {
    seekingRef.current = next;
    setSeeking(next);
  }, []);

  const handleVolume = useCallback((v: number) => {
    const next = Math.min(1, Math.max(0, v));
    setVolume(next);
    if (next > 0) setMuted(false);
    else setMuted(true);
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((m) => {
      if (!m) {
        volumeBeforeMute.current = volume > 0 ? volume : 0.3;
        return true;
      }
      if (volume === 0) setVolume(volumeBeforeMute.current || 0.3);
      return false;
    });
  }, [volume]);

  const goNext = useCallback(async () => {
    const gen = ++playGenRef.current;
    if (audioRef.current) stopAudioElement(audioRef.current);
    const next = await playerNext();
    if (gen !== playGenRef.current) return;
    if (next?.current) {
      setPositionMs(0);
      setDurationMs(next.current.durationMs || 0);
      setSnapshot(next);
      setRecentSongs(pushRecentSong(next.current));
      try {
        const list = queueRef.current;
        const cached = urlCacheRef.current.get(next.current.id);
        if (cached) {
          urlCacheRef.current.delete(next.current.id);
          setAudioUrl(cached);
          loadAudioUrl(cached, true);
        } else {
          const { snapshot: played, url } = await playTrack(next.current, list);
          if (gen !== playGenRef.current) return;
          setSnapshot(played);
          setAudioUrl(url.url);
          loadAudioUrl(url.url, true);
          setDurationMs(played.current?.durationMs || next.current.durationMs || 0);
        }
        prefetchNextUrl(list, next.current.id);
        setRecentSongs(pushRecentSong(next.current));
      } catch (e) {
        if (gen !== playGenRef.current) return;
        setToast(e instanceof Error ? e.message : "下一首失败");
      }
      return;
    }
    const list = queueRef.current;
    if (list.length && snapshot.current) {
      const i = list.findIndex((t) => t.id === snapshot.current?.id);
      const n = list[(i + 1) % list.length];
      await handlePlay(n, list);
    }
  }, [handlePlay, loadAudioUrl, prefetchNextUrl, snapshot.current, stopAudioElement]);

  const goPrevious = useCallback(async () => {
    if (positionMs > 3000) {
      handleSeek(0);
      return;
    }
    const gen = ++playGenRef.current;
    if (audioRef.current) stopAudioElement(audioRef.current);
    const next = await playerPrevious();
    if (gen !== playGenRef.current) return;
    if (next?.current) {
      setPositionMs(0);
      setDurationMs(next.current.durationMs || 0);
      setSnapshot(next);
      setRecentSongs(pushRecentSong(next.current));
      try {
        const list = queueRef.current;
        const cached = urlCacheRef.current.get(next.current.id);
        if (cached) {
          urlCacheRef.current.delete(next.current.id);
          setAudioUrl(cached);
          loadAudioUrl(cached, true);
        } else {
          const { snapshot: played, url } = await playTrack(next.current, list);
          if (gen !== playGenRef.current) return;
          setSnapshot(played);
          setAudioUrl(url.url);
          loadAudioUrl(url.url, true);
          setDurationMs(played.current?.durationMs || next.current.durationMs || 0);
        }
        prefetchNextUrl(list, next.current.id);
        setRecentSongs(pushRecentSong(next.current));
      } catch (e) {
        if (gen !== playGenRef.current) return;
        setToast(e instanceof Error ? e.message : "上一首失败");
      }
    }
  }, [handleSeek, loadAudioUrl, positionMs, prefetchNextUrl, stopAudioElement]);

  const openPlaylist = useCallback(async (p: PlaylistCard) => {
    setRecentPlaylists(pushRecentPlaylist(p));
    setHomeDetail({
      id: p.id,
      title: p.name,
      coverUrl: p.coverUrl,
      tracks: [],
      loading: true,
      subscribed: false,
      creatorId: p.creatorId ?? "",
      specialType: p.specialType ?? 0,
    });
    try {
      const detail = await getPlaylistDetail(p.id);
      const creatorId =
        detail.creatorId ||
        detail.playlist.creatorId ||
        p.creatorId ||
        "";
      const card: PlaylistCard = {
        ...detail.playlist,
        creatorId,
      };
      setRecentPlaylists(pushRecentPlaylist(card));
      setHomeDetail({
        id: detail.playlist.id,
        title: detail.playlist.name,
        coverUrl: detail.playlist.coverUrl,
        tracks: detail.tracks,
        loading: false,
        subscribed: !!detail.subscribed,
        creatorId,
        specialType: detail.playlist.specialType ?? p.specialType ?? 0,
      });
    } catch (e) {
      setToast(e instanceof Error ? e.message : "歌单加载失败");
      setHomeDetail(null);
    }
  }, []);

  const handleToggleCollect = useCallback(async () => {
    if (!homeDetail) return;
    if (!loggedIn) {
      setToast("登录后才能收藏歌单");
      setLoginOpen(true);
      return;
    }
    if (collectBusyRef.current) return;
    const next = !homeDetail.subscribed;
    collectBusyRef.current = true;
    setCollectBusy(true);
    setHomeDetail((d) => (d ? { ...d, subscribed: next } : d));
    try {
      await setPlaylistSubscribe(homeDetail.id, next);
      setToast(next ? `已收藏 · ${homeDetail.title}` : `已取消收藏 · ${homeDetail.title}`);
      if (profile?.userId) void loadCreatedPlaylists(profile.userId);
    } catch (e) {
      setHomeDetail((d) => (d ? { ...d, subscribed: !next } : d));
      setToast(e instanceof Error ? e.message : String(e) || "收藏失败");
    } finally {
      collectBusyRef.current = false;
      setCollectBusy(false);
    }
  }, [homeDetail, loadCreatedPlaylists, loggedIn, profile?.userId]);

  const openCreatePlaylist = useCallback(() => {
    if (!loggedIn) {
      setToast("登录后才能创建歌单");
      setLoginOpen(true);
      return;
    }
    setRenameTarget(null);
    setCreatePlOpen(true);
  }, [loggedIn]);

  const openRenamePlaylist = useCallback(
    (p: PlaylistCard) => {
      if (!loggedIn) {
        setToast("登录后才能重命名歌单");
        setLoginOpen(true);
        return;
      }
      setCreatePlOpen(false);
      setRenameTarget(p);
    },
    [loggedIn],
  );

  const handleCreatePlaylist = useCallback(
    async (name: string) => {
      if (createPlBusy) return;
      setCreatePlBusy(true);
      try {
        const card = await createPlaylist(name);
        setCreatePlOpen(false);
        setToast(`已创建 · ${card.name}`);
        if (profile?.userId) await loadCreatedPlaylists(profile.userId);
        void openPlaylist({
          ...card,
          creatorId: card.creatorId || profile?.userId || "",
        });
      } catch (e) {
        setToast(e instanceof Error ? e.message : String(e) || "创建失败");
      } finally {
        setCreatePlBusy(false);
      }
    },
    [createPlBusy, loadCreatedPlaylists, openPlaylist, profile?.userId],
  );

  const handleRenamePlaylist = useCallback(
    async (name: string) => {
      if (!renameTarget || renameBusy) return;
      const id = renameTarget.id;
      setRenameBusy(true);
      try {
        const res = await renamePlaylist(id, name);
        setRenameTarget(null);
        setToast(`已重命名 · ${res.name}`);
        setCreatedPlaylists((list) =>
          list.map((p) => (p.id === id ? { ...p, name: res.name } : p)),
        );
        setHomeDetail((d) =>
          d && d.id === id ? { ...d, title: res.name } : d,
        );
        setRecentPlaylists(renameRecentPlaylist(id, res.name));
      } catch (e) {
        setToast(e instanceof Error ? e.message : String(e) || "重命名失败");
      } finally {
        setRenameBusy(false);
      }
    },
    [renameBusy, renameTarget],
  );

  const handleAddTracks = useCallback(
    async (tracks: Track[]) => {
      if (!homeDetail || tracks.length === 0) return;
      setAddTracksBusy(true);
      try {
        await playlistTracksManipulate(
          "add",
          homeDetail.id,
          tracks.map((t) => t.id),
        );
        setAddTracksOpen(false);
        setToast(`已添加 ${tracks.length} 首 · ${homeDetail.title}`);
        const detail = await getPlaylistDetail(homeDetail.id);
        setHomeDetail((d) =>
          d
            ? {
                ...d,
                tracks: detail.tracks,
                coverUrl: detail.playlist.coverUrl || d.coverUrl,
                specialType: detail.playlist.specialType ?? d.specialType,
                creatorId:
                  detail.creatorId ||
                  detail.playlist.creatorId ||
                  d.creatorId,
              }
            : d,
        );
        if (profile?.userId) void loadCreatedPlaylists(profile.userId);
      } catch (e) {
        setToast(e instanceof Error ? e.message : String(e) || "添加失败");
      } finally {
        setAddTracksBusy(false);
      }
    },
    [homeDetail, loadCreatedPlaylists, profile?.userId],
  );

  const isOwnPlaylist = useCallback(
    (detail: { id: string; creatorId: string } | null) => {
      if (!detail || !profile?.userId) return false;
      if (detail.creatorId && detail.creatorId === profile.userId) return true;
      return createdPlaylists.some((p) => p.id === detail.id);
    },
    [createdPlaylists, profile?.userId],
  );

  const handleToggleLike = useCallback(
    async (track?: Track | null) => {
      const t = track ?? snapshot.current;
      if (!t) return;
      if (!loggedIn) {
        setToast("登录后才能喜欢歌曲");
        setLoginOpen(true);
        return;
      }
      if (likeBusyRef.current) return;
      const next = !likedIds.has(t.id);
      likeBusyRef.current = true;
      setLikedIds((prev) => {
        const copy = new Set(prev);
        if (next) copy.add(t.id);
        else copy.delete(t.id);
        return copy;
      });
      try {
        await setSongLike(t.id, next);
        setToast(next ? `已喜欢 · ${t.name}` : `已取消喜欢 · ${t.name}`);
      } catch (e) {
        setLikedIds((prev) => {
          const copy = new Set(prev);
          if (next) copy.delete(t.id);
          else copy.add(t.id);
          return copy;
        });
        setToast(e instanceof Error ? e.message : "喜欢失败");
      } finally {
        likeBusyRef.current = false;
      }
    },
    [likedIds, loggedIn, snapshot.current],
  );

  const patchLocal = useCallback((partial: Partial<PlayerSnapshot>) => {
    setSnapshot((s) => ({ ...s, ...partial }));
  }, []);

  const goNav = (id: NavId) => {
    setNav(id);
    setHomeDetail(null);
    setQuery("");
    if (id === "recent" && loggedIn) {
      void syncAccountRecent();
    }
  };

  const effectiveDuration =
    durationMs > 0 ? durationMs : snapshot.current?.durationMs || 0;

  return (
    <div
      className={`shell ${nowPlayingOpen ? "is-now-playing" : ""}`}
      style={
        snapshot.current?.coverUrl
          ? ({
              ["--shell-cover"]: `url(${ambientCoverUrl(snapshot.current.coverUrl)})`,
            } as CSSProperties)
          : undefined
      }
    >
      <div className="shell__ambient" aria-hidden />
      <TitleBar
        title={snapshot.current?.name ? `${snapshot.current.name} · WYYYY` : "WYYYY"}
        playing={snapshot.playing}
      />
      <Sidebar
        active={nav}
        onNavigate={goNav}
        loggedIn={loggedIn}
        createdPlaylists={createdPlaylists}
        activePlaylistId={homeDetail?.id ?? null}
        onOpenPlaylist={(p) => void openPlaylist(p)}
        onCreatePlaylist={openCreatePlaylist}
        onRenamePlaylist={openRenamePlaylist}
      />
      <div className="shell__main">
        <main className="shell__content scroll-area" id="main">
          {homeDetail ? (
            <PlaylistDetailView
              title={homeDetail.title}
              coverUrl={homeDetail.coverUrl}
              tracks={homeDetail.tracks}
              loading={homeDetail.loading}
              activeId={snapshot.current?.id ?? null}
              onBack={() => setHomeDetail(null)}
              onPlay={handlePlay}
              onPlayAll={() => {
                if (homeDetail.tracks[0]) {
                  void handlePlay(homeDetail.tracks[0], homeDetail.tracks);
                }
              }}
              collected={homeDetail.subscribed}
              canCollect={
                !!profile?.userId &&
                !isOwnPlaylist(homeDetail) &&
                !!homeDetail.creatorId
              }
              collectBusy={collectBusy}
              onToggleCollect={() => void handleToggleCollect()}
              canAddTracks={
                isOwnPlaylist(homeDetail) && homeDetail.specialType !== 5
              }
              onAddTracks={() => setAddTracksOpen(true)}
              canRename={
                isOwnPlaylist(homeDetail) && homeDetail.specialType !== 5
              }
              onRename={() => {
                if (!homeDetail) return;
                openRenamePlaylist({
                  id: homeDetail.id,
                  name: homeDetail.title,
                  coverUrl: homeDetail.coverUrl,
                  trackCount: homeDetail.tracks.length,
                  creatorId: homeDetail.creatorId,
                  specialType: homeDetail.specialType,
                });
              }}
              likedIds={likedIds}
              canLike={loggedIn}
              onToggleLike={(t) => void handleToggleLike(t)}
            />
          ) : null}
          {!homeDetail && nav === "daily" ? (
            <DailyView
              tracks={feed?.daily ?? []}
              loading={loading}
              loggedIn={loggedIn}
              activeId={snapshot.current?.id ?? null}
              likedIds={likedIds}
              onPlay={handlePlay}
              onToggleLike={(t) => void handleToggleLike(t)}
              onLogin={() => setLoginOpen(true)}
            />
          ) : null}
          {!homeDetail && nav === "home" ? (
            <HomeView
              feed={feed}
              loading={loading}
              query={query}
              onQuery={setQuery}
              activeId={snapshot.current?.id ?? null}
              onPlay={handlePlay}
              onOpenPlaylist={(p) => void openPlaylist(p)}
              loggedIn={loggedIn}
              likedIds={likedIds}
              onToggleLike={(t) => void handleToggleLike(t)}
              onLogin={() => setLoginOpen(true)}
            />
          ) : null}
          {!homeDetail && nav === "fm" ? (
            <FmView
              loggedIn={loggedIn}
              onLogin={() => setLoginOpen(true)}
              onPlay={handlePlay}
              onToggle={async () => {
                const next = await playerToggle();
                if (next) setSnapshot(next);
                else patchLocal({ playing: !snapshot.playing });
              }}
              onExtendQueue={(list) => void handleExtendQueue(list)}
              activeTrack={snapshot.current}
              playing={snapshot.playing}
              positionMs={positionMs}
              likedIds={likedIds}
              onToggleLike={(t) => void handleToggleLike(t)}
              preservePlayback={snapshot.playing || !!snapshot.current}
              pulse={pulse}
            />
          ) : null}
          {!homeDetail && nav === "recent" ? (
            <RecentView
              songs={recentSongs}
              playlists={recentPlaylists}
              loading={recentLoading}
              error={recentError}
              loggedIn={loggedIn}
              activeId={snapshot.current?.id ?? null}
              likedIds={likedIds}
              canLike={loggedIn}
              onPlay={handlePlay}
              onToggleLike={(t) => void handleToggleLike(t)}
              onOpenPlaylist={(p) => void openPlaylist(p)}
              onRetrySync={() => void syncAccountRecent()}
              onLogin={() => setLoginOpen(true)}
            />
          ) : null}
          {!homeDetail && nav === "library" ? (
            <LibraryView
              loggedIn={loggedIn}
              userId={profile?.userId ?? null}
              onLogin={() => setLoginOpen(true)}
              activeId={snapshot.current?.id ?? null}
              onPlay={handlePlay}
              onGoDiscover={() => goNav("home")}
              likedIds={likedIds}
              onToggleLike={(t) => void handleToggleLike(t)}
              onToast={setToast}
            />
          ) : null}
          {!homeDetail && nav === "cloud" ? (
            <CloudView
              loggedIn={loggedIn}
              onLogin={() => setLoginOpen(true)}
              activeId={snapshot.current?.id ?? null}
              onPlay={handlePlay}
              likedIds={likedIds}
              canLike={loggedIn}
              onToggleLike={(t) => void handleToggleLike(t)}
            />
          ) : null}
        </main>
      <PlayerBar
        snapshot={snapshot}
        positionMs={positionMs}
        durationMs={effectiveDuration}
        volume={volume}
        muted={muted}
        liked={!!snapshot.current && likedIds.has(snapshot.current.id)}
        canLike={loggedIn}
        nowPlayingOpen={nowPlayingOpen}
        onToggle={async () => {
          const next = await playerToggle();
          if (next) setSnapshot(next);
          else patchLocal({ playing: !snapshot.playing });
        }}
        onNext={() => void goNext()}
        onPrevious={() => void goPrevious()}
        onSeek={handleSeek}
        onSeekingChange={handleSeekingChange}
        onVolume={handleVolume}
        onToggleMute={handleToggleMute}
        onToggleLike={() => void handleToggleLike()}
        onShuffle={async () => {
          const next = await playerSetShuffle(!snapshot.shuffle);
          if (next) setSnapshot(next);
          else patchLocal({ shuffle: !snapshot.shuffle });
        }}
        onRepeat={async () => {
          const next = await playerCycleRepeat();
          if (next) setSnapshot(next);
          else {
            const order = ["off", "all", "one"] as const;
            const i = order.indexOf(snapshot.repeat);
            patchLocal({ repeat: order[(i + 1) % order.length] });
          }
        }}
        onOpenComments={() => {
          if (snapshot.current) {
            setQueueOpen(false);
            setCommentsOpen(true);
          }
        }}
        onOpenQueue={() => {
          setCommentsOpen(false);
          setQueueOpen(true);
        }}
        onExpand={() => {
          if (snapshot.current) setNowPlayingOpen(true);
        }}
      />
      </div>
      <AccountDock
        loggedIn={loggedIn}
        profile={profile}
        onLogin={() => setLoginOpen(true)}
        onLogout={async () => {
          await authLogout();
          setLoggedIn(false);
          setProfile(null);
          setLikedIds(new Set());
          setToast("已退出登录");
          setHomeDetail(null);
          await loadFeed();
        }}
      />
      <NowPlayingView
        open={nowPlayingOpen}
        snapshot={snapshot}
        positionMs={positionMs}
        durationMs={effectiveDuration}
        seeking={seeking}
        pulse={pulse}
        liked={!!snapshot.current && likedIds.has(snapshot.current.id)}
        canLike={loggedIn}
        volume={volume}
        muted={muted}
        onClose={() => setNowPlayingOpen(false)}
        onToggle={async () => {
          const next = await playerToggle();
          if (next) setSnapshot(next);
          else patchLocal({ playing: !snapshot.playing });
        }}
        onNext={() => void goNext()}
        onPrevious={() => void goPrevious()}
        onSeek={handleSeek}
        onSeekingChange={handleSeekingChange}
        onShuffle={async () => {
          const next = await playerSetShuffle(!snapshot.shuffle);
          if (next) setSnapshot(next);
          else patchLocal({ shuffle: !snapshot.shuffle });
        }}
        onRepeat={async () => {
          const next = await playerCycleRepeat();
          if (next) setSnapshot(next);
        }}
        onToggleLike={() => void handleToggleLike()}
        onOpenComments={() => {
          if (snapshot.current) {
            setQueueOpen(false);
            setCommentsOpen(true);
          }
        }}
        onVolume={handleVolume}
        onToggleMute={handleToggleMute}
      />
      <QueueDrawer
        open={queueOpen}
        queue={queue}
        currentId={snapshot.current?.id ?? null}
        onClose={() => setQueueOpen(false)}
        onJump={async (index) => {
          const track = queue[index];
          if (track) await handlePlay(track, queue);
          else {
            const next = await playerJumpQueue(index);
            if (next) setSnapshot(next);
          }
        }}
      />
      <CommentsDrawer
        open={commentsOpen}
        track={snapshot.current}
        onClose={() => setCommentsOpen(false)}
      />
      <AppToast message={toast} />
      <LoginModal
        open={loginOpen}
        qrSvg={qrSvg}
        statusText={qrStatus}
        error={qrError}
        onClose={() => {
          setLoginOpen(false);
          stopPoll();
        }}
        onRefresh={() => void startQr()}
      />
      <CreatePlaylistModal
        open={createPlOpen || !!renameTarget}
        mode={renameTarget ? "rename" : "create"}
        initialName={renameTarget?.name ?? ""}
        busy={createPlBusy || renameBusy}
        onClose={() => {
          if (createPlBusy || renameBusy) return;
          setCreatePlOpen(false);
          setRenameTarget(null);
        }}
        onSubmit={(name) => {
          if (renameTarget) void handleRenamePlaylist(name);
          else void handleCreatePlaylist(name);
        }}
      />
      <AddTracksModal
        open={addTracksOpen}
        busy={addTracksBusy}
        userId={profile?.userId ?? null}
        excludeIds={
          homeDetail ? new Set(homeDetail.tracks.map((t) => t.id)) : undefined
        }
        onClose={() => {
          if (!addTracksBusy) setAddTracksOpen(false);
        }}
        onConfirm={(tracks) => void handleAddTracks(tracks)}
      />
      <span className="sr-only">{qrUnikey}</span>
    </div>
  );
}

export default App;
