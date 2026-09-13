import { useCallback, useRef } from "react";
import { resolvePlayUrl } from "./api";
import type { Track } from "./types";

const DEFAULT_CACHE_SIZE = 8;
const DEFAULT_PREFETCH_AHEAD = 2;

export function nextTrackForPrefetch(
  list: Track[],
  currentId: string | null,
): Track | null {
  if (!list.length) return null;
  const index = currentId
    ? list.findIndex((track) => track.id === currentId)
    : -1;
  return (index >= 0 ? list[index + 1] : list[0]) ?? null;
}

function tracksForPrefetch(
  list: Track[],
  currentId: string | null,
  count: number,
) {
  if (!list.length || count <= 0) return [];
  const index = currentId
    ? list.findIndex((track) => track.id === currentId)
    : -1;
  const start = index >= 0 ? index + 1 : 0;
  return list.slice(start, start + count);
}

export function rememberPlayUrl(
  cache: Map<string, string>,
  trackId: string,
  url: string,
  maxSize: number,
) {
  if (!url || maxSize <= 0) return;
  // Refresh insertion order so recently useful URLs stay warm.
  cache.delete(trackId);
  cache.set(trackId, url);
  while (cache.size > maxSize) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export function usePlayUrlCache(
  maxSize = DEFAULT_CACHE_SIZE,
  prefetchAhead = DEFAULT_PREFETCH_AHEAD,
) {
  const urlCacheRef = useRef<Map<string, string>>(new Map());
  const inFlightRef = useRef<Set<string>>(new Set());

  const prefetchNextUrl = useCallback(
    (list: Track[], currentId: string | null) => {
      const candidates = tracksForPrefetch(list, currentId, prefetchAhead);
      for (const track of candidates) {
        if (
          urlCacheRef.current.has(track.id) ||
          inFlightRef.current.has(track.id)
        ) {
          continue;
        }

        inFlightRef.current.add(track.id);
        void resolvePlayUrl(track)
          .then((url) => {
            rememberPlayUrl(urlCacheRef.current, track.id, url.url, maxSize);
          })
          .catch(() => undefined)
          .finally(() => {
            inFlightRef.current.delete(track.id);
          });
      }
    },
    [maxSize, prefetchAhead],
  );

  return { urlCacheRef, prefetchNextUrl };
}
