import { useCallback, useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { TrayIcon } from "@tauri-apps/api/tray";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { AppSettings } from "./settings";
import type { Track } from "./types";
import { normalizeCoverUrl } from "./coverUrl";
import {
  installGlobalShortcutBindings,
  type GlobalShortcutAction,
} from "./globalShortcuts";
import {
  DESKTOP_VOLUME_STEP,
  requestDesktopVolumeStep,
} from "./useAudioPreferences";
import {
  OPEN_MINI_PLAYER_EVENT,
  PLAYBACK_SEEK_EVENT,
  openMiniPlayer as openMiniPlayerWindow,
  pushMiniPlayerState,
  syncMiniPlayerWindowSettings,
  type MiniPlayerState,
} from "./miniPlayer";

type DesktopPlaybackAction = GlobalShortcutAction;

type Options = {
  settings: AppSettings;
  settingsReady: boolean;
  currentTrack: Track | null;
  playing: boolean;
  positionMs: number;
  durationMs: number;
  volume: number;
  muted: boolean;
  onToggle: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onMute: () => void;
  onSeek: (positionMs: number) => void;
  onDesktopError?: (message: string) => void;
};

type CallbackState = Pick<
  Options,
  "onToggle" | "onPrevious" | "onNext" | "onMute" | "onSeek" | "onDesktopError"
>;

type PlaybackState = {
  playing: boolean;
  positionMs: number;
};

function isTauri() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function dispatchDesktopAction(
  action: DesktopPlaybackAction,
  callbacks: React.MutableRefObject<CallbackState>,
) {
  if (action === "toggle") callbacks.current.onToggle();
  else if (action === "previous") callbacks.current.onPrevious();
  else if (action === "next") callbacks.current.onNext();
  else if (action === "mute") callbacks.current.onMute();
  else if (action === "volume-up") {
    requestDesktopVolumeStep(DESKTOP_VOLUME_STEP);
  } else if (action === "volume-down") {
    requestDesktopVolumeStep(-DESKTOP_VOLUME_STEP);
  }
}

function installMediaSessionHandlers(
  callbacks: React.MutableRefObject<CallbackState>,
  playback: React.MutableRefObject<PlaybackState>,
) {
  if (!("mediaSession" in navigator)) return () => undefined;
  const mediaSession = navigator.mediaSession;
  const handlers: MediaSessionAction[] = [
    "play",
    "pause",
    "previoustrack",
    "nexttrack",
    "seekto",
    "seekbackward",
    "seekforward",
  ];

  const set = (
    action: MediaSessionAction,
    handler: MediaSessionActionHandler | null,
  ) => {
    try {
      mediaSession.setActionHandler(action, handler);
    } catch {
      // Some WebView versions expose Media Session but not every action.
    }
  };

  set("play", () => {
    if (!playback.current.playing) callbacks.current.onToggle();
  });
  set("pause", () => {
    if (playback.current.playing) callbacks.current.onToggle();
  });
  set("previoustrack", () => callbacks.current.onPrevious());
  set("nexttrack", () => callbacks.current.onNext());
  set("seekto", (details) => {
    if (typeof details.seekTime === "number") {
      callbacks.current.onSeek(details.seekTime * 1000);
    }
  });
  set("seekbackward", (details) => {
    const delta = (details.seekOffset ?? 10) * 1000;
    callbacks.current.onSeek(Math.max(0, playback.current.positionMs - delta));
  });
  set("seekforward", (details) => {
    const delta = (details.seekOffset ?? 10) * 1000;
    callbacks.current.onSeek(playback.current.positionMs + delta);
  });

  return () => {
    handlers.forEach((action) => set(action, null));
  };
}

export function useDesktopIntegration({
  settings,
  settingsReady,
  currentTrack,
  playing,
  positionMs,
  durationMs,
  volume,
  muted,
  onToggle,
  onPrevious,
  onNext,
  onMute,
  onSeek,
  onDesktopError,
}: Options) {
  const callbacksRef = useRef<CallbackState>({
    onToggle,
    onPrevious,
    onNext,
    onMute,
    onSeek,
    onDesktopError,
  });
  callbacksRef.current = {
    onToggle,
    onPrevious,
    onNext,
    onMute,
    onSeek,
    onDesktopError,
  };

  const playbackRef = useRef<PlaybackState>({ playing, positionMs });
  playbackRef.current = { playing, positionMs };

  const miniSettingsRef = useRef(settings.miniPlayer);
  miniSettingsRef.current = settings.miniPlayer;
  const miniStateRef = useRef<MiniPlayerState>({
    track: currentTrack,
    playing,
    positionMs,
    durationMs,
    volume,
    muted,
    via: null,
  });
  miniStateRef.current = {
    track: currentTrack,
    playing,
    positionMs,
    durationMs,
    volume,
    muted,
    via: null,
  };

  const openMiniPlayer = useCallback(async () => {
    try {
      await openMiniPlayerWindow(miniSettingsRef.current);
      await pushMiniPlayerState(miniStateRef.current);
    } catch (error) {
      callbacksRef.current.onDesktopError?.(
        error instanceof Error ? error.message : String(error),
      );
    }
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void listen<DesktopPlaybackAction>(
      "desktop://playback-action",
      (event) => dispatchDesktopAction(event.payload, callbacksRef),
    ).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<number>(PLAYBACK_SEEK_EVENT, (event) => {
      callbacksRef.current.onSeek(event.payload);
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen(OPEN_MINI_PLAYER_EVENT, () => {
      void openMiniPlayer();
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [openMiniPlayer]);

  useEffect(() => {
    if (!isTauri() || !settingsReady) return;
    let disposed = false;
    let cleanup: (() => Promise<void>) | undefined;

    void installGlobalShortcutBindings(settings.shortcuts, (action) => {
      dispatchDesktopAction(action, callbacksRef);
    })
      .then((stop) => {
        if (disposed) void stop();
        else cleanup = stop;
      })
      .catch((error) => {
        callbacksRef.current.onDesktopError?.(
          error instanceof Error ? error.message : String(error),
        );
      });

    return () => {
      disposed = true;
      if (cleanup) void cleanup();
    };
  }, [
    settings.shortcuts.enabled,
    settings.shortcuts.playPause,
    settings.shortcuts.previous,
    settings.shortcuts.next,
    settings.shortcuts.mute,
    settings.shortcuts.volumeUp,
    settings.shortcuts.volumeDown,
    settingsReady,
  ]);

  useEffect(() => installMediaSessionHandlers(callbacksRef, playbackRef), []);

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const mediaSession = navigator.mediaSession;
    mediaSession.playbackState = currentTrack
      ? playing
        ? "playing"
        : "paused"
      : "none";

    if (!currentTrack) {
      mediaSession.metadata = null;
      return;
    }

    mediaSession.metadata = new MediaMetadata({
      title: currentTrack.name,
      artist: currentTrack.artists.join(" / "),
      album: currentTrack.album,
      artwork: currentTrack.coverUrl
        ? [{ src: normalizeCoverUrl(currentTrack.coverUrl) }]
        : undefined,
    });
  }, [currentTrack, playing]);

  useEffect(() => {
    if (!("mediaSession" in navigator) || durationMs <= 0) return;
    const duration = Math.max(0.001, durationMs / 1000);
    const position = Math.min(duration, Math.max(0, positionMs / 1000));
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: 1,
        position,
      });
    } catch {
      // Older WebViews may not support position state.
    }
  }, [durationMs, positionMs]);

  useEffect(() => {
    if (!isTauri()) return;
    void pushMiniPlayerState(miniStateRef.current);
  }, [currentTrack, playing, positionMs, durationMs, volume, muted]);

  useEffect(() => {
    if (!isTauri() || !settingsReady) return;
    void syncMiniPlayerWindowSettings(settings.miniPlayer).catch((error) => {
      console.warn("[mini-player] failed to sync window settings", error);
    });
  }, [
    settings.miniPlayer.alwaysOnTop,
    settings.miniPlayer.skipTaskbar,
    settingsReady,
  ]);

  useEffect(() => {
    if (!isTauri() || !settingsReady) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const window = getCurrentWindow();

    void window
      .onCloseRequested(async (event) => {
        if (
          settings.general.trayEnabled &&
          settings.general.closeBehavior === "tray"
        ) {
          event.preventDefault();
          await window.hide();
        }
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [
    settings.general.closeBehavior,
    settings.general.trayEnabled,
    settingsReady,
  ]);

  const startupAppliedRef = useRef(false);
  useEffect(() => {
    if (!isTauri() || !settingsReady || startupAppliedRef.current) return;
    startupAppliedRef.current = true;
    if (settings.general.trayEnabled && settings.general.startMinimized) {
      void getCurrentWindow().hide();
    }
  }, [
    settings.general.startMinimized,
    settings.general.trayEnabled,
    settingsReady,
  ]);

  useEffect(() => {
    if (!isTauri() || !settingsReady) return;
    void TrayIcon.getById("wyyyy-tray")
      .then((tray) => tray?.setVisible(settings.general.trayEnabled))
      .catch((error) =>
        console.warn("[desktop] failed to update tray visibility", error),
      );
  }, [settings.general.trayEnabled, settingsReady]);

  return { openMiniPlayer };
}
