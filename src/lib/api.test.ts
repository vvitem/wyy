import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import {
  authLogout,
  getHomeFeed,
  getSongsDetail,
  recoverUnblockPlaybackFailure,
  reportUnblockPlaybackFailure,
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

  it("short-circuits gray playback failure reporting outside Tauri", async () => {
    await expect(
      reportUnblockPlaybackFailure(
        "https://audio.example/fail.mp3",
        "MEDIA_ERR_NETWORK",
      ),
    ).resolves.toBe(false);
    await expect(
      recoverUnblockPlaybackFailure(
        "https://audio.example/fail.mp3",
        "MEDIA_ERR_NETWORK",
      ),
    ).resolves.toBeNull();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("uses the recovery command and preserves a backend no-match result", async () => {
    setTauriMode();
    invokeMock.mockResolvedValueOnce(null);

    await expect(
      recoverUnblockPlaybackFailure(
        "https://audio.example/unattributed.mp3",
        "MEDIA_ERR_DECODE",
      ),
    ).resolves.toBeNull();
    expect(invokeMock).toHaveBeenCalledWith(
      "recover_unblock_playback_failure",
      {
        url: "https://audio.example/unattributed.mp3",
        error: "MEDIA_ERR_DECODE",
      },
    );
  });

  it("returns the recovered gray source from Tauri unchanged", async () => {
    setTauriMode();
    const recovered = {
      url: "https://audio.example/recovered.mp3",
      quality: "kugou-320",
      via: "unblock" as const,
      message: null,
    };
    invokeMock.mockResolvedValueOnce(recovered);

    await expect(
      recoverUnblockPlaybackFailure(
        "https://audio.example/fail.mp3",
        "MEDIA_ERR_NETWORK",
      ),
    ).resolves.toEqual(recovered);
  });
});
