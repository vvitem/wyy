import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_SETTINGS,
  migrateAppSettings,
  type AppSettings,
} from "./settings";
import { loadAppSettings, saveAppSettings } from "./settingsStore";

type SettingsUpdater = AppSettings | ((current: AppSettings) => AppSettings);

export function useAppSettings() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    void loadAppSettings().then((loaded) => {
      if (cancelled) return;
      setSettings(loaded);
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
      return next;
    });
  }, []);

  return { settings, ready, updateSettings };
}
