import { LazyStore } from "@tauri-apps/plugin-store";
import {
  DEFAULT_SETTINGS,
  migrateAppSettings,
  type AppSettings,
} from "./settings";

const STORE_PATH = "settings.json";
const STORE_KEY = "settings";
const MINI_POSITION_KEY = "mini-player-position";
const BROWSER_KEY = "wyyyy.settings";
const BROWSER_MINI_POSITION_KEY = "wyyyy.mini-player-position";
const nativeStore = new LazyStore(STORE_PATH, { autoSave: 100 });

export type MiniPlayerPosition = {
  x: number;
  y: number;
};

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

function normalizePosition(value: unknown): MiniPlayerPosition | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const position = value as Record<string, unknown>;
  if (typeof position.x !== "number" || typeof position.y !== "number") {
    return null;
  }
  if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return null;
  return { x: Math.round(position.x), y: Math.round(position.y) };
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

export async function loadMiniPlayerPosition(): Promise<MiniPlayerPosition | null> {
  if (!isTauri()) {
    try {
      const raw = window.localStorage.getItem(BROWSER_MINI_POSITION_KEY);
      return raw ? normalizePosition(JSON.parse(raw)) : null;
    } catch {
      return null;
    }
  }

  try {
    return normalizePosition(await nativeStore.get<unknown>(MINI_POSITION_KEY));
  } catch (error) {
    console.warn("[settings] failed to load mini-player position", error);
    return null;
  }
}

export async function saveMiniPlayerPosition(
  position: MiniPlayerPosition,
): Promise<void> {
  const normalized = normalizePosition(position);
  if (!normalized) return;

  if (!isTauri()) {
    try {
      window.localStorage.setItem(
        BROWSER_MINI_POSITION_KEY,
        JSON.stringify(normalized),
      );
    } catch {
      // Ignore browser preview storage failures.
    }
    return;
  }

  try {
    await nativeStore.set(MINI_POSITION_KEY, normalized);
  } catch (error) {
    console.warn("[settings] failed to save mini-player position", error);
  }
}
