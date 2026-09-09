import { useEffect } from "react";

type MutableValue<T> = { current: T };

type UseAudioPlaybackSyncOptions = {
  audio: HTMLAudioElement | null;
  sourceUrl: string | null;
  playing: boolean;
  positionMsRef: MutableValue<number>;
  stopAudioElement: (audio: HTMLAudioElement) => void;
  onPositionMs: (value: number) => void;
};

export function useAudioPlaybackSync({
  audio,
  sourceUrl,
  playing,
  positionMsRef,
  stopAudioElement,
  onPositionMs,
}: UseAudioPlaybackSyncOptions) {
  useEffect(() => {
    if (!audio || !sourceUrl) return;
    stopAudioElement(audio);
    audio.src = sourceUrl;
    positionMsRef.current = 0;
    onPositionMs(0);
    void audio.play().catch(() => undefined);
  }, [audio, onPositionMs, positionMsRef, sourceUrl, stopAudioElement]);

  useEffect(() => {
    if (!audio) return;
    if (playing) {
      if (audio.paused && audio.getAttribute("src")) {
        void audio.play().catch(() => undefined);
      }
    } else {
      audio.pause();
    }
  }, [audio, playing]);
}
