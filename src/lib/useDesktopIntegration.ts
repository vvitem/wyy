import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { TrayIcon } from "@tauri-apps/api/tray";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { AppSettings } from "./settings";
import type { Track } from "./types";
import { normalizeCoverUrl } from "./coverUrl";
import { installGlobalShortcutBindings } from "./globalShortcuts";

type DesktopPlaybackAction = "toggle" | "previous" | "next" | "mute";

type Options = {
  settings: AppSettings;
  currentTrack: Track | null;
  playing: boolean;
  positionMs: number;
  durationMs: number;
  onToggle: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onMute: () => void;
  onSeek: (positionMs: number) => void;
  onShortcutError?: (message: string) => void;
};

function isTauri() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function installMediaSessionHandlers(
  callbacks: React.MutableRefObject<{
    onToggle: () => void;
    onPrevious: () => void;
    onNext: () => void;
    onMute: () => void;
    onSeek: (positionMs: number) => void;
    onShortcutError?: (message: string) => void;
  }>,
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

  set("play", () => callbacks.current.onToggle());
  set("pause", () => callbacks.current.onToggle());
  set("previoustrack", () => callbacks.current.onPrevious());
  set("nexttrack", () => callbacks.current.onNext());
  set("seekto", (details) => {
    if (typeof details.seekTime === "number") {
      callbacks.current.onSeek(details.seekTime * 1000);
    }
  });
  set("seekbackward", (details) => {
    const delta = (details.seekOffset ?? 10) * 1000;
    const current = navigator.mediaSession;
    void current;
    callbacks.current.onSeek(Math.max(0, window.__wyyyyMediaPositionMs - delta));
  });
  set("seekforward", (details) => {
    const delta = (details.seekOffset ?? 10) * 1000;
    callbacks.current.onSeek(window.__wyyyyMediaPositionMs + delta);
  });

  return () => {
    handlers.forEach((action) => set(action, null));
  };
}

declare global {
  interface Window {
    __wyyyyMediaPositionMs: number;
  }
}

export function useDesktopIntegration({
  settings,
  currentTrack,
  playing,
  positionMs,
  durationMs,
  onToggle,
  onPrevious,
  onNext,
  onMute,
  onSeek,
  onShortcutError,
}: Options) {
  const callbacksRef = useRef({
    onToggle,
    onPrevious,
    onNext,
    onMute,
    onSeek,
    onShortcutError,
  });
  callbacksRef.current = {
    onToggle,
    onPrevious,
    onNext,
    onMute,
    onSeek,
    onShortcutError,
  };
  window.__wyyyyMediaPositionMs = positionMs;

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void listen<DesktopPlaybackAction>(
      "desktop://playback-action",
      (event) => {
        if (event.payload === "toggle") callbacksRef.current.onToggle();
        else if (event.payload === "previous") {
          callbacksRef.current.onPrevious();
        } else if (event.payload === "next") {
          callbacksRef.current.onNext();
        } else if (event.payload === "mute") {
          callbacksRef.current.onMute();
        }
      },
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
    let cleanup: (() => Promise<void>) | undefined;

    void installGlobalShortcutBindings(settings.shortcuts, (action) => {
      if (action === "toggle") callbacksRef.current.onToggle();
      else if (action === "previous") callbacksRef.current.onPrevious();
      else if (action === "next") callbacksRef.current.onNext();
      else if (action === "mute") callbacksRef.current.onMute();
    })
      .then((stop) => {
        if (disposed) void stop();
        else cleanup = stop;
      })
      .catch((error) => {
        callbacksRef.current.onShortcutError?.(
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
  ]);

  useEffect(() => installMediaSessionHandlers(callbacksRef), []);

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
  }, [settings.general.closeBehavior, settings.general.trayEnabled]);

  useEffect(() => {
    if (!isTauri()) return;
    void TrayIcon.getById("wyyyy-tray")
      .then((tray) => tray?.setVisible(settings.general.trayEnabled))
      .catch((error) =>
        console.warn("[desktop] failed to update tray visibility", error),
      );
  }, [settings.general.trayEnabled]);
}
