import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { UpdateChannel } from "./settings";

export type UpdateMetadata = {
  version: string;
  currentVersion: string;
  body?: string | null;
  date?: string | null;
  downloaded: boolean;
};

export type UpdateProgress = {
  downloaded: number;
  contentLength?: number | null;
  finished: boolean;
};

export type UpdateRuntimeConfig = {
  endpoint: string;
  pubkey: string;
  channel: UpdateChannel;
};

export function isUpdaterConfigured(config: UpdateRuntimeConfig) {
  return !!config.endpoint.trim() && !!config.pubkey.trim();
}

function isTauri() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function checkForUpdate(
  config: UpdateRuntimeConfig,
): Promise<UpdateMetadata | null> {
  if (!isTauri()) return null;
  return invoke<UpdateMetadata | null>("check_for_update", {
    endpoint: config.endpoint,
    pubkey: config.pubkey,
    channel: config.channel,
  });
}

export async function downloadUpdate(
  onProgress?: (progress: UpdateProgress) => void,
): Promise<UpdateMetadata> {
  if (!isTauri()) throw new Error("更新仅支持桌面应用");
  const unlisten = onProgress
    ? await listen<UpdateProgress>("updater://progress", (event) => {
        onProgress(event.payload);
      })
    : null;
  try {
    return await invoke<UpdateMetadata>("download_update");
  } finally {
    unlisten?.();
  }
}

export async function installUpdate(): Promise<void> {
  if (!isTauri()) throw new Error("更新仅支持桌面应用");
  await invoke("install_update");
}
