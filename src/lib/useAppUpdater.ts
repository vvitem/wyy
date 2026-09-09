import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  checkForUpdate,
  downloadUpdate,
  installUpdate,
  isUpdaterConfigured,
  type UpdateMetadata,
  type UpdateProgress,
} from "./appUpdater";
import type { AppSettings } from "./settings";

export type UpdaterPhase =
  | "idle"
  | "not-configured"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  | "downloaded"
  | "installing"
  | "error";

export type AppUpdaterState = {
  phase: UpdaterPhase;
  update: UpdateMetadata | null;
  downloaded: number;
  contentLength: number | null;
  error: string | null;
};

const INITIAL_STATE: AppUpdaterState = {
  phase: "idle",
  update: null,
  downloaded: 0,
  contentLength: null,
  error: null,
};

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

type Options = {
  settings: AppSettings["updates"];
  ready: boolean;
  onNotice?: (message: string) => void;
};

export function useAppUpdater({ settings, ready, onNotice }: Options) {
  const [state, setState] = useState<AppUpdaterState>(INITIAL_STATE);
  const stateRef = useRef(state);
  stateRef.current = state;

  const config = useMemo(
    () => ({
      endpoint: settings.endpoint,
      pubkey: settings.pubkey,
      channel: settings.channel,
    }),
    [settings.channel, settings.endpoint, settings.pubkey],
  );

  const configured = isUpdaterConfigured(config);

  const applyProgress = useCallback((progress: UpdateProgress) => {
    setState((current) => ({
      ...current,
      phase: "downloading",
      downloaded: progress.finished ? current.downloaded : progress.downloaded,
      contentLength:
        typeof progress.contentLength === "number"
          ? progress.contentLength
          : current.contentLength,
    }));
  }, []);

  const downloadAvailable = useCallback(async () => {
    const current = stateRef.current;
    if (!current.update) return;
    setState((value) => ({
      ...value,
      phase: "downloading",
      downloaded: 0,
      contentLength: null,
      error: null,
    }));
    try {
      const downloaded = await downloadUpdate(applyProgress);
      setState((value) => ({
        ...value,
        phase: "downloaded",
        update: downloaded,
        error: null,
      }));
      onNotice?.(`更新 ${downloaded.version} 已下载，可随时安装`);
    } catch (error) {
      setState((value) => ({
        ...value,
        phase: "error",
        error: errorText(error),
      }));
    }
  }, [applyProgress, onNotice]);

  const checkNow = useCallback(async () => {
    if (!configured) {
      setState((current) => ({
        ...current,
        phase: "not-configured",
        update: null,
        error: null,
      }));
      return null;
    }

    setState((current) => ({
      ...current,
      phase: "checking",
      update: null,
      downloaded: 0,
      contentLength: null,
      error: null,
    }));

    try {
      const update = await checkForUpdate(config);
      if (!update) {
        setState((current) => ({
          ...current,
          phase: "up-to-date",
          update: null,
          error: null,
        }));
        return null;
      }

      setState((current) => ({
        ...current,
        phase: "available",
        update,
        error: null,
      }));
      onNotice?.(`发现新版本 ${update.version}`);
      return update;
    } catch (error) {
      setState((current) => ({
        ...current,
        phase: "error",
        update: null,
        error: errorText(error),
      }));
      return null;
    }
  }, [config, configured, onNotice]);

  const installDownloaded = useCallback(async () => {
    if (stateRef.current.phase !== "downloaded") return;
    setState((current) => ({ ...current, phase: "installing", error: null }));
    try {
      await installUpdate();
    } catch (error) {
      setState((current) => ({
        ...current,
        phase: "error",
        error: errorText(error),
      }));
    }
  }, []);

  const autoStartedRef = useRef(false);
  useEffect(() => {
    if (!ready || autoStartedRef.current) return;
    autoStartedRef.current = true;
    if (!settings.autoCheck) {
      if (!configured) {
        setState((current) => ({ ...current, phase: "not-configured" }));
      }
      return;
    }

    const timer = window.setTimeout(() => {
      void (async () => {
        const update = await checkNow();
        if (!update || !settings.autoDownload) return;
        setState((current) => ({
          ...current,
          phase: "downloading",
          downloaded: 0,
          contentLength: null,
        }));
        try {
          const downloaded = await downloadUpdate(applyProgress);
          setState((current) => ({
            ...current,
            phase: "downloaded",
            update: downloaded,
          }));
          onNotice?.(`更新 ${downloaded.version} 已自动下载`);
        } catch (error) {
          setState((current) => ({
            ...current,
            phase: "error",
            error: errorText(error),
          }));
        }
      })();
    }, 5000);

    return () => window.clearTimeout(timer);
  }, [
    applyProgress,
    checkNow,
    configured,
    onNotice,
    ready,
    settings.autoCheck,
    settings.autoDownload,
  ]);

  return {
    state,
    configured,
    checkNow,
    downloadAvailable,
    installDownloaded,
  };
}
