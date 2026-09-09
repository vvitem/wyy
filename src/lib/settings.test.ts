import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, migrateAppSettings } from "./settings";

describe("migrateAppSettings", () => {
  it("returns safe defaults for missing or malformed data", () => {
    expect(migrateAppSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(migrateAppSettings("broken")).toEqual(DEFAULT_SETTINGS);
  });

  it("normalizes impossible tray close combinations", () => {
    const value = migrateAppSettings({
      general: { trayEnabled: false, closeBehavior: "tray" },
    });
    expect(value.general.trayEnabled).toBe(false);
    expect(value.general.closeBehavior).toBe("quit");
  });

  it("preserves supported future-facing preferences", () => {
    const value = migrateAppSettings({
      shortcuts: { enabled: false, next: "Alt+N" },
      updates: { channel: "beta", autoDownload: true },
      unblock: { highConfidenceOnly: false, sourcePriority: ["local"] },
    });
    expect(value.shortcuts.enabled).toBe(false);
    expect(value.shortcuts.next).toBe("Alt+N");
    expect(value.updates.channel).toBe("beta");
    expect(value.updates.autoDownload).toBe(true);
    expect(value.unblock.highConfidenceOnly).toBe(false);
    expect(value.unblock.sourcePriority).toEqual(["local"]);
  });
});
