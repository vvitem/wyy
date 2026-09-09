import { useCallback, useRef } from "react";
import { resolvePlayUrl } from "./api";
import type { Track } from "./types";

const DEFAULT_CACHE_SIZE = 6;

export function usePlayUrlCache(maxSize = DEFAULT_CACHE_SIZE) {
  const urlCacheRef = useRef<Map<string, string>>(new Map());

  const prefetchNextUrl = useCallback(
    (list: Track[], currentId: string | null) => {
      if (!list.length) return;
      const index = currentId
        ? list.findIndex((track) => track.id === currentId)
        : -1;
      const next = index >= 0 ? list[index + 1] : list[0];
      if (!next || urlCacheRef.current.has(next.id)) return;

      void resolvePlayUrl(next)
        .then((url) => {
          if (!url.url) return;
          const cache = urlCacheRef.current;
          cache.set(next.id, url.url);
          while (cache.size > maxSize) {
            const oldest = cache.keys().next().value;
            if (oldest === undefined) break;
            cache.delete(oldest);
          }
        })
        .catch(() => undefined);
    },
    [maxSize],
  );

  return { urlCacheRef, prefetchNextUrl };
}
