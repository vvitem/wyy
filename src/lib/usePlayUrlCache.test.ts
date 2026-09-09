import { describe, expect, it } from "vitest";
import type { Track } from "./types";
import { nextTrackForPrefetch, rememberPlayUrl } from "./usePlayUrlCache";

function track(id: string): Track {
  return {
    id,
    name: id,
    artists: [],
    album: "",
    coverUrl: "",
    durationMs: 1_000,
    privilege: "playable",
  };
}

describe("play URL cache rules", () => {
  it("prefetches the first item when there is no current track", () => {
    const list = [track("1"), track("2")];
    expect(nextTrackForPrefetch(list, null)?.id).toBe("1");
  });

  it("prefetches the item after the current track without wrapping", () => {
    const list = [track("1"), track("2"), track("3")];
    expect(nextTrackForPrefetch(list, "1")?.id).toBe("2");
    expect(nextTrackForPrefetch(list, "3")).toBeNull();
    expect(nextTrackForPrefetch(list, "missing")?.id).toBe("1");
  });

  it("keeps insertion-order eviction within the configured capacity", () => {
    const cache = new Map<string, string>();
    rememberPlayUrl(cache, "1", "u1", 2);
    rememberPlayUrl(cache, "2", "u2", 2);
    rememberPlayUrl(cache, "3", "u3", 2);

    expect([...cache.entries()]).toEqual([
      ["2", "u2"],
      ["3", "u3"],
    ]);
  });

  it("ignores empty URLs and disabled caches", () => {
    const cache = new Map<string, string>();
    rememberPlayUrl(cache, "1", "", 2);
    rememberPlayUrl(cache, "2", "u2", 0);
    expect(cache.size).toBe(0);
  });
});
