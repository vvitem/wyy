import { LazyStore } from "@tauri-apps/plugin-store";
import {
  DEFAULT_SETTINGS,
  migrateAppSettings,
  type AppSettings,
} from "./settings";

const STORE_PATH = "settings.json";
const STORE_KEY = "settings";
const BROWSER_KEY = "wyyyy.settings";
const nativeStore = new LazyStore(STORE_PATH, { autoSave: 100 });

function isTauri() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function readBrowserSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(BROWSER_KEY);
    return raw ? migrateAppSettings(JSON.parse(raw)) : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function writeBrowserSettings(settings: AppSettings) {
  try {
    window.localStorage.setItem(BROWSER_KEY, JSON.stringify(settings));
  } catch {
    // Browser preview storage may be disabled; in-memory settings still work.
  }
}

export async function loadAppSettings(): Promise<AppSettings> {
  if (!isTauri()) return readBrowserSettings();
  try {
    const value = await nativeStore.get<unknown>(STORE_KEY);
    const migrated = migrateAppSettings(value);
    if (
      value === undefined ||
      JSON.stringify(value) !== JSON.stringify(migrated)
    ) {
      await nativeStore.set(STORE_KEY, migrated);
    }
    return migrated;
  } catch (error) {
    console.warn(
      "[settings] native store unavailable; using browser fallback",
      error,
    );
    return readBrowserSettings();
  }
}

export async function saveAppSettings(settings: AppSettings): Promise<void> {
  const normalized = migrateAppSettings(settings);
  if (!isTauri()) {
    writeBrowserSettings(normalized);
    return;
  }
  try {
    await nativeStore.set(STORE_KEY, normalized);
  } catch (error) {
    console.warn(
      "[settings] native store save failed; using browser fallback",
      error,
    );
    writeBrowserSettings(normalized);
  }
}
