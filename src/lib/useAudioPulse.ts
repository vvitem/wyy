import { useEffect, useRef, useState } from "react";

export interface AudioPulse {
  /** Overall mid energy 0–1 */
  energy: number;
  /** Low-band / kick-ish 0–1 */
  bass: number;
  /** Source: analyser or synthetic fallback */
  mode: "live" | "synth" | "idle";
}

const idle: AudioPulse = { energy: 0, bass: 0, mode: "idle" };

/**
 * Soft vinyl-room pulse locked to playback time.
 *
 * Intentionally does NOT call createMediaElementSource — that permanently
 * reroutes HTMLAudioElement through Web Audio. NetEase CDNs usually lack CORS,
 * so AnalyserNode reads zeros, and a suspended AudioContext mutes playback
 * the moment the now-playing view opens. Synth-only keeps native audio intact.
 */
export function useAudioPulse(
  audio: HTMLAudioElement | null,
  playing: boolean,
  enabled: boolean,
): AudioPulse {
  const [pulse, setPulse] = useState<AudioPulse>(idle);
  const smooth = useRef({ energy: 0, bass: 0 });

  useEffect(() => {
    if (!audio || !enabled) {
      smooth.current = { energy: 0, bass: 0 };
      setPulse(idle);
      return;
    }

    let raf = 0;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      raf = requestAnimationFrame(tick);

      if (!playing) {
        smooth.current.energy *= 0.92;
        smooth.current.bass *= 0.9;
        if (smooth.current.energy < 0.01 && smooth.current.bass < 0.01) {
          setPulse(idle);
        } else {
          setPulse({
            energy: smooth.current.energy,
            bass: smooth.current.bass,
            mode: "synth",
          });
        }
        return;
      }

      // Slow vinyl sway ~66 BPM — ambient room, not club strobe
      const t = audio.currentTime;
      const bpm = 66;
      const beatSec = 60 / bpm;
      const phase = (t % beatSec) / beatSec;
      // Long soft attack/decay (first ~35% of beat)
      const kick =
        phase < 0.35 ? Math.pow(1 - phase / 0.35, 1.15) * 0.55 : 0;
      const sway = 0.1 + 0.06 * Math.sin(t * 0.55) + 0.04 * Math.sin(t * 0.23);
      const targetBass = Math.min(1, kick * 0.7 + sway * 0.55);
      const targetEnergy = Math.min(1, kick * 0.35 + sway * 0.7);

      // Heavy smoothing so CSS doesn't flicker every frame
      const a = 0.08;
      smooth.current.energy += (targetEnergy - smooth.current.energy) * a;
      smooth.current.bass += (targetBass - smooth.current.bass) * a;

      setPulse({
        energy: smooth.current.energy,
        bass: smooth.current.bass,
        mode: "synth",
      });
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [audio, playing, enabled]);

  return pulse;
}
