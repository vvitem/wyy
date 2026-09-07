import { useCallback, useEffect, useMemo, useRef } from "react";

/**
 * Drives --pulse / --bass / --energy on attached roots via rAF.
 * Also emits beat callbacks for 卡点 animations (no React state).
 */
export type PulseEngine = {
  /** Attach a root element; returns disposer for unmount. */
  attach: (el: HTMLElement | null) => () => void;
  /** Subscribe to downbeat kicks; returns unsubscribe. */
  onBeat: (cb: () => void) => () => void;
};

const BPM = 72;

export function usePulseEngine(playing: boolean): PulseEngine {
  const targetsRef = useRef(new Set<HTMLElement>());
  const beatListenersRef = useRef(new Set<() => void>());
  const playingRef = useRef(playing);
  playingRef.current = playing;

  useEffect(() => {
    let raf = 0;
    let cancelled = false;
    const origin = performance.now();
    const smooth = { energy: 0, bass: 0 };
    let lastBeat = -1;

    let lastE = "";
    let lastB = "";
    const write = (energy: number, bass: number) => {
      if (targetsRef.current.size === 0) return;
      const e = energy.toFixed(3);
      const b = bass.toFixed(3);
      if (e === lastE && b === lastB) return;
      lastE = e;
      lastB = b;
      for (const el of targetsRef.current) {
        el.style.setProperty("--pulse", e);
        el.style.setProperty("--bass", b);
        el.style.setProperty("--energy", e);
      }
    };

    const fireBeat = () => {
      for (const cb of beatListenersRef.current) cb();
    };

    const tick = (now: number) => {
      if (cancelled) return;
      raf = requestAnimationFrame(tick);

      // Idle when nothing is listening (e.g. neither FM nor NP mounted)
      if (targetsRef.current.size === 0 && beatListenersRef.current.size === 0) {
        smooth.energy = 0;
        smooth.bass = 0;
        lastE = "";
        lastB = "";
        return;
      }

      if (!playingRef.current) {
        lastBeat = -1;
        if (smooth.energy < 0.008 && smooth.bass < 0.008) {
          if (smooth.energy !== 0 || smooth.bass !== 0) {
            smooth.energy = 0;
            smooth.bass = 0;
            write(0, 0);
          }
          return;
        }
        smooth.energy *= 0.88;
        smooth.bass *= 0.86;
        write(smooth.energy, smooth.bass);
        return;
      }

      const t = (now - origin) / 1000;
      const beatSec = 60 / BPM;
      const beat = Math.floor(t / beatSec);
      if (beat !== lastBeat) {
        lastBeat = beat;
        fireBeat();
      }
      const phase = (t % beatSec) / beatSec;
      const kick =
        phase < 0.4 ? Math.pow(1 - phase / 0.4, 1.05) * 0.85 : 0;
      const sway =
        0.22 + 0.14 * Math.sin(t * 1.15) + 0.1 * Math.sin(t * 0.47);
      const targetBass = Math.min(1, kick * 0.85 + sway * 0.55);
      const targetEnergy = Math.min(1, kick * 0.55 + sway * 0.75);
      const a = 0.18;
      smooth.energy += (targetEnergy - smooth.energy) * a;
      smooth.bass += (targetBass - smooth.bass) * a;
      write(smooth.energy, smooth.bass);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, []);

  const attach = useCallback((el: HTMLElement | null) => {
    if (!el) return () => undefined;
    targetsRef.current.add(el);
    el.style.setProperty("--pulse", "0");
    el.style.setProperty("--bass", "0");
    el.style.setProperty("--energy", "0");
    return () => {
      targetsRef.current.delete(el);
    };
  }, []);

  const onBeat = useCallback((cb: () => void) => {
    beatListenersRef.current.add(cb);
    return () => {
      beatListenersRef.current.delete(cb);
    };
  }, []);

  return useMemo(() => ({ attach, onBeat }), [attach, onBeat]);
}
