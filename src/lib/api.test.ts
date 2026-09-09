import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import {
  authLogout,
  getHomeFeed,
  getSongsDetail,
  searchSongs,
} from "./api";

const invokeMock = vi.mocked(invoke);

function setBrowserMode() {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: undefined,
  });
}

function setTauriMode() {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { __TAURI_INTERNALS__: {} },
  });
}

describe("api bridge semantics", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    setBrowserMode();
  });

  it("keeps browser preview fallbacks without invoking Tauri", async () => {
    await expect(getHomeFeed()).resolves.toEqual({
      source: "empty",
      daily: [],
      playlists: [],
      radar: [],
    });
    await expect(searchSongs("hello")).resolves.toEqual([]);
    await expect(authLogout()).resolves.toBeUndefined();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("propagates real Tauri failures as Error objects", async () => {
    setTauriMode();
    invokeMock.mockRejectedValueOnce("network unavailable");

    await expect(getHomeFeed()).rejects.toThrow("network unavailable");
    expect(invokeMock).toHaveBeenCalledWith("get_home_feed", undefined);
  });

  it("does not convert Tauri search failures into empty results", async () => {
    setTauriMode();
    invokeMock.mockRejectedValueOnce({ code: "SESSION_EXPIRED" });

    await expect(searchSongs("artist")).rejects.toThrow("SESSION_EXPIRED");
  });

  it("short-circuits empty song-detail requests before IPC", async () => {
    setTauriMode();

    await expect(getSongsDetail([])).resolves.toEqual([]);
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
