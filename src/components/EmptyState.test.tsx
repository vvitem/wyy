import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { EmptyState } from "./EmptyState";

describe("EmptyState", () => {
  it("renders a labelled status panel with supporting details", () => {
    const html = renderToStaticMarkup(
      <EmptyState
        eyebrow="需要账号"
        title="登录后继续"
        body="同步你的音乐收藏。"
        details={["收藏保持同步", "播放记录跨设备可见"]}
        actionLabel="扫码登录"
        onAction={vi.fn()}
        variant="library"
      />,
    );

    expect(html).toContain("empty-state--library");
    expect(html).toContain("aria-labelledby=");
    expect(html).toContain("需要账号");
    expect(html).toContain("收藏保持同步");
    expect(html).toContain("播放记录跨设备可见");
    expect(html).toContain("扫码登录");
  });
});
