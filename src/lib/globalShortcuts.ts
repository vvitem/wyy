import {
  register,
  unregister,
  type ShortcutEvent,
} from "@tauri-apps/plugin-global-shortcut";
import type { AppSettings } from "./settings";

export type GlobalShortcutAction =
  | "toggle"
  | "previous"
  | "next"
  | "mute"
  | "volume-up"
  | "volume-down";

export type GlobalShortcutBinding = {
  shortcut: string;
  action: GlobalShortcutAction;
};

export function buildGlobalShortcutBindings(
  settings: AppSettings["shortcuts"],
): GlobalShortcutBinding[] {
  if (!settings.enabled) return [];

  const candidates: GlobalShortcutBinding[] = [
    { shortcut: settings.playPause.trim(), action: "toggle" },
    { shortcut: settings.previous.trim(), action: "previous" },
    { shortcut: settings.next.trim(), action: "next" },
    { shortcut: settings.mute.trim(), action: "mute" },
    { shortcut: settings.volumeUp.trim(), action: "volume-up" },
    { shortcut: settings.volumeDown.trim(), action: "volume-down" },
  ];

  const seen = new Set<string>();
  return candidates.filter(({ shortcut }) => {
    if (!shortcut) return false;
    const key = shortcut.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Registers the current shortcut set and returns an async cleanup function.
 * Registration is transactional: if one binding fails, earlier bindings from
 * the same batch are released so settings changes never leave stale hotkeys.
 */
export async function installGlobalShortcutBindings(
  settings: AppSettings["shortcuts"],
  onAction: (action: GlobalShortcutAction) => void,
): Promise<() => Promise<void>> {
  const bindings = buildGlobalShortcutBindings(settings);
  const registered: string[] = [];

  try {
    for (const binding of bindings) {
      await register(binding.shortcut, (event: ShortcutEvent) => {
        if (event.state === "Pressed") onAction(binding.action);
      });
      registered.push(binding.shortcut);
    }
  } catch (error) {
    if (registered.length) {
      await unregister(registered).catch(() => undefined);
    }
    const failed = bindings[registered.length]?.shortcut ?? "unknown";
    throw new Error(`快捷键 ${failed} 注册失败：${errorText(error)}`);
  }

  return async () => {
    if (!registered.length) return;
    await unregister(registered).catch((error) => {
      console.warn("[desktop] failed to unregister shortcuts", error);
    });
  };
}