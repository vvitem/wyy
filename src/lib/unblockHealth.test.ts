import { describe, expect, it } from "vitest";
import {
  providerHealthDetail,
  providerHealthLabel,
  providerHealthScoreLabel,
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
    averageConfidence: 0.96,
    averageQualityScore: 0.9,
    autoScore: 0.87,
    consecutiveFailures: 0,
    cooldownRemainingMs: 0,
    lastError: null,
    ...partial,
  };
}

describe("gray source health presentation", () => {
  it("shows composite score, success rate, match, quality, latency and latest error", () => {
    expect(
      providerHealthDetail(
        health({ lastError: "播放器反馈：MEDIA_ERR_NETWORK" }),
      ),
    ).toBe(
      "综合 87 · 80% 命中 · 420ms · 匹配 96% · 音质 90% · 1 次异常 · 最近：播放器反馈：MEDIA_ERR_NETWORK",
    );
  });

  it("normalizes and truncates long provider errors", () => {
    const detail = providerHealthDetail(
      health({ lastError: `  ${"network timeout ".repeat(10)}  ` }),
    );
    expect(detail).not.toContain("  ");
    expect(detail.endsWith("…")).toBe(true);
    expect(detail.length).toBeLessThan(180);
  });

  it("keeps credential and cooldown states concise", () => {
    expect(providerHealthDetail(health({ status: "login-required" }))).toBe(
      "综合 87 · 绑定 QQ 音乐后自动加入候选",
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
      "综合 87 · 正在用最近失败歌曲复检 · 最近：后台探针前：播放地址返回 503",
    );
  });

  it("does not present the default bootstrap score as measured data", () => {
    const unsampled = health({
      status: "unknown",
      successes: 0,
      misses: 0,
      errors: 0,
      successRate: 0,
      averageLatencyMs: null,
      averageConfidence: null,
      averageQualityScore: null,
      autoScore: 0.745,
    });
    expect(providerHealthScoreLabel(unsampled)).toBe("综合分待采样");
    expect(providerHealthDetail(unsampled)).toBe("综合分待采样 · 尚无运行数据");
  });

  it("clamps malformed score inputs before display", () => {
    expect(providerHealthScoreLabel(health({ autoScore: 1.5 }))).toBe("综合 100");
    expect(providerHealthScoreLabel(health({ autoScore: -0.2 }))).toBe("综合 0");
  });
});
