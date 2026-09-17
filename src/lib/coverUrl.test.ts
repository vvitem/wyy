import { describe, expect, it } from "vitest";
import { ambientCoverUrl, normalizeCoverUrl, sizedCoverUrl } from "./coverUrl";

describe("coverUrl", () => {
  it("upgrades NetEase cleartext and protocol-relative URLs", () => {
    expect(normalizeCoverUrl("http://p1.music.126.net/a.jpg")).toBe(
      "https://p1.music.126.net/a.jpg",
    );
    expect(normalizeCoverUrl("//p1.music.126.net/a.jpg")).toBe(
      "https://p1.music.126.net/a.jpg",
    );
  });

  it("uses stable CDN size buckets and replaces existing params", () => {
    expect(sizedCoverUrl("http://p1.music.126.net/a.jpg", 70, 1)).toBe(
      "https://p1.music.126.net/a.jpg?param=80y80",
    );
    expect(
      sizedCoverUrl(
        "https://p1.music.126.net/a.jpg?foo=1&param=999y999",
        150,
        1,
      ),
    ).toBe("https://p1.music.126.net/a.jpg?foo=1&param=160y160");
    expect(ambientCoverUrl("https://p1.music.126.net/a.jpg")).toBe(
      "https://p1.music.126.net/a.jpg?param=48y48",
    );
  });

  it("does not append NetEase resize params to unrelated hosts", () => {
    expect(sizedCoverUrl("http://example.com/a.jpg", 160, 2)).toBe(
      "https://example.com/a.jpg",
    );
  });

  it("rejects non-web schemes before embedding cover URLs", () => {
    expect(normalizeCoverUrl("javascript:alert(1)")).toBe("");
    expect(normalizeCoverUrl("data:image/svg+xml,<svg></svg>")).toBe("");
    expect(normalizeCoverUrl("file:///tmp/cover.jpg")).toBe("");
  });
});
