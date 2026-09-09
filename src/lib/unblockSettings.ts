import { invoke } from "@tauri-apps/api/core";
import type { AppSettings } from "./settings";

const isTauri = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function syncUnblockConfig(
  unblock: AppSettings["unblock"],
): Promise<void> {
  if (!isTauri()) return;
  await invoke("set_unblock_config", {
    config: {
      enabled: unblock.enabled,
      highConfidenceOnly: unblock.highConfidenceOnly,
      sourcePriority: unblock.sourcePriority,
      customResolverEndpoint: unblock.customResolverEndpoint,
      failureBehavior: unblock.failureBehavior,
    },
  });
}
