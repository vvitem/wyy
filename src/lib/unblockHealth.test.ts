import { describe, expect, it } from "vitest";
import {
  providerHealthDetail,
  providerHealthLabel,
  type ProviderHealthSnapshot,
} from "./unblockHealth";

function health(
  partial: Partial<ProviderHealthSnapshot> = {},
): ProviderHealthSnapshot {
  return {
    source: "kugou",
    status: "healthy",
    successes: 8,
    misses: 1,
    errors: 1,
    successRate: 0.8,
    averageLatencyMs: 420,
    consecutiveFailures: 0,
    cooldownRemainingMs: 0,
    lastError: null,
    ...partial,
  };
}

describe("gray source health presentation", () => {
  it("shows success rate, latency, error count and latest error", () => {
    expect(
      providerHealthDetail(
        health({ lastError: "播放器反馈：MEDIA_ERR_NETWORK" }),
      ),
    ).toBe("80% 命中 · 420ms · 1 次异常 · 最近：播放器反馈：MEDIA_ERR_NETWORK");
  });

  it("normalizes and truncates long provider errors", () => {
    const detail = providerHealthDetail(
      health({ lastError: `  ${"network timeout ".repeat(10)}  ` }),
    );
    expect(detail).not.toContain("  ");
    expect(detail.endsWith("…")).toBe(true);
    expect(detail.length).toBeLessThan(130);
  });

  it("keeps credential and cooldown states concise", () => {
    expect(providerHealthDetail(health({ status: "login-required" }))).toBe(
      "绑定 QQ 音乐后自动加入候选",
    );
    expect(
      providerHealthLabel(
        health({ status: "cooldown", cooldownRemainingMs: 1_001 }),
      ),
    ).toBe("熔断 2s");
  });

  it("shows an active background provider probe instead of healthy", () => {
    const probing = health({
      status: "probing",
      lastError: "后台探针前：播放地址返回 503",
    });
    expect(providerHealthLabel(probing)).toBe("探测中");
    expect(providerHealthDetail(probing)).toBe(
      "正在用最近失败歌曲复检 · 最近：后台探针前：播放地址返回 503",
    );
  });
});
