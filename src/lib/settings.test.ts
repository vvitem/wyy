import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, SETTINGS_VERSION, migrateAppSettings } from "./settings";

const V7_DEFAULT_SOURCES = [
  "bodian",
  "kugou",
  "qq",
  "bilivideo",
  "pyncmd",
  "custom",
];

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
      version: 2,
      shortcuts: {
        enabled: false,
        next: "Alt+N",
        volumeUp: "Alt+Up",
        volumeDown: "Alt+Down",
      },
      updates: {
        channel: "beta",
        autoDownload: true,
        endpoint: "https://updates.example.com/{channel}/latest.json",
        pubkey: "public-key",
      },
      unblock: {
        highConfidenceOnly: false,
        validateAudio: false,
        autoBypassUnhealthy: false,
        mode: "fixed",
        fixedSource: "kugou",
        sourcePriority: ["kugou", "ytdlp", "custom"],
        customResolverEndpoint: "https://resolver.example.com/resolve",
        failureBehavior: "stop",
      },
    });
    expect(value.version).toBe(SETTINGS_VERSION);
    expect(value.shortcuts.enabled).toBe(false);
    expect(value.shortcuts.next).toBe("Alt+N");
    expect(value.shortcuts.volumeUp).toBe("Alt+Up");
    expect(value.shortcuts.volumeDown).toBe("Alt+Down");
    expect(value.updates.channel).toBe("beta");
    expect(value.updates.autoDownload).toBe(true);
    expect(value.updates.endpoint).toContain("{channel}");
    expect(value.updates.pubkey).toBe("public-key");
    expect(value.unblock.highConfidenceOnly).toBe(false);
    expect(value.unblock.validateAudio).toBe(false);
    expect(value.unblock.autoBypassUnhealthy).toBe(false);
    expect(value.unblock.mode).toBe("fixed");
    expect(value.unblock.fixedSource).toBe("kugou");
    expect(value.unblock.sourcePriority).toEqual(["kugou", "ytdlp", "custom"]);
    expect(value.unblock.customResolverEndpoint).toContain("resolver.example.com");
    expect(value.unblock.failureBehavior).toBe("stop");
  });

  it("migrates the old official/custom default to the v7 smart lane", () => {
    const value = migrateAppSettings({
      version: 2,
      unblock: {
        enabled: true,
        sourcePriority: ["official", "custom"],
      },
    });
    expect(value.unblock.sourcePriority).toEqual(V7_DEFAULT_SOURCES);
  });

  it("migrates the v4 automatic defaults to the v7 smart lane", () => {
    const value = migrateAppSettings({
      version: 4,
      unblock: {
        enabled: true,
        mode: "auto",
        fixedSource: "pyncmd",
        sourcePriority: ["pyncmd", "kugou", "custom"],
      },
    });
    expect(value.unblock.fixedSource).toBe("bodian");
    expect(value.unblock.sourcePriority).toEqual(V7_DEFAULT_SOURCES);
  });

  it("migrates the v5 Bodian defaults to include login and built-in fallbacks", () => {
    const value = migrateAppSettings({
      version: 5,
      unblock: {
        enabled: true,
        mode: "auto",
        fixedSource: "bodian",
        sourcePriority: ["bodian", "kugou", "custom"],
      },
    });
    expect(value.unblock.sourcePriority).toEqual(V7_DEFAULT_SOURCES);
  });

  it("enables pyncmd when migrating an untouched v6 default", () => {
    const value = migrateAppSettings({
      version: 6,
      unblock: {
        enabled: true,
        mode: "auto",
        fixedSource: "bodian",
        sourcePriority: ["bodian", "kugou", "qq", "bilivideo", "custom"],
      },
    });
    expect(value.unblock.sourcePriority).toEqual(V7_DEFAULT_SOURCES);
  });

  it("preserves a customized v6 source list instead of forcing pyncmd", () => {
    const value = migrateAppSettings({
      version: 6,
      unblock: {
        enabled: true,
        mode: "auto",
        fixedSource: "bodian",
        sourcePriority: ["bodian", "qq", "custom"],
      },
    });
    expect(value.unblock.sourcePriority).toEqual(["bodian", "qq", "custom"]);
  });

  it("preserves an explicitly fixed compatibility source", () => {
    const value = migrateAppSettings({
      version: 4,
      unblock: {
        enabled: true,
        mode: "fixed",
        fixedSource: "pyncmd",
        sourcePriority: ["pyncmd"],
      },
    });
    expect(value.unblock.mode).toBe("fixed");
    expect(value.unblock.fixedSource).toBe("pyncmd");
    expect(value.unblock.sourcePriority).toEqual(["pyncmd"]);
  });

  it("defaults older settings to safe update and gray behavior", () => {
    const value = migrateAppSettings({
      version: 1,
      shortcuts: { enabled: true },
      updates: { autoCheck: true },
      unblock: { enabled: true },
    });
    expect(value.shortcuts.volumeUp).toBe("CommandOrControl+Alt+Up");
    expect(value.shortcuts.volumeDown).toBe("CommandOrControl+Alt+Down");
    expect(value.updates.endpoint).toBe("");
    expect(value.updates.pubkey).toBe("");
    expect(value.unblock.failureBehavior).toBe("skip");
    expect(value.unblock.mode).toBe("auto");
    expect(value.unblock.fixedSource).toBe("bodian");
    expect(value.unblock.sourcePriority).toEqual(V7_DEFAULT_SOURCES);
    expect(value.unblock.validateAudio).toBe(true);
    expect(value.unblock.autoBypassUnhealthy).toBe(true);
  });
});
