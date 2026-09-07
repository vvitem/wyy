export type DanmakuSpeed = "slow" | "normal" | "fast";
export type DanmakuDensity = "sparse" | "normal" | "dense";
export type DanmakuArea = "top" | "bottom" | "full";

export interface DanmakuSettings {
  speed: DanmakuSpeed;
  density: DanmakuDensity;
  area: DanmakuArea;
}

export const DEFAULT_DANMAKU_SETTINGS: DanmakuSettings = {
  speed: "normal",
  density: "normal",
  area: "top",
};

const SETTINGS_KEY = "yunyin.fm.danmaku.settings";
export const DANMAKU_ENABLED_KEY = "yunyin.fm.danmaku";

const SPEEDS: DanmakuSpeed[] = ["slow", "normal", "fast"];
const DENSITIES: DanmakuDensity[] = ["sparse", "normal", "dense"];
const AREAS: DanmakuArea[] = ["top", "bottom", "full"];

export const SPEED_LABELS: Record<DanmakuSpeed, string> = {
  slow: "慢",
  normal: "中",
  fast: "快",
};

export const DENSITY_LABELS: Record<DanmakuDensity, string> = {
  sparse: "疏",
  normal: "中",
  dense: "密",
};

export const AREA_LABELS: Record<DanmakuArea, string> = {
  top: "上方",
  bottom: "下方",
  full: "全屏",
};

/** Flight duration range in seconds (longer = slower). */
export function speedDurationRange(speed: DanmakuSpeed): [number, number] {
  switch (speed) {
    case "slow":
      return [18, 26];
    case "fast":
      return [7, 11];
    default:
      return [12, 18];
  }
}

/** Spawn interval range in ms. */
export function densitySpawnRange(density: DanmakuDensity): [number, number] {
  switch (density) {
    case "sparse":
      return [2400, 4000];
    case "dense":
      return [550, 1100];
    default:
      return [1200, 2200];
  }
}

/** Max concurrent chips on screen. */
export function densityMaxConcurrent(density: DanmakuDensity): number {
  switch (density) {
    case "sparse":
      return 10;
    case "dense":
      return 30;
    default:
      return 20;
  }
}

/** Comments fetched per API page — density controls load volume. */
export function densityFetchLimit(density: DanmakuDensity): number {
  switch (density) {
    case "sparse":
      return 12;
    case "dense":
      return 50;
    default:
      return 28;
  }
}

/** Refetch when buffer falls below this. */
export function densityLowWater(density: DanmakuDensity): number {
  switch (density) {
    case "sparse":
      return 4;
    case "dense":
      return 16;
    default:
      return 8;
  }
}

/** Soft cap on archived comments kept in memory. */
export function densityArchiveCap(density: DanmakuDensity): number {
  switch (density) {
    case "sparse":
      return 40;
    case "dense":
      return 200;
    default:
      return 100;
  }
}

/** Lane tops as % of stage height. */
export function areaLanes(area: DanmakuArea): number[] {
  switch (area) {
    case "bottom":
      return [58, 66, 74, 82, 90];
    case "full":
      return [4, 13, 22, 31, 40, 49, 58, 67, 76, 85];
    default:
      return [4, 10, 16, 22, 28];
  }
}

export function readDanmakuEnabled(): boolean {
  try {
    const v = localStorage.getItem(DANMAKU_ENABLED_KEY);
    if (v === null) return true;
    return v === "1";
  } catch {
    return true;
  }
}

export function writeDanmakuEnabled(on: boolean) {
  try {
    localStorage.setItem(DANMAKU_ENABLED_KEY, on ? "1" : "0");
  } catch {
    /* private mode */
  }
}

export function readDanmakuSettings(): DanmakuSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_DANMAKU_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<DanmakuSettings>;
    return {
      speed: SPEEDS.includes(parsed.speed as DanmakuSpeed)
        ? (parsed.speed as DanmakuSpeed)
        : DEFAULT_DANMAKU_SETTINGS.speed,
      density: DENSITIES.includes(parsed.density as DanmakuDensity)
        ? (parsed.density as DanmakuDensity)
        : DEFAULT_DANMAKU_SETTINGS.density,
      area: AREAS.includes(parsed.area as DanmakuArea)
        ? (parsed.area as DanmakuArea)
        : DEFAULT_DANMAKU_SETTINGS.area,
    };
  } catch {
    return { ...DEFAULT_DANMAKU_SETTINGS };
  }
}

export function writeDanmakuSettings(settings: DanmakuSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* private mode */
  }
}
