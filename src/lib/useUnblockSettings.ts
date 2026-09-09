import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AppSettings } from "./settings";

function isTauri() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

type Options = {
  settings: AppSettings["unblock"];
  ready: boolean;
  onError?: (message: string) => void;
};

export function useUnblockSettings({ settings, ready, onError }: Options) {
  useEffect(() => {
    if (!isTauri() || !ready) return;
    let cancelled = false;
    void invoke("set_unblock_config", {
      config: {
        enabled: settings.enabled,
        highConfidenceOnly: settings.highConfidenceOnly,
        sourcePriority: settings.sourcePriority,
        customResolverEndpoint: settings.customResolverEndpoint,
      },
    }).catch((error) => {
      if (!cancelled) {
        onError?.(
          error instanceof Error
            ? error.message
            : `灰歌设置同步失败：${String(error)}`,
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    onError,
    ready,
    settings.customResolverEndpoint,
    settings.enabled,
    settings.highConfidenceOnly,
    settings.sourcePriority,
  ]);
}
