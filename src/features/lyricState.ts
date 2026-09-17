import type { LyricPayload } from "../lib/types";

export type TrackLyricState = LyricPayload;

export function lyricForTrack(
  state: TrackLyricState | null,
  trackId: string | null | undefined,
): LyricPayload | null {
  return state && trackId && state.trackId === trackId ? state : null;
}
