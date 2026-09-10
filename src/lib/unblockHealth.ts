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

export function providerHealthDetail(health?: ProviderHealthSnapshot) {
  if (!health) return "尚无运行数据";
  if (health.status === "login-required") return "绑定 QQ 音乐后自动加入候选";
  if (health.status === "unavailable") return "本机未检测到 yt-dlp，安装后会自动重新探测";
  if (health.status === "probing") {
    const recentError = compactError(health.lastError);
    return recentError
      ? `正在用最近失败歌曲复检 · 最近：${recentError}`
      : "正在用最近失败歌曲复检";
  }
  const total = health.successes + health.misses + health.errors;
  if (total === 0) return "尚无运行数据";
  const success = `${Math.round(health.successRate * 100)}% 命中`;
  const latency =
    health.averageLatencyMs == null ? "" : ` · ${health.averageLatencyMs}ms`;
  const recentError = compactError(health.lastError);
  const errorDetail = recentError ? ` · 最近：${recentError}` : "";
  return `${success}${latency} · ${health.errors} 次异常${errorDetail}`;
}
