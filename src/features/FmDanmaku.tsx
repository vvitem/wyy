import { useEffect, useRef } from "react";
import { getSongComments } from "../lib/api";
import type { SongComment } from "../lib/types";
import {
  areaLanes,
  densityArchiveCap,
  densityFetchLimit,
  densityLowWater,
  densityMaxConcurrent,
  densitySpawnRange,
  speedDurationRange,
  type DanmakuSettings,
} from "../lib/fmDanmakuPrefs";
import "./FmDanmaku.css";

const POOL_SIZE = 30;
const MAX_CHARS = 36;

interface Props {
  trackId: string | null;
  enabled: boolean;
  playing?: boolean;
  settings: DanmakuSettings;
}

interface Slot {
  el: HTMLDivElement;
  busy: boolean;
  lane: number;
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function sanitize(content: string): string | null {
  const t = content.replace(/\s+/g, " ").trim();
  if (!t || t.length < 2) return null;
  if (t.length <= MAX_CHARS) return t;
  return `${t.slice(0, MAX_CHARS - 1)}…`;
}

function rand(min: number, max: number) {
  return min + Math.random() * (max - min);
}

/**
 * Pooled danmaku overlay — fixed DOM nodes, recycled on animationend.
 */
export function FmDanmaku({
  trackId,
  enabled,
  playing = true,
  settings,
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const slotsRef = useRef<Slot[]>([]);
  const bufferRef = useRef<SongComment[]>([]);
  const archiveRef = useRef<SongComment[]>([]);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const offsetRef = useRef(0);
  const hasMoreRef = useRef(true);
  const fetchingRef = useRef(false);
  const trackRef = useRef(trackId);
  const enabledRef = useRef(enabled);
  const playingRef = useRef(playing);
  const settingsRef = useRef(settings);
  const reducedMotionRef = useRef(false);
  const spawnTimerRef = useRef(0);
  const genRef = useRef(0);

  trackRef.current = trackId;
  enabledRef.current = enabled;
  playingRef.current = playing;
  settingsRef.current = settings;

  const ensurePool = () => {
    const root = rootRef.current;
    if (!root || slotsRef.current.length > 0) return;

    const slots: Slot[] = [];
    for (let i = 0; i < POOL_SIZE; i++) {
      const el = document.createElement("div");
      el.className = "fm-danmaku__chip";
      el.setAttribute("aria-hidden", "true");
      el.style.display = "none";
      el.addEventListener("animationend", (ev) => {
        if (ev.target !== el) return;
        el.style.display = "none";
        el.classList.remove("is-flying", "is-hot");
        el.textContent = "";
        const slot = slots[i];
        if (slot) {
          slot.busy = false;
          slot.lane = -1;
        }
      });
      root.appendChild(el);
      slots.push({ el, busy: false, lane: -1 });
    }
    slotsRef.current = slots;
  };

  useEffect(() => {
    ensurePool();
    return () => {
      for (const s of slotsRef.current) s.el.remove();
      slotsRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => {
      reducedMotionRef.current = mq.matches;
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  const clearFlight = () => {
    for (const s of slotsRef.current) {
      s.busy = false;
      s.lane = -1;
      s.el.style.display = "none";
      s.el.classList.remove("is-flying", "is-hot");
      s.el.style.animationDuration = "";
      s.el.textContent = "";
    }
  };

  const refillFromArchive = () => {
    if (archiveRef.current.length === 0) return;
    bufferRef.current = shuffle(archiveRef.current);
  };

  const fetchMore = async (tid: string, reset: boolean) => {
    if (fetchingRef.current) return;

    if (!reset && !hasMoreRef.current) {
      refillFromArchive();
      return;
    }

    fetchingRef.current = true;
    const density = settingsRef.current.density;
    const limit = densityFetchLimit(density);
    const cap = densityArchiveCap(density);
    try {
      const offset = reset ? 0 : offsetRef.current;
      const page = await getSongComments(tid, limit, offset);
      if (trackRef.current !== tid) return;

      const batch = [...(reset ? page.hot : []), ...page.comments].filter(
        (c) => {
          if (!c.content?.trim()) return false;
          if (reset) return true;
          return !seenIdsRef.current.has(c.id);
        },
      );
      for (const c of batch) seenIdsRef.current.add(c.id);

      if (reset) {
        archiveRef.current = batch.slice(0, cap);
        bufferRef.current = shuffle(archiveRef.current);
        offsetRef.current = page.comments.length;
      } else {
        const merged = [...archiveRef.current, ...batch];
        archiveRef.current = merged.slice(-cap);
        bufferRef.current = shuffle([...bufferRef.current, ...batch]).slice(
          0,
          cap,
        );
        offsetRef.current += page.comments.length;
      }
      hasMoreRef.current = page.hasMore;

      if (bufferRef.current.length === 0) refillFromArchive();
    } catch (e) {
      console.warn("[fm-danmaku] fetch comments failed", e);
      if (bufferRef.current.length === 0) refillFromArchive();
    } finally {
      fetchingRef.current = false;
    }
  };

  const pickLane = (lanes: number[]): number => {
    const busyLanes = new Set(
      slotsRef.current.filter((s) => s.busy).map((s) => s.lane),
    );
    const free = lanes.map((_, i) => i).filter((i) => !busyLanes.has(i));
    if (free.length) return free[Math.floor(Math.random() * free.length)];
    return Math.floor(Math.random() * lanes.length);
  };

  const spawnOne = () => {
    if (!enabledRef.current || reducedMotionRef.current) return;
    if (!trackRef.current) return;
    ensurePool();

    const cfg = settingsRef.current;
    const lanes = areaLanes(cfg.area);
    const maxBusy = densityMaxConcurrent(cfg.density);
    const busyCount = slotsRef.current.filter((s) => s.busy).length;
    if (busyCount >= maxBusy) return;

    if (bufferRef.current.length < densityLowWater(cfg.density)) {
      void fetchMore(trackRef.current, false);
    }
    if (bufferRef.current.length === 0) refillFromArchive();

    const comment = bufferRef.current.shift();
    if (!comment) {
      void fetchMore(trackRef.current, false);
      return;
    }

    const text = sanitize(comment.content);
    if (!text) {
      spawnOne();
      return;
    }

    const slot = slotsRef.current.find((s) => !s.busy);
    if (!slot) {
      bufferRef.current.unshift(comment);
      return;
    }

    const [dMin, dMax] = speedDurationRange(cfg.speed);
    const lane = pickLane(lanes);
    const duration = rand(dMin, dMax);
    slot.busy = true;
    slot.lane = lane;

    const el = slot.el;
    el.textContent = text;
    el.classList.toggle("is-hot", !!(comment.isHot || comment.likedCount >= 50));
    el.style.top = `${lanes[lane] ?? 10}%`;
    el.style.animationDuration = `${duration}s`;
    el.style.display = "block";
    el.classList.remove("is-flying");
    void el.offsetWidth;
    el.classList.add("is-flying");
  };

  const scheduleSpawn = (gen: number) => {
    window.clearTimeout(spawnTimerRef.current);
    if (!enabledRef.current || reducedMotionRef.current) return;

    const [sMin, sMax] = densitySpawnRange(settingsRef.current.density);
    const slow = !playingRef.current;
    const delay = rand(
      slow ? sMin * 1.5 : sMin,
      slow ? sMax * 1.7 : sMax,
    );
    spawnTimerRef.current = window.setTimeout(() => {
      if (gen !== genRef.current) return;
      spawnOne();
      scheduleSpawn(gen);
    }, delay);
  };

  useEffect(() => {
    const gen = ++genRef.current;
    window.clearTimeout(spawnTimerRef.current);
    clearFlight();
    bufferRef.current = [];
    archiveRef.current = [];
    seenIdsRef.current.clear();
    offsetRef.current = 0;
    hasMoreRef.current = true;

    if (!trackId || !enabled) {
      return () => window.clearTimeout(spawnTimerRef.current);
    }
    if (reducedMotionRef.current) {
      return () => window.clearTimeout(spawnTimerRef.current);
    }

    ensurePool();

    void fetchMore(trackId, true).then(() => {
      if (gen !== genRef.current) return;
      const burst = Math.min(
        densityMaxConcurrent(settingsRef.current.density),
        Math.max(1, Math.min(4, bufferRef.current.length)),
      );
      for (let i = 0; i < burst; i++) {
        window.setTimeout(() => {
          if (gen !== genRef.current) return;
          spawnOne();
        }, 80 + i * 420);
      }
      scheduleSpawn(gen);
    });

    return () => window.clearTimeout(spawnTimerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackId, enabled]);

  // Live-apply spawn timing; density change also top-ups / trims the comment pool
  useEffect(() => {
    if (!enabled || !trackId || reducedMotionRef.current) return;
    const density = settings.density;
    const cap = densityArchiveCap(density);
    if (archiveRef.current.length > cap) {
      archiveRef.current = archiveRef.current.slice(0, cap);
    }
    if (bufferRef.current.length > cap) {
      bufferRef.current = bufferRef.current.slice(0, cap);
    }
    // Sparse→dense: pull a fresh page sized for the new density
    if (bufferRef.current.length < densityLowWater(density)) {
      void fetchMore(trackId, archiveRef.current.length === 0);
    }
    scheduleSpawn(genRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, enabled, trackId, settings.speed, settings.density, settings.area]);

  return (
    <div
      ref={rootRef}
      className={`fm-danmaku${enabled ? "" : " is-off"}`}
      aria-hidden="true"
      data-area={settings.area}
      data-speed={settings.speed}
      data-density={settings.density}
    />
  );
}
