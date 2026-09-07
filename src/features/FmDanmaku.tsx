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

const POOL_SIZE = 60;
const MAX_CHARS = 36;
/** Hot comments drift slower than normal (duration multiplier). */
const HOT_DURATION_FACTOR = 1.7;
/** At most this many hot chips flying at once. */
const HOT_MAX_CONCURRENT = 1;
/** Chance each spawn pulls from the hot reserve (drip, not dump). */
const HOT_INJECT_CHANCE = 0.16;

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
  hot: boolean;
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
  /** Hot comments held back and dripped in one-by-one. */
  const hotReserveRef = useRef<SongComment[]>([]);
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
        el.style.zIndex = "";
        el.textContent = "";
        const slot = slots[i];
        if (slot) {
          slot.busy = false;
          slot.lane = -1;
          slot.hot = false;
        }
      });
      root.appendChild(el);
      slots.push({ el, busy: false, lane: -1, hot: false });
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
      s.hot = false;
      s.el.style.display = "none";
      s.el.classList.remove("is-flying", "is-hot");
      s.el.style.animationDuration = "";
      s.el.style.zIndex = "";
      s.el.textContent = "";
    }
  };

  const refillFromArchive = () => {
    if (archiveRef.current.length === 0) return;
    const all = shuffle(archiveRef.current);
    const hots: SongComment[] = [];
    const normals: SongComment[] = [];
    for (const c of all) {
      if (c.isHot) hots.push(c);
      else normals.push(c);
    }
    hotReserveRef.current = hots;
    bufferRef.current = normals;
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

      const hotBatch = (reset ? page.hot : [])
        .filter((c) => c.content?.trim())
        .filter((c) => reset || !seenIdsRef.current.has(c.id));
      const normalBatch = page.comments
        .filter((c) => c.content?.trim())
        .filter((c) => {
          if (seenIdsRef.current.has(c.id)) return false;
          // Keep API hot list exclusive — don't also treat as normal
          if (hotBatch.some((h) => h.id === c.id)) return false;
          return true;
        });

      for (const c of [...hotBatch, ...normalBatch]) {
        seenIdsRef.current.add(c.id);
      }

      if (reset) {
        const archive = [...hotBatch, ...normalBatch].slice(0, cap);
        archiveRef.current = archive;
        hotReserveRef.current = shuffle(hotBatch);
        bufferRef.current = shuffle(normalBatch).slice(0, cap);
        offsetRef.current = page.comments.length;
      } else {
        const mergedArchive = [...archiveRef.current, ...normalBatch].slice(
          -cap,
        );
        archiveRef.current = mergedArchive;
        bufferRef.current = shuffle([
          ...bufferRef.current,
          ...normalBatch,
        ]).slice(0, cap);
        offsetRef.current += page.comments.length;
      }
      hasMoreRef.current = page.hasMore;

      if (bufferRef.current.length === 0 && hotReserveRef.current.length === 0) {
        refillFromArchive();
      }
    } catch (e) {
      console.warn("[fm-danmaku] fetch comments failed", e);
      if (bufferRef.current.length === 0 && hotReserveRef.current.length === 0) {
        refillFromArchive();
      }
    } finally {
      fetchingRef.current = false;
    }
  };

  /**
   * Pick a lane. Hot chips reserve their lane — normal chips must not land there
   * so hot comments are never covered. Returns -1 when no safe lane exists.
   */
  const pickLane = (lanes: number[], forHot: boolean): number => {
    const busy = slotsRef.current.filter((s) => s.busy);
    const hotLanes = new Set(busy.filter((s) => s.hot).map((s) => s.lane));
    const occupied = new Set(busy.map((s) => s.lane));

    if (forHot) {
      const free = lanes.map((_, i) => i).filter((i) => !occupied.has(i));
      if (free.length) return free[Math.floor(Math.random() * free.length)];
      const nonHot = lanes.map((_, i) => i).filter((i) => !hotLanes.has(i));
      if (nonHot.length) return nonHot[Math.floor(Math.random() * nonHot.length)];
      return Math.floor(Math.random() * lanes.length);
    }

    const free = lanes
      .map((_, i) => i)
      .filter((i) => !occupied.has(i) && !hotLanes.has(i));
    if (free.length) return free[Math.floor(Math.random() * free.length)];
    return -1;
  };

  const isHotComment = (c: SongComment) =>
    !!(c.isHot || c.likedCount >= 50);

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
    if (
      bufferRef.current.length === 0 &&
      hotReserveRef.current.length === 0
    ) {
      refillFromArchive();
    }

    const hotFlying = slotsRef.current.filter((s) => s.busy && s.hot).length;
    let comment: SongComment | undefined;

    // Drip hot comments: at most one flying, low chance per spawn
    if (
      hotReserveRef.current.length > 0 &&
      hotFlying < HOT_MAX_CONCURRENT &&
      Math.random() < HOT_INJECT_CHANCE
    ) {
      comment = hotReserveRef.current.shift();
    } else {
      comment = bufferRef.current.shift();
    }

    // Fallback: buffer empty but reserve still has hots and none flying
    if (
      !comment &&
      hotReserveRef.current.length > 0 &&
      hotFlying < HOT_MAX_CONCURRENT
    ) {
      comment = hotReserveRef.current.shift();
    }

    if (!comment) {
      void fetchMore(trackRef.current, false);
      return;
    }

    const hot = isHotComment(comment);
    if (hot && hotFlying >= HOT_MAX_CONCURRENT) {
      if (comment.isHot) hotReserveRef.current.push(comment);
      else bufferRef.current.push(comment);
      const normal = bufferRef.current.shift();
      if (!normal) return;
      spawnComment(normal, lanes, false);
      return;
    }

    spawnComment(comment, lanes, hot);
  };

  const spawnComment = (
    comment: SongComment,
    lanes: number[],
    hot: boolean,
  ) => {
    const text = sanitize(comment.content);
    if (!text) return;

    const lane = pickLane(lanes, hot);
    if (lane < 0) {
      if (hot && comment.isHot) hotReserveRef.current.unshift(comment);
      else bufferRef.current.unshift(comment);
      return;
    }

    const slot = slotsRef.current.find((s) => !s.busy);
    if (!slot) {
      if (hot && comment.isHot) hotReserveRef.current.unshift(comment);
      else bufferRef.current.unshift(comment);
      return;
    }

    const cfg = settingsRef.current;
    const [baseMin, baseMax] = speedDurationRange(cfg.speed);
    const dMin = hot ? baseMin * HOT_DURATION_FACTOR : baseMin;
    const dMax = hot ? baseMax * HOT_DURATION_FACTOR : baseMax;
    const duration = rand(dMin, dMax);

    slot.busy = true;
    slot.lane = lane;
    slot.hot = hot;

    const el = slot.el;
    el.textContent = text;
    el.classList.toggle("is-hot", hot);
    el.style.top = `${lanes[lane] ?? 10}%`;
    el.style.zIndex = hot ? "3" : "1";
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
    hotReserveRef.current = [];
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
