import { useEffect, useRef, useState } from "react";

const DEFAULT_VOLUME = 0.3;
export const DESKTOP_VOLUME_STEP_EVENT = "wyyyy://volume-step";
export const DESKTOP_VOLUME_STEP = 0.05;

function readVolume(): number {
  try {
    const raw = localStorage.getItem("wyyyy.volume");
    // Fresh install: getItem is null → Number(null) === 0, must not become mute.
    if (raw === null || raw === "") return DEFAULT_VOLUME;
    const value = Number(raw);
    return Number.isFinite(value)
      ? Math.min(1, Math.max(0, value))
      : DEFAULT_VOLUME;
  } catch {
    return DEFAULT_VOLUME;
  }
}

function readMuted(): boolean {
  try {
    const raw = localStorage.getItem("wyyyy.muted");
    return raw === "1";
  } catch {
    return false;
  }
}

export function requestDesktopVolumeStep(delta: number) {
  if (typeof window === "undefined" || !Number.isFinite(delta) || delta === 0) {
    return;
  }
  window.dispatchEvent(
    new CustomEvent<number>(DESKTOP_VOLUME_STEP_EVENT, { detail: delta }),
  );
}

export function useAudioPreferences() {
  const [volume, setVolume] = useState(readVolume);
  const [muted, setMuted] = useState(readMuted);
  const volumeBeforeMute = useRef(DEFAULT_VOLUME);

  useEffect(() => {
    try {
      localStorage.setItem("wyyyy.volume", String(volume));
      localStorage.setItem("wyyyy.muted", muted ? "1" : "0");
    } catch {
      // Preference persistence must never interrupt playback.
    }
  }, [volume, muted]);

  useEffect(() => {
    const onVolumeStep = (event: Event) => {
      const delta = (event as CustomEvent<number>).detail;
      if (!Number.isFinite(delta) || delta === 0) return;

      setVolume((current) => {
        const next = Math.min(1, Math.max(0, current + delta));
        if (next > 0) {
          volumeBeforeMute.current = next;
          setMuted(false);
        } else {
          setMuted(true);
        }
        return next;
      });
    };

    window.addEventListener(DESKTOP_VOLUME_STEP_EVENT, onVolumeStep);
    return () => window.removeEventListener(DESKTOP_VOLUME_STEP_EVENT, onVolumeStep);
  }, []);

  return {
    volume,
    setVolume,
    muted,
    setMuted,
    volumeBeforeMute,
  };
}