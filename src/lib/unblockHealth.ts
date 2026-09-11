import { invoke } from "@tauri-apps/api/core";

export type ProviderHealthStatus =
  | "unknown"
  | "healthy"
  | "degraded"
  | "cooldown"
  | "probing"
  | "login-required"
  | "unavailable";

export type ProviderHealthSnapshot = {
  source: string;
  status: ProviderHealthStatus | string;
  successes: number;
  misses: number;
  errors: number;
  successRate: number;
  averageLatencyMs: number | null;
  averageConfidence: number | null;
  averageQualityScore: number | null;
  autoScore: number;
  consecutiveFailures: number;
  cooldownRemainingMs: number;
  lastError: string | null;
};

function isTauriRuntime() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function compactError(error: string | null | undefined, maxLength = 72) {
  const normalized = error?.replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

function percent(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.round(Math.min(1, Math.max(0, value)) * 100);
}

function sampleCount(health: ProviderHealthSnapshot) {
  return health.successes + health.misses + health.errors;
}

export async function getUnblockHealth(): Promise<ProviderHealthSnapshot[]> {
  if (!isTauriRuntime()) return [];
  return invoke<ProviderHealthSnapshot[]>("get_unblock_health");
}

export function providerHealthLabel(health?: ProviderHealthSnapshot) {
  if (!health || health.status === "unknown") return "待检测";
  if (health.status === "login-required") return "未登录";
  if (health.status === "unavailable") return "未安装";
  if (health.status === "probing") return "探测中";
  if (health.status === "cooldown") {
    const seconds = Math.ceil(Math.max(0, health.cooldownRemainingMs) / 1000);
    return `熔断 ${seconds}s`;
  }
  if (health.status === "degraded") return "异常";
  return "健康";
}

export function providerHealthScoreLabel(health?: ProviderHealthSnapshot) {
  if (!health || sampleCount(health) === 0) return "综合分待采样";
  const score = percent(health.autoScore);
  return score == null ? "综合分待采样" : `综合 ${score}`;
}

export function providerHealthDetail(health?: ProviderHealthSnapshot) {
  if (!health) return "综合分待采样 · 尚无运行数据";
  const score = providerHealthScoreLabel(health);
  if (health.status === "login-required") {
    return `${score} · 绑定 QQ 音乐后自动加入候选`;
  }
  if (health.status === "unavailable") {
    return `${score} · 本机未检测到 yt-dlp，安装后会自动重新探测`;
  }
  if (health.status === "probing") {
    const recentError = compactError(health.lastError);
    return recentError
      ? `${score} · 正在用最近失败歌曲复检 · 最近：${recentError}`
      : `${score} · 正在用最近失败歌曲复检`;
  }
  const total = sampleCount(health);
  if (total === 0) return `${score} · 尚无运行数据`;
  const success = `${Math.round(health.successRate * 100)}% 命中`;
  const latency =
    health.averageLatencyMs == null ? "" : ` · ${health.averageLatencyMs}ms`;
  const confidence = percent(health.averageConfidence);
  const confidenceDetail = confidence == null ? "" : ` · 匹配 ${confidence}%`;
  const quality = percent(health.averageQualityScore);
  const qualityDetail = quality == null ? "" : ` · 音质 ${quality}%`;
  const recentError = compactError(health.lastError);
  const errorDetail = recentError ? ` · 最近：${recentError}` : "";
  return `${score} · ${success}${latency}${confidenceDetail}${qualityDetail} · ${health.errors} 次异常${errorDetail}`;
}
