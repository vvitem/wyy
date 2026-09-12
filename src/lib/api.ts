import { invoke } from "@tauri-apps/api/core";
import type { AppSettings } from "./settings";
import type {
  AuthStatus,
  CloudPage,
  CommentPage,
  HomeFeed,
  LyricPayload,
  PlayUrl,
  PlayerSnapshot,
  PlaylistDetail,
  PlaylistCard,
  QrCheckResult,
  QrStart,
  Track,
} from "./types";

const isTauri = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const emptyFeed = (): HomeFeed => ({
  source: "empty",
  daily: [],
  playlists: [],
  radar: [],
});

function toError(error: unknown): Error {
  if (error instanceof Error) return error;
  if (typeof error === "string") return new Error(error);
  try {
    return new Error(JSON.stringify(error));
  } catch {
    return new Error(String(error));
  }
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) {
    throw new Error("NOT_TAURI");
  }
  try {
    return await invoke<T>(cmd, args);
  } catch (error) {
    throw toError(error);
  }
}

async function callOrBrowserFallback<T>(
  cmd: string,
  args: Record<string, unknown> | undefined,
  fallback: T,
): Promise<T> {
  if (!isTauri()) return fallback;
  return call<T>(cmd, args);
}

export async function getHomeFeed(): Promise<HomeFeed> {
  return callOrBrowserFallback("get_home_feed", undefined, emptyFeed());
}

export async function playTrack(
  track: Track,
  queue: Track[],
): Promise<{ snapshot: PlayerSnapshot; url: PlayUrl }> {
  const [snapshot, url] = await call<[PlayerSnapshot, PlayUrl]>(
    "player_play_track",
    { track, queue },
  );
  return { snapshot, url };
}

export async function playerToggle(): Promise<PlayerSnapshot | null> {
  try {
    return await call<PlayerSnapshot>("player_toggle");
  } catch {
    return null;
  }
}

export async function playerNext(): Promise<PlayerSnapshot | null> {
  try {
    return await call<PlayerSnapshot>("player_next");
  } catch {
    return null;
  }
}

export async function playerPrevious(): Promise<PlayerSnapshot | null> {
  try {
    return await call<PlayerSnapshot>("player_previous");
  } catch {
    return null;
  }
}

export async function playerSetShuffle(
  shuffle: boolean,
): Promise<PlayerSnapshot | null> {
  try {
    return await call<PlayerSnapshot>("player_set_shuffle", { shuffle });
  } catch {
    return null;
  }
}

export async function playerCycleRepeat(): Promise<PlayerSnapshot | null> {
  try {
    return await call<PlayerSnapshot>("player_cycle_repeat");
  } catch {
    return null;
  }
}

export async function playerJumpQueue(
  index: number,
): Promise<PlayerSnapshot | null> {
  try {
    return await call<PlayerSnapshot>("player_jump_queue", { index });
  } catch {
    return null;
  }
}

export async function playerQueue(): Promise<Track[]> {
  try {
    return await call<Track[]>("player_queue");
  } catch {
    return [];
  }
}

/** Update queue without restarting the current track. */
export async function playerSetQueue(
  queue: Track[],
): Promise<PlayerSnapshot | null> {
  try {
    return await call<PlayerSnapshot>("player_set_queue", { queue });
  } catch {
    return null;
  }
}

export async function resolvePlayUrl(track: Track): Promise<PlayUrl> {
  return call<PlayUrl>("resolve_play_url", { track });
}

export async function setUnblockConfig(
  config: AppSettings["unblock"],
): Promise<void> {
  if (!isTauri()) return;
  await call<void>("set_unblock_config", { config });
}

export async function reportUnblockPlaybackFailure(
  url: string,
  error: string,
): Promise<boolean> {
  if (!isTauri() || !url) return false;
  return call<boolean>("report_unblock_playback_failure", { url, error });
}

