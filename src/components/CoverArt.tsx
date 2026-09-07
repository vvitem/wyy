import type { Track } from "../lib/types";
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

  return (
    <img
      className={`cover ${className}`}
      src={track.coverUrl}
      alt=""
      width={size}
      height={size}
      draggable={false}
    />
  );
}
