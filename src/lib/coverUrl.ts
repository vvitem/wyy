/** NetEase CDN supports `?param={w}y{h}` to serve resized covers. */

const PARAM_RE = /([?&])param=\d+y\d+/i;
const CDN_HOST_RE = /music\.126\.net|nosdn\.127\.net|jdcdn\.com/i;

/**
 * NetEase APIs often return `http://` image hosts. Tauri/macOS WKWebView
 * blocks cleartext by default (ATS), so production DMG builds show broken
 * covers while `https://` avatars still load. Always upgrade to https.
 */
export function normalizeCoverUrl(url: string | null | undefined): string {
  if (!url) return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  const candidate = trimmed.startsWith("//")
    ? `https:${trimmed}`
    : trimmed.startsWith("http://")
      ? `https://${trimmed.slice(7)}`
      : trimmed;

  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "https:" ? parsed.href : "";
  } catch {
    return "";
  }
}

/**
 * Return a cover URL scaled for display. Ambient blurs only need tiny sources.
 * Falls back to the original URL when the host is not a NetEase image CDN.
 */
export function sizedCoverUrl(
  url: string | null | undefined,
  cssPx: number,
  dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
): string {
  const normalized = normalizeCoverUrl(url);
  if (!normalized) return "";

  const edge = Math.min(800, Math.max(32, Math.ceil(cssPx * Math.min(dpr, 2))));
  // Snap to common buckets so cache hits better across UI sizes
  const bucket =
    edge <= 48 ? 48 : edge <= 80 ? 80 : edge <= 160 ? 160 : edge <= 320 ? 320 : edge <= 480 ? 480 : 640;

  if (!CDN_HOST_RE.test(normalized)) {
    return normalized;
  }

  const param = `param=${bucket}y${bucket}`;
  if (PARAM_RE.test(normalized)) {
    return normalized.replace(PARAM_RE, `$1${param}`);
  }
  return normalized.includes("?") ? `${normalized}&${param}` : `${normalized}?${param}`;
}

/** Tiny source for full-bleed blurred ambience — blur hides all detail. */
export function ambientCoverUrl(url: string | null | undefined): string {
  return sizedCoverUrl(url, 48, 1);
}
