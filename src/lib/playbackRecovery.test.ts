import { describe, expect, it } from "vitest";
import {
  MAX_UNBLOCK_RECOVERY_ATTEMPTS,
  canAttemptUnblockRecovery,
  shouldApplyRecoveredSource,
} from "./playbackRecovery";

describe("gray playback recovery guards", () => {
  it("allows exactly two automatic recovery attempts", () => {
    expect(MAX_UNBLOCK_RECOVERY_ATTEMPTS).toBe(2);
    expect(canAttemptUnblockRecovery(0)).toBe(true);
    expect(canAttemptUnblockRecovery(1)).toBe(true);
    expect(canAttemptUnblockRecovery(2)).toBe(false);
    expect(canAttemptUnblockRecovery(3)).toBe(false);
  });

  it("applies a different recovered source while the failed source is still current", () => {
    expect(
      shouldApplyRecoveredSource(
        "https://bad.example/one.mp3",
        "https://bad.example/one.mp3",
        "https://good.example/two.mp3",
      ),
    ).toBe(true);
  });

  it("rejects stale recovery after the user changes tracks", () => {
    expect(
      shouldApplyRecoveredSource(
        "https://bad.example/one.mp3",
        "https://new-track.example/current.mp3",
        "https://good.example/two.mp3",
      ),
    ).toBe(false);
  });

  it("rejects missing or unchanged recovery results", () => {
    const failed = "https://bad.example/one.mp3";
    expect(shouldApplyRecoveredSource(failed, failed, null)).toBe(false);
    expect(shouldApplyRecoveredSource(failed, failed, undefined)).toBe(false);
    expect(shouldApplyRecoveredSource(failed, failed, failed)).toBe(false);
  });
});
