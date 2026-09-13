import { useEffect, useRef } from "react";
import { setUnblockConfig } from "./api";
import type { AppSettings } from "./settings";

const APPLY_DEBOUNCE_MS = 180;

export function useUnblockSettings(settings: AppSettings, ready: boolean) {
  const lastAppliedRef = useRef("");

  useEffect(() => {
    if (!ready) return;

    const signature = JSON.stringify(settings.unblock);
    if (signature === lastAppliedRef.current) return;

    // Settings controls can emit several related changes in one interaction.
    // Coalesce them so the backend does not repeatedly rebuild the resolver
    // state/cache while the user is still clicking through the panel.
    const timer = window.setTimeout(() => {
      void setUnblockConfig(settings.unblock)
        .then(() => {
          lastAppliedRef.current = signature;
        })
        .catch((error) => {
          console.warn("[unblock] failed to apply settings", error);
        });
    }, APPLY_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [ready, settings.unblock]);
}
