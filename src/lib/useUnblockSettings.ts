import { useEffect } from "react";
import { setUnblockConfig } from "./api";
import type { AppSettings } from "./settings";

export function useUnblockSettings(settings: AppSettings, ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    void setUnblockConfig(settings.unblock).catch((error) => {
      console.warn("[unblock] failed to apply settings", error);
    });
  }, [ready, settings.unblock]);
}
