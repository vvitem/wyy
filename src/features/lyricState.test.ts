import { describe, expect, it } from "vitest";
import type { LyricPayload } from "../lib/types";
import { lyricForTrack, type TrackLyricState } from "./lyricState";

const payload: LyricPayload = {
  trackId: "track-a",
  lines: [{ timeMs: 1_000, text: "上一首歌词" }],
  translated: [],
  raw: "[00:01.000]上一首歌词",
};

describe("lyricForTrack", () => {
  it("never exposes a previous track's lyric during a track switch", () => {
    const state: TrackLyricState = payload;

    expect(lyricForTrack(state, "track-a")).toBe(payload);
    expect(lyricForTrack(state, "track-b")).toBeNull();
  });

  it("returns no lyric before a track has loaded", () => {
    expect(lyricForTrack(null, "track-a")).toBeNull();
  });
});
