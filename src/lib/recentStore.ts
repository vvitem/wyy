import type { PlaylistCard, Track } from "./types";

const SONGS_KEY = "wyyyy.recent.songs";
const PLAYLISTS_KEY = "wyyyy.recent.playlists";
export const RECENT_SONGS_CAP = 300;
export const RECENT_PLAYLISTS_CAP = 100;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as T;
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota / private mode */
  }
}

function pushFrontById<T extends { id: string }>(
  list: T[],
  item: T,
  cap: number,
): T[] {
  const next = [item, ...list.filter((x) => x.id !== item.id)];
  return next.slice(0, cap);
}

export function loadRecentSongs(): Track[] {
  const list = readJson<Track[]>(SONGS_KEY, []);
  return Array.isArray(list) ? list.filter((t) => t && typeof t.id === "string") : [];
}

export function loadRecentPlaylists(): PlaylistCard[] {
  const list = readJson<PlaylistCard[]>(PLAYLISTS_KEY, []);
  return Array.isArray(list)
    ? list.filter((p) => p && typeof p.id === "string")
    : [];
}

export function recordRecentSong(track: Track): Track[] {
  const next = pushFrontById(loadRecentSongs(), track, RECENT_SONGS_CAP);
  writeJson(SONGS_KEY, next);
  return next;
}

/** Alias used by App.tsx */
export const pushRecentSong = recordRecentSong;

export function recordRecentPlaylist(playlist: PlaylistCard): PlaylistCard[] {
  const card: PlaylistCard = {
    id: playlist.id,
    name: playlist.name,
    coverUrl: playlist.coverUrl,
    trackCount: playlist.trackCount ?? 0,
    creatorId: playlist.creatorId,
    specialType: playlist.specialType,
  };
  const next = pushFrontById(loadRecentPlaylists(), card, RECENT_PLAYLISTS_CAP);
  writeJson(PLAYLISTS_KEY, next);
  return next;
}

/** Alias used by App.tsx */
export const pushRecentPlaylist = recordRecentPlaylist;

export function renameRecentPlaylist(
  id: string,
  name: string,
): PlaylistCard[] {
  const list = loadRecentPlaylists().map((p) =>
    p.id === id ? { ...p, name } : p,
  );
  writeJson(PLAYLISTS_KEY, list);
  return list;
}

/** Cloud-first merge: local-only items (not yet on server) stay in front. */
export function mergeRecentSongs(cloud: Track[], local: Track[]): Track[] {
  const cloudIds = new Set(cloud.map((t) => t.id));
  const localOnly = local.filter((t) => t?.id && !cloudIds.has(t.id));
  const next = [...localOnly, ...cloud].filter((t) => t && typeof t.id === "string");
  const capped = next.slice(0, RECENT_SONGS_CAP);
  writeJson(SONGS_KEY, capped);
  return capped;
}

export function mergeRecentPlaylists(
  cloud: PlaylistCard[],
  local: PlaylistCard[],
): PlaylistCard[] {
  const cloudIds = new Set(cloud.map((p) => p.id));
  const localOnly = local.filter((p) => p?.id && !cloudIds.has(p.id));
  const next = [...localOnly, ...cloud].filter(
    (p) => p && typeof p.id === "string",
  );
  const capped = next.slice(0, RECENT_PLAYLISTS_CAP);
  writeJson(PLAYLISTS_KEY, capped);
  return capped;
}
