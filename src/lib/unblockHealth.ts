import { invoke } from "@tauri-apps/api/core";

export type ProviderHealthStatus =
  | "unknown"
  | "healthy"
  | "degraded"
  | "cooldown"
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

export async function getUnblockHealth(): Promise<ProviderHealthSnapshot[]> {
  if (!isTauriRuntime()) return [];
  return invoke<ProviderHealthSnapshot[]>("get_unblock_health");
}

export function providerHealthLabel(health?: ProviderHealthSnapshot) {
  if (!health || health.status === "unknown") return "待检测";
  if (health.status === "login-required") return "未登录";
  if (health.status === "unavailable") return "未安装";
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
  const total = health.successes + health.misses + health.errors;
  if (total === 0) return "尚无运行数据";
  const success = `${Math.round(health.successRate * 100)}% 命中`;
  const latency =
    health.averageLatencyMs == null ? "" : ` · ${health.averageLatencyMs}ms`;
  return `${success}${latency} · ${health.errors} 次异常`;
}
