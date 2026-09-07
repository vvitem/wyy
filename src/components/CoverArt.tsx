import type { Track } from "../lib/types";
import { sizedCoverUrl } from "../lib/coverUrl";
import "./CoverArt.css";

interface Props {
  track: Track | null;
  size?: number;
  className?: string;
}

export function CoverArt({ track, size = 56, className = "" }: Props) {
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

  return (
    <img
      className={`cover ${className}`}
      src={src || undefined}
      alt=""
      width={size}
      height={size}
      draggable={false}
      loading="lazy"
      decoding="async"
    />
  );
}
