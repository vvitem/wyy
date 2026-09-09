import { useCallback, useRef } from "react";
import { resolvePlayUrl } from "./api";
import type { Track } from "./types";

const DEFAULT_CACHE_SIZE = 6;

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

export function rememberPlayUrl(
  cache: Map<string, string>,
  trackId: string,
  url: string,
  maxSize: number,
) {
  if (!url || maxSize <= 0) return;
  cache.set(trackId, url);
  while (cache.size > maxSize) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export function usePlayUrlCache(maxSize = DEFAULT_CACHE_SIZE) {
  const urlCacheRef = useRef<Map<string, string>>(new Map());

  const prefetchNextUrl = useCallback(
    (list: Track[], currentId: string | null) => {
      const next = nextTrackForPrefetch(list, currentId);
      if (!next || urlCacheRef.current.has(next.id)) return;

      void resolvePlayUrl(next)
        .then((url) => {
          rememberPlayUrl(urlCacheRef.current, next.id, url.url, maxSize);
        })
        .catch(() => undefined);
    },
    [maxSize],
  );

  return { urlCacheRef, prefetchNextUrl };
}
