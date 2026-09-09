import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, SETTINGS_VERSION, migrateAppSettings } from "./settings";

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

  it("preserves supported desktop and fallback preferences", () => {
    const value = migrateAppSettings({
      version: 1,
      shortcuts: { enabled: false, next: "Alt+N" },
      updates: {
        channel: "beta",
        autoDownload: true,
        endpoint: "https://updates.example.com/{channel}/latest.json",
        pubkey: "public-key",
      },
      unblock: {
        highConfidenceOnly: false,
        sourcePriority: ["local", "custom"],
        customResolverEndpoint: "https://resolver.example.com/resolve",
        failureBehavior: "stop",
      },
    });
    expect(value.version).toBe(SETTINGS_VERSION);
    expect(value.shortcuts.enabled).toBe(false);
    expect(value.shortcuts.next).toBe("Alt+N");
    expect(value.updates.channel).toBe("beta");
    expect(value.updates.autoDownload).toBe(true);
    expect(value.updates.endpoint).toContain("{channel}");
    expect(value.updates.pubkey).toBe("public-key");
    expect(value.unblock.highConfidenceOnly).toBe(false);
    expect(value.unblock.sourcePriority).toEqual(["local", "custom"]);
    expect(value.unblock.customResolverEndpoint).toContain("resolver.example.com");
    expect(value.unblock.failureBehavior).toBe("stop");
  });

  it("defaults old v1 settings to safe update and gray behavior", () => {
    const value = migrateAppSettings({
      version: 1,
      updates: { autoCheck: true },
      unblock: { enabled: true },
    });
    expect(value.updates.endpoint).toBe("");
    expect(value.updates.pubkey).toBe("");
    expect(value.unblock.failureBehavior).toBe("skip");
  });
});
