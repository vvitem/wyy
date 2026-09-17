import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LyricFocusStage, type LyricDisplayRow } from "./LyricFocusStage";

const rows: LyricDisplayRow[] = Array.from({ length: 9 }, (_, index) => ({
  timeMs: index * 1_000,
  text: `第 ${index + 1} 句`,
  sub: index === 4 ? "Centered translation" : undefined,
}));

describe("LyricFocusStage", () => {
  it("keeps exactly one active line in a fixed center slot without a scroll container", () => {
    const html = renderToStaticMarkup(
      <LyricFocusStage rows={rows} activeIndex={4} onSeek={vi.fn()} />,
    );

    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html).toContain("nowplaying__lyric-focus");
    expect(html).toContain('data-lyric-slot="center"');
    expect(html).toContain('data-offset="0"');
    expect(html).toContain('data-lyric-time="4000"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Centered translation");
    expect(html).not.toContain("scroll-area");
    expect(html).not.toContain("overflow:auto");
  });

  it("marks the fixed stage as seeking so lyric transitions can be suppressed", () => {
    const html = renderToStaticMarkup(
      <LyricFocusStage rows={rows} activeIndex={4} seeking onSeek={vi.fn()} />,
    );

    expect(html).toContain("nowplaying__lyric-stage is-seeking");
  });

  it("renders only nearby context while preserving the active line at either edge", () => {
    const first = renderToStaticMarkup(
      <LyricFocusStage rows={rows} activeIndex={0} onSeek={vi.fn()} />,
    );
    const last = renderToStaticMarkup(
      <LyricFocusStage rows={rows} activeIndex={8} onSeek={vi.fn()} />,
    );

    expect(first).toContain("第 1 句");
    expect(first).toContain('data-lyric-slot="center"');
    expect(first).toContain("第 4 句");
    expect(first).not.toContain("第 5 句");
    expect(last).toContain("第 9 句");
    expect(last).toContain('data-lyric-slot="center"');
    expect(last).toContain("第 6 句");
    expect(last).not.toContain("第 5 句");
  });
});
