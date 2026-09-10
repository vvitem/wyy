export const SETTINGS_VERSION = 4;

export type CloseBehavior = "tray" | "quit";
export type UpdateChannel = "stable" | "beta";
export type GrayFailureBehavior = "skip" | "stop";
export type UnblockMode = "auto" | "fixed";
export type UnblockSource = "pyncmd" | "kugou" | "kuwo" | "custom";

const BUILD_UPDATE_ENDPOINT = (
  import.meta.env.VITE_WYYYY_UPDATE_ENDPOINT ?? ""
).trim();
const BUILD_UPDATE_PUBKEY = (
  import.meta.env.VITE_WYYYY_UPDATE_PUBKEY ?? ""
).trim();

export type AppSettings = {
  version: 4;
  general: {
    trayEnabled: boolean;
    closeBehavior: CloseBehavior;
    startMinimized: boolean;
  };
  shortcuts: {
    enabled: boolean;
    playPause: string;
    previous: string;
    next: string;
    mute: string;
    volumeUp: string;
    volumeDown: string;
  };
  miniPlayer: {
    alwaysOnTop: boolean;
    skipTaskbar: boolean;
    rememberPosition: boolean;
    showLyric: boolean;
  };
  updates: {
    autoCheck: boolean;
    autoDownload: boolean;
    channel: UpdateChannel;
    endpoint: string;
    pubkey: string;
  };
  unblock: {
    enabled: boolean;
    highConfidenceOnly: boolean;
    mode: UnblockMode;
    fixedSource: UnblockSource;
    sourcePriority: UnblockSource[];
    customResolverEndpoint: string;
    failureBehavior: GrayFailureBehavior;
  };
};

export const DEFAULT_SETTINGS: AppSettings = {
  version: SETTINGS_VERSION,
  general: {
    trayEnabled: true,
    closeBehavior: "tray",
    startMinimized: false,
  },
  shortcuts: {
    enabled: true,
    playPause: "CommandOrControl+Alt+P",
    previous: "CommandOrControl+Alt+Left",
    next: "CommandOrControl+Alt+Right",
    mute: "CommandOrControl+Alt+M",
    volumeUp: "CommandOrControl+Alt+Up",
    volumeDown: "CommandOrControl+Alt+Down",
  },
  miniPlayer: {
    alwaysOnTop: true,
    skipTaskbar: true,
    rememberPosition: true,
    showLyric: true,
  },
  updates: {
    autoCheck: true,
    autoDownload: false,
    channel: "stable",
    endpoint: BUILD_UPDATE_ENDPOINT,
    pubkey: BUILD_UPDATE_PUBKEY,
  },
  unblock: {
    enabled: true,
    highConfidenceOnly: true,
    mode: "auto",
    fixedSource: "pyncmd",
    // Kuwo is opt-in in auto mode: its upstream increasingly returns a
    // spoken "open in Kuwo app" placeholder instead of the actual song.
    sourcePriority: ["pyncmd", "kugou", "custom"],
    customResolverEndpoint: "",
    failureBehavior: "skip",
  },
};

type UnknownRecord = Record<string, unknown>;

function record(value: unknown): UnknownRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : {};
}

function bool(value: unknown, fallback: boolean) {
  return typeof value === "boolean" ? value : fallback;
}

function text(value: unknown, fallback: string) {
  return typeof value === "string" ? value.trim() : fallback;
}

function nonEmptyText(value: unknown, fallback: string) {
  const normalized = typeof value === "string" ? value.trim() : "";
  return normalized || fallback;
}

function isUnblockSource(value: unknown): value is UnblockSource {
  return value === "pyncmd" || value === "kugou" || value === "kuwo" || value === "custom";
}

function sourcePriorityForVersion(root: UnknownRecord, unblock: UnknownRecord): UnblockSource[] {
  const incomingVersion =
    typeof root.version === "number" && Number.isFinite(root.version)
      ? root.version
      : 0;
  const incoming = Array.isArray(unblock.sourcePriority)
    ? unblock.sourcePriority
        .map((item) => (typeof item === "string" ? item.trim().toLowerCase() : ""))
        .filter(isUnblockSource)
    : [];

  // v1/v2 shipped with ["official", "custom"]. Official is no longer a
  // fallback provider (it is always tried first), so transparently migrate that
  // old default to the new built-in provider chain. Preserve genuinely custom
  // source lists instead of rewriting user intent.
  if (
    incomingVersion < 3 &&
    Array.isArray(unblock.sourcePriority) &&
    unblock.sourcePriority.length === 2 &&
    String(unblock.sourcePriority[0]).toLowerCase() === "official" &&
    String(unblock.sourcePriority[1]).toLowerCase() === "custom"
  ) {
    return [...DEFAULT_SETTINGS.unblock.sourcePriority];
  }

  // v3 exposed Kuwo in the default automatic chain. Upstream now frequently
  // serves a spoken mobile-app placeholder, so migrate only that exact old
  // default to the safer auto chain while preserving user-customized lists.
  if (
    incomingVersion < 4 &&
    incoming.join(",") === "pyncmd,kugou,kuwo,custom"
  ) {
    return [...DEFAULT_SETTINGS.unblock.sourcePriority];
  }

  return incoming.length > 0
    ? [...incoming]
    : [...DEFAULT_SETTINGS.unblock.sourcePriority];
}

