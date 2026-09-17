// @ts-expect-error Vitest runs in Node; the browser app intentionally omits Node typings.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const styles = readFileSync(
  new URL("./NowPlayingView.css", import.meta.url),
  "utf8",
);

describe("NowPlayingView compact layout", () => {
  it("keeps the listening console deliberately compact at every window size", () => {
    expect(styles).toContain("--np-content-max: 1180px");
    expect(styles).toContain("--np-vinyl-size: min(252px, 36vh)");
    expect(styles).toContain("--np-lyric-max: 580px");
    expect(styles).not.toContain("width: min(520px");
    expect(styles).not.toContain("width: 64px");
    expect(styles).not.toContain("height: 64px");
  });

  it("lets the low-height layout override fullscreen sizing", () => {
    const compactStart = styles.indexOf("@media (max-height: 720px)");
    const compactEnd = styles.indexOf("@media (max-width: 900px)");
    const compactStyles = styles.slice(compactStart, compactEnd);

    expect(compactStyles).toContain("html.is-window-fullscreen .nowplaying");
    expect(compactStyles).toContain(
      "html.is-window-fullscreen .nowplaying__body",
    );
    expect(compactStyles).toContain(
      "html.is-window-fullscreen .nowplaying__title",
    );
    expect(compactStyles).toContain(
      "html.is-window-fullscreen .nowplaying__dock",
    );
  });

  it("removes ambient and lyric transitions when reduced motion is requested", () => {
    const reducedStyles = styles.slice(
      styles.indexOf("@media (prefers-reduced-motion: reduce)"),
    );

    expect(reducedStyles).toMatch(
      /\.nowplaying__bg,[\s\S]*?transition: none !important;/,
    );
    expect(reducedStyles).toMatch(
      /\.nowplaying__line,[\s\S]*?\.nowplaying__line-sub \{\s*transition: none !important;/,
    );
  });
});
