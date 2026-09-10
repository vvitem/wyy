import { describe, expect, it } from "vitest";
import { reportableMediaError } from "./mediaError";

describe("reportableMediaError", () => {
  it("reports network, decode and unsupported-source failures", () => {
    expect(reportableMediaError(2)).toBe("MEDIA_ERR_NETWORK");
    expect(reportableMediaError(3)).toBe("MEDIA_ERR_DECODE");
    expect(reportableMediaError(4)).toBe("MEDIA_ERR_SRC_NOT_SUPPORTED");
  });

  it("ignores aborted playback and unknown errors", () => {
    expect(reportableMediaError(1)).toBeNull();
    expect(reportableMediaError(0)).toBeNull();
    expect(reportableMediaError(99)).toBeNull();
  });
});
