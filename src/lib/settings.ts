export const SETTINGS_VERSION = 3;

export type CloseBehavior = "tray" | "quit";
export type UpdateChannel = "stable" | "beta";
export type GrayFailureBehavior = "skip" | "stop";

export type AppSettings = {
  version: 3;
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
    sourcePriority: string[];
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
    endpoint: "",
    pubkey: "",
  },
  unblock: {
    enabled: true,
    highConfidenceOnly: true,
    sourcePriority: ["pyncmd", "kugou", "kuwo", "custom"],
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

function sourcePriorityForVersion(root: UnknownRecord, unblock: UnknownRecord) {
  const incomingVersion =
    typeof root.version === "number" && Number.isFinite(root.version)
      ? root.version
      : 0;
  const incoming = Array.isArray(unblock.sourcePriority)
    ? unblock.sourcePriority.filter(
        (item): item is string => typeof item === "string" && !!item.trim(),
      )
    : [];

  // v1/v2 shipped with ["official", "custom"]. Official is no longer a
  // fallback provider (it is always tried first), so transparently migrate that
  // old default to the new built-in provider chain. Preserve genuinely custom
  // source lists instead of rewriting user intent.
  if (
    incomingVersion < 3 &&
    incoming.length === 2 &&
    incoming[0]?.toLowerCase() === "official" &&
    incoming[1]?.toLowerCase() === "custom"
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
      endpoint: text(updates.endpoint, DEFAULT_SETTINGS.updates.endpoint),
      pubkey: text(updates.pubkey, DEFAULT_SETTINGS.updates.pubkey),
    },
    unblock: {
      enabled: bool(unblock.enabled, DEFAULT_SETTINGS.unblock.enabled),
      highConfidenceOnly: bool(
        unblock.highConfidenceOnly,
        DEFAULT_SETTINGS.unblock.highConfidenceOnly,
      ),
      sourcePriority,
      customResolverEndpoint: text(
        unblock.customResolverEndpoint,
        DEFAULT_SETTINGS.unblock.customResolverEndpoint,
      ),
      failureBehavior,
    },
  };
}
