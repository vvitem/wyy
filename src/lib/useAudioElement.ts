import { useCallback, useEffect, useRef, useState } from "react";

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
    audioRef.current = el;
    setAudio(el);
    return () => {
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
