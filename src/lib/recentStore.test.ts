import { beforeEach, describe, expect, it } from "vitest";
import type { Track } from "./types";
import {
  loadRecentSongs,
  pushRecentSong,
  RECENT_SONGS_CAP,
} from "./recentStore";

const memory = new Map<string, string>();
const storage: Storage = {
  get length() {
    return memory.size;
  },
  clear() {
    memory.clear();
  },
  getItem(key) {
    return memory.get(key) ?? null;
  },
  key(index) {
    return [...memory.keys()][index] ?? null;
  },
  removeItem(key) {
    memory.delete(key);
  },
  setItem(key, value) {
    memory.set(key, value);
  },
};

Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: storage,
});

function track(id: string, name = id): Track {
  return {
    id,
    name,
    artists: [],
    album: "",
    coverUrl: "",
    durationMs: 1_000,
    privilege: "playable",
  };
}

describe("recentStore", () => {
  beforeEach(() => storage.clear());

  it("moves a repeated track to the front without duplicating it", () => {
    pushRecentSong(track("1", "old"));
    pushRecentSong(track("2"));
    const next = pushRecentSong(track("1", "new"));

    expect(next.map((item) => item.id)).toEqual(["1", "2"]);
    expect(next[0].name).toBe("new");
    expect(loadRecentSongs().map((item) => item.id)).toEqual(["1", "2"]);
  });

  it("caps persisted recent songs at the configured limit", () => {
    for (let i = 0; i < RECENT_SONGS_CAP + 5; i += 1) {
      pushRecentSong(track(String(i)));
    }

    const saved = loadRecentSongs();
    expect(saved).toHaveLength(RECENT_SONGS_CAP);
    expect(saved[0].id).toBe(String(RECENT_SONGS_CAP + 4));
    expect(saved[saved.length - 1]?.id).toBe("5");
  });
});
