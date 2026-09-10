import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { AppSettings } from "./settings";
import { loadMiniPlayerPosition } from "./settingsStore";
import type { PlayVia, Track } from "./types";

export const MINI_PLAYER_LABEL = "mini-player";
export const MINI_PLAYER_STATE_EVENT = "mini://state";
export const OPEN_MINI_PLAYER_EVENT = "desktop://open-mini-player";
export const PLAYBACK_ACTION_EVENT = "desktop://playback-action";
export const PLAYBACK_SEEK_EVENT = "desktop://seek-to";

export type MiniPlayerAction = "toggle" | "previous" | "next" | "mute";

export type MiniPlayerState = {
  track: Track | null;
  playing: boolean;
  positionMs: number;
  durationMs: number;
  volume: number;
  muted: boolean;
  via: PlayVia | null;
};

export function isTauriRuntime() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function syncMiniPlayerWindowSettings(
  settings: AppSettings["miniPlayer"],
): Promise<void> {
  if (!isTauriRuntime()) return;
  const mini = await WebviewWindow.getByLabel(MINI_PLAYER_LABEL);
  if (!mini) return;
  await Promise.allSettled([
    mini.setAlwaysOnTop(settings.alwaysOnTop),
    mini.setSkipTaskbar(settings.skipTaskbar),
  ]);
}

export async function openMiniPlayer(
  settings: AppSettings["miniPlayer"],
): Promise<void> {
  if (!isTauriRuntime()) return;

  const existing = await WebviewWindow.getByLabel(MINI_PLAYER_LABEL);
  if (existing) {
    await Promise.allSettled([
      existing.setAlwaysOnTop(settings.alwaysOnTop),
      existing.setSkipTaskbar(settings.skipTaskbar),
      existing.show(),
      existing.setFocus(),
    ]);
    return;
  }

  const savedPosition = settings.rememberPosition
    ? await loadMiniPlayerPosition()
    : null;

  const mini = new WebviewWindow(MINI_PLAYER_LABEL, {
    url: "/?mini=1",
    title: "WYYYY Mini Player",
    width: 390,
    height: 138,
    minWidth: 350,
    minHeight: 122,
    resizable: false,
    decorations: false,
    transparent: true,
    shadow: true,
    alwaysOnTop: settings.alwaysOnTop,
    skipTaskbar: settings.skipTaskbar,
    center: !savedPosition,
    x: savedPosition?.x,
    y: savedPosition?.y,
  });

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    void mini.once("tauri://created", () => {
      if (settled) return;
      settled = true;
      resolve();
    });
    void mini.once("tauri://error", (event) => {
      if (settled) return;
      settled = true;
      reject(new Error(`迷你播放器创建失败：${String(event.payload)}`));
    });
  });
}

export async function pushMiniPlayerState(state: MiniPlayerState): Promise<void> {
  if (!isTauriRuntime()) return;
  const mini = await WebviewWindow.getByLabel(MINI_PLAYER_LABEL);
  if (!mini) return;
  await emitTo(MINI_PLAYER_LABEL, MINI_PLAYER_STATE_EVENT, state).catch((error) => {
    console.warn("[mini-player] failed to push state", error);
  });
}

export async function emitMiniPlayerAction(
  action: MiniPlayerAction,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await emitTo("main", PLAYBACK_ACTION_EVENT, action);
}

export async function emitMiniPlayerSeek(positionMs: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await emitTo("main", PLAYBACK_SEEK_EVENT, Math.max(0, Math.floor(positionMs)));
}

export async function listenMiniPlayerState(
  handler: (state: MiniPlayerState) => void,
): Promise<UnlistenFn> {
  return listen<MiniPlayerState>(MINI_PLAYER_STATE_EVENT, (event) => {
    handler(event.payload);
  });
}
