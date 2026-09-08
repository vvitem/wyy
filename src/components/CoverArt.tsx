import type { Track } from "../lib/types";
import { sizedCoverUrl } from "../lib/coverUrl";
import "./CoverArt.css";

interface Props {
  track: Track | null;
  size?: number;
  className?: string;
  /** Above-the-fold covers should be eager; lists stay lazy. */
  loading?: "lazy" | "eager";
}

export function CoverArt({
  track,
  size = 56,
  className = "",
  loading = "lazy",
}: Props) {
  if (!track) {
    return (
      <div
        className={`cover cover--empty ${className}`}
        style={{ width: size, height: size }}
        aria-hidden
      />
    );
  }

  const src = sizedCoverUrl(track.coverUrl, size);
  if (!src) {
    return (
      <div
        className={`cover cover--empty ${className}`}
        style={{ width: size, height: size }}
        aria-hidden
      />
    );
  }

  return (
    <img
      className={`cover ${className}`}
      src={src}
      alt=""
      width={size}
      height={size}
      draggable={false}
      loading={loading}
      decoding="async"
      // NetEase CDN may reject loads whose Referer is tauri:// / asset origin.
      referrerPolicy="no-referrer"
    />
  );
}
