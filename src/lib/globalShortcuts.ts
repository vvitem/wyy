import type { AppSettings } from "./settings";

export type GlobalShortcutAction = "toggle" | "previous" | "next" | "mute";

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
