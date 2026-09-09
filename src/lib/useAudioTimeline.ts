import { useEffect, useRef } from "react";

type MutableValue<T> = { current: T };

type UseAudioTimelineOptions = {
  audio: HTMLAudioElement | null;
  seekingRef: MutableValue<boolean>;
  positionMsRef: MutableValue<number>;
  onPositionMs: (value: number) => void;
  onDurationMs: (value: number) => void;
  onEnded: () => void;
};

export function useAudioTimeline({
  audio,
  seekingRef,
  positionMsRef,
  onPositionMs,
  onDurationMs,
  onEnded,
}: UseAudioTimelineOptions) {
  const onPositionRef = useRef(onPositionMs);
  const onDurationRef = useRef(onDurationMs);
  const onEndedRef = useRef(onEnded);
  onPositionRef.current = onPositionMs;
  onDurationRef.current = onDurationMs;
  onEndedRef.current = onEnded;

  useEffect(() => {
    if (!audio) return;
    let raf = 0;
    let lastShown = -1;

    const onTime = () => {
      if (seekingRef.current || raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const ms = Math.floor(audio.currentTime * 1000);
        // Skip tiny deltas to avoid turning every media tick into an App render.
        if (Math.abs(ms - lastShown) < 120) return;
        lastShown = ms;
        positionMsRef.current = ms;
        onPositionRef.current(ms);
      });
    };

    const onMeta = () => {
      const duration = Math.floor(audio.duration * 1000);
      if (Number.isFinite(duration) && duration > 0) {
        onDurationRef.current(duration);
      }
    };

    const handleEnded = () => onEndedRef.current();

    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("loadedmetadata", onMeta);
    audio.addEventListener("durationchange", onMeta);
    audio.addEventListener("ended", handleEnded);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("loadedmetadata", onMeta);
      audio.removeEventListener("durationchange", onMeta);
      audio.removeEventListener("ended", handleEnded);
    };
  }, [audio, positionMsRef, seekingRef]);
}
