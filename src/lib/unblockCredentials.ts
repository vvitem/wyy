import { invoke } from "@tauri-apps/api/core";

export type QqCredentialStatus = {
  configured: boolean;
  persisted: boolean;
  accountHint: string | null;
};

function isTauriRuntime() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

const EMPTY_STATUS: QqCredentialStatus = {
  configured: false,
  persisted: false,
  accountHint: null,
};

export async function getQqCredentialStatus(): Promise<QqCredentialStatus> {
  if (!isTauriRuntime()) return EMPTY_STATUS;
  return invoke<QqCredentialStatus>("get_qq_credential_status");
}

export async function bindQqMusicCookie(
  cookie: string,
): Promise<QqCredentialStatus> {
  if (!isTauriRuntime()) return EMPTY_STATUS;
  return invoke<QqCredentialStatus>("set_qq_music_cookie", { cookie });
}

export async function clearQqMusicCookie(): Promise<QqCredentialStatus> {
  if (!isTauriRuntime()) return EMPTY_STATUS;
  return invoke<QqCredentialStatus>("clear_qq_music_cookie");
}