export function migrateAppSettings(value: unknown): AppSettings {
  const root = record(value);
  const general = record(root.general);
  const shortcuts = record(root.shortcuts);
  const miniPlayer = record(root.miniPlayer);
  const updates = record(root.updates);
  const unblock = record(root.unblock);

  const trayEnabled = bool(
    general.trayEnabled,
    DEFAULT_SETTINGS.general.trayEnabled,
  );
  const rawClose = general.closeBehavior;
  const closeBehavior: CloseBehavior =
    trayEnabled && rawClose !== "quit" ? "tray" : "quit";
  const rawChannel = updates.channel;
  const channel: UpdateChannel = rawChannel === "beta" ? "beta" : "stable";
  const rawFailureBehavior = unblock.failureBehavior;
  const failureBehavior: GrayFailureBehavior =
    rawFailureBehavior === "stop" ? "stop" : "skip";
  const sourcePriority = sourcePriorityForVersion(root, unblock);
  const mode: UnblockMode = unblock.mode === "fixed" ? "fixed" : "auto";
  const fixedSource: UnblockSource = isUnblockSource(unblock.fixedSource)
    ? unblock.fixedSource
    : DEFAULT_SETTINGS.unblock.fixedSource;

  return {
    version: SETTINGS_VERSION,
    general: {
      trayEnabled,
      closeBehavior,
      startMinimized: bool(
        general.startMinimized,
        DEFAULT_SETTINGS.general.startMinimized,
      ),
    },
    shortcuts: {
      enabled: bool(shortcuts.enabled, DEFAULT_SETTINGS.shortcuts.enabled),
      playPause: text(shortcuts.playPause, DEFAULT_SETTINGS.shortcuts.playPause),
      previous: text(shortcuts.previous, DEFAULT_SETTINGS.shortcuts.previous),
      next: text(shortcuts.next, DEFAULT_SETTINGS.shortcuts.next),
      mute: text(shortcuts.mute, DEFAULT_SETTINGS.shortcuts.mute),
      volumeUp: text(shortcuts.volumeUp, DEFAULT_SETTINGS.shortcuts.volumeUp),
      volumeDown: text(
        shortcuts.volumeDown,
        DEFAULT_SETTINGS.shortcuts.volumeDown,
      ),
    },
    miniPlayer: {
      alwaysOnTop: bool(
        miniPlayer.alwaysOnTop,
        DEFAULT_SETTINGS.miniPlayer.alwaysOnTop,
      ),
      skipTaskbar: bool(
        miniPlayer.skipTaskbar,
        DEFAULT_SETTINGS.miniPlayer.skipTaskbar,
      ),
      rememberPosition: bool(
        miniPlayer.rememberPosition,
        DEFAULT_SETTINGS.miniPlayer.rememberPosition,
      ),
      showLyric: bool(
        miniPlayer.showLyric,
        DEFAULT_SETTINGS.miniPlayer.showLyric,
      ),
    },
    updates: {
      autoCheck: bool(updates.autoCheck, DEFAULT_SETTINGS.updates.autoCheck),
      autoDownload: bool(
        updates.autoDownload,
        DEFAULT_SETTINGS.updates.autoDownload,
      ),
      channel,
      endpoint: nonEmptyText(updates.endpoint, DEFAULT_SETTINGS.updates.endpoint),
      pubkey: nonEmptyText(updates.pubkey, DEFAULT_SETTINGS.updates.pubkey),
    },
    unblock: {
      enabled: bool(unblock.enabled, DEFAULT_SETTINGS.unblock.enabled),
      highConfidenceOnly: bool(
        unblock.highConfidenceOnly,
        DEFAULT_SETTINGS.unblock.highConfidenceOnly,
      ),
      mode,
      fixedSource,
      sourcePriority,
      customResolverEndpoint: text(
        unblock.customResolverEndpoint,
        DEFAULT_SETTINGS.unblock.customResolverEndpoint,
      ),
      failureBehavior,
    },
  };
}
