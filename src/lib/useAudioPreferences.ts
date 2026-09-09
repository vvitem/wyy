import { useEffect, useRef, useState } from "react";

const DEFAULT_VOLUME = 0.3;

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

  return {
    volume,
    setVolume,
    muted,
    setMuted,
    volumeBeforeMute,
  };
}
