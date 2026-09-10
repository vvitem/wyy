import { useCallback, useEffect, useRef, useState } from "react";
import { reportUnblockPlaybackFailure } from "./api";
import { reportableMediaError } from "./mediaError";

type UseAudioElementOptions = {
  volume: number;
  muted: boolean;
  onDispose: () => void;
};

export function useAudioElement({
  volume,
  muted,
  onDispose,
}: UseAudioElementOptions) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);
  const onDisposeRef = useRef(onDispose);
  onDisposeRef.current = onDispose;

  // One HTMLAudioElement for the app lifetime. Always pause and detach the
  // source on cleanup so Strict Mode remounts / HMR cannot leak playback.
  useEffect(() => {
    if (typeof Audio === "undefined") return;
    const el = new Audio();
    el.preload = "metadata";
    let reportedUrl: string | null = null;

    const onLoadStart = () => {
      reportedUrl = null;
    };
    const onMediaError = () => {
      const label = reportableMediaError(el.error?.code ?? 0);
      if (!label) return;
      const sourceUrl = el.getAttribute("src") || el.currentSrc;
      if (!sourceUrl || reportedUrl === sourceUrl) return;
      reportedUrl = sourceUrl;
      const detail = el.error?.message?.trim();
      const message = detail ? `${label}: ${detail}` : label;
      void reportUnblockPlaybackFailure(sourceUrl, message).catch(() => undefined);
    };

    el.addEventListener("loadstart", onLoadStart);
    el.addEventListener("error", onMediaError);
    audioRef.current = el;
    setAudio(el);
    return () => {
      el.removeEventListener("loadstart", onLoadStart);
      el.removeEventListener("error", onMediaError);
      onDisposeRef.current();
      el.pause();
      el.removeAttribute("src");
      el.load();
      if (audioRef.current === el) audioRef.current = null;
      setAudio(null);
    };
  }, []);

  useEffect(() => {
    if (!audio) return;
    audio.volume = muted ? 0 : volume;
  }, [audio, muted, volume]);

  const stopAudioElement = useCallback((el: HTMLAudioElement) => {
    el.pause();
    try {
      el.currentTime = 0;
    } catch {
      // Some media implementations reject seeks before metadata is ready.
    }
  }, []);

  return { audio, audioRef, stopAudioElement };
}
