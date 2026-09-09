import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_SETTINGS,
  migrateAppSettings,
  type AppSettings,
} from "./settings";
import { loadAppSettings, saveAppSettings } from "./settingsStore";
import { syncUnblockConfig } from "./unblockSettings";

type SettingsUpdater = AppSettings | ((current: AppSettings) => AppSettings);

function applyRuntimeSettings(settings: AppSettings) {
  void syncUnblockConfig(settings.unblock).catch((error) => {
    console.warn("[wyyyy] failed to apply gray fallback settings", error);
  });
}

export function useAppSettings() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    void loadAppSettings().then((loaded) => {
      if (cancelled) return;
      setSettings(loaded);
      applyRuntimeSettings(loaded);
      setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const updateSettings = useCallback((updater: SettingsUpdater) => {
    setSettings((current) => {
      const next = migrateAppSettings(
        typeof updater === "function" ? updater(current) : updater,
      );
      saveChainRef.current = saveChainRef.current
        .catch(() => undefined)
        .then(() => saveAppSettings(next));
      applyRuntimeSettings(next);
      return next;
    });
  }, []);

  return { settings, ready, updateSettings };
}