export async function recoverUnblockPlaybackFailure(
  url: string,
  error: string,
): Promise<PlayUrl | null> {
  if (!isTauri() || !url) return null;
  return call<PlayUrl | null>("recover_unblock_playback_failure", { url, error });
}

export async function authStatus(): Promise<AuthStatus> {
  return callOrBrowserFallback("auth_status", undefined, {
    loggedIn: false,
    profile: null,
  });
}

export async function authQrStart(): Promise<QrStart> {
  return call<QrStart>("auth_qr_start");
}

export async function authQrPoll(unikey: string): Promise<QrCheckResult> {
  return call<QrCheckResult>("auth_qr_poll", { unikey });
}

export async function authLogout(): Promise<void> {
  if (!isTauri()) return;
  await call<void>("auth_logout");
}

export async function getPlaylistDetail(id: string): Promise<PlaylistDetail> {
  return call<PlaylistDetail>("get_playlist_detail", { id });
}

export async function searchSongs(
  keyword: string,
  limit = 30,
  offset = 0,
): Promise<Track[]> {
  return callOrBrowserFallback(
    "search_songs",
    { keyword, limit, offset },
    [],
  );
}

export async function searchPlaylists(
  keyword: string,
  limit = 24,
  offset = 0,
): Promise<PlaylistCard[]> {
  return callOrBrowserFallback(
    "search_playlists",
    { keyword, limit, offset },
    [],
  );
}

export async function fmGet(): Promise<Track[]> {
  return call<Track[]>("fm_get");
}

export async function fmTrash(trackId: string): Promise<void> {
  await call<void>("fm_trash", { trackId });
}

export async function getUserPlaylists(uid: string): Promise<PlaylistCard[]> {
  return call<PlaylistCard[]>("get_user_playlists", { uid });
}

export async function getCloudSongs(
  limit = 50,
  offset = 0,
): Promise<CloudPage> {
  return call<CloudPage>("get_cloud_songs", { limit, offset });
}

export async function getSongLyric(trackId: string): Promise<LyricPayload> {
  return call<LyricPayload>("get_song_lyric", { trackId });
}

export async function getLikedIds(uid: string): Promise<string[]> {
  return callOrBrowserFallback("get_liked_ids", { uid }, []);
}

export async function getRecordRecentSongs(limit = 100): Promise<Track[]> {
  return call<Track[]>("get_record_recent_songs", { limit });
}

export async function getRecordRecentPlaylists(
  limit = 100,
): Promise<PlaylistCard[]> {
  return call<PlaylistCard[]>("get_record_recent_playlists", { limit });
}

export async function setSongLike(
  trackId: string,
  like: boolean,
): Promise<{ trackId: string; liked: boolean }> {
  return call("set_song_like", { trackId, like });
}

export async function getSongComments(
  trackId: string,
  limit = 20,
  offset = 0,
): Promise<CommentPage> {
  return call<CommentPage>("get_song_comments", { trackId, limit, offset });
}

export async function setPlaylistSubscribe(
  playlistId: string,
  subscribe: boolean,
): Promise<{ playlistId: string; subscribed: boolean }> {
  return call("set_playlist_subscribe", { playlistId, subscribe });
}

export async function createPlaylist(name: string): Promise<PlaylistCard> {
  return call<PlaylistCard>("create_playlist", { name });
}

export async function renamePlaylist(
  playlistId: string,
  name: string,
): Promise<{ playlistId: string; name: string }> {
  return call("rename_playlist", { playlistId, name });
}

export async function playlistTracksManipulate(
  op: "add" | "del",
  playlistId: string,
  trackIds: string[],
): Promise<{ playlistId: string; op: string; trackIds: string[] }> {
  return call("playlist_tracks_manipulate", {
    op,
    playlistId,
    trackIds,
  });
}

export async function getSongsDetail(ids: string[]): Promise<Track[]> {
  if (ids.length === 0) return [];
  return callOrBrowserFallback("get_songs_detail", { ids }, []);
}
