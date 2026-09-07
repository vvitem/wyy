/** NetEase CDN supports `?param={w}y{h}` to serve resized covers. */

const PARAM_RE = /([?&])param=\d+y\d+/i;

/**
 * Return a cover URL scaled for display. Ambient blurs only need tiny sources.
 * Falls back to the original URL when the host is not a NetEase image CDN.
 */
export function sizedCoverUrl(
  url: string | null | undefined,
  cssPx: number,
  dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1,
): string {
  if (!url) return "";
  const edge = Math.min(800, Math.max(32, Math.ceil(cssPx * Math.min(dpr, 2))));
  // Snap to common buckets so cache hits better across UI sizes
  const bucket =
    edge <= 48 ? 48 : edge <= 80 ? 80 : edge <= 160 ? 160 : edge <= 320 ? 320 : edge <= 480 ? 480 : 640;

  if (!/music\.126\.net|nosdn\.127\.net|jdcdn\.com/i.test(url)) {
    return url;
  }

  const param = `param=${bucket}y${bucket}`;
  if (PARAM_RE.test(url)) {
    return url.replace(PARAM_RE, `$1${param}`);
  }
  return url.includes("?") ? `${url}&${param}` : `${url}?${param}`;
}

/** Tiny source for full-bleed blurred ambience — blur hides all detail. */
export function ambientCoverUrl(url: string | null | undefined): string {
  return sizedCoverUrl(url, 48, 1);
}
