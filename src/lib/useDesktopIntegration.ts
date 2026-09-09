import { useEffect, useRef } from "react";
import { listen } from "@tauri-apps/api/event";
import { TrayIcon } from "@tauri-apps/api/tray";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { AppSettings } from "./settings";

type DesktopPlaybackAction = "toggle" | "previous" | "next";

type Options = {
  settings: AppSettings;
  onToggle: () => void;
  onPrevious: () => void;
  onNext: () => void;
};

function isTauri() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function useDesktopIntegration({
  settings,
  onToggle,
  onPrevious,
  onNext,
}: Options) {
  const callbacksRef = useRef({ onToggle, onPrevious, onNext });
  callbacksRef.current = { onToggle, onPrevious, onNext };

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
