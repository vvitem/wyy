export type TrackPrivilege = "playable" | "trial" | "gray";
export type PlayVia = "official" | "unblock";
export type RepeatMode = "off" | "all" | "one";

export interface Track {
  id: string;
  name: string;
  artists: string[];
  album: string;
  coverUrl: string;
  durationMs: number;
  privilege: TrackPrivilege;
  sourceHint?: string | null;
}

export interface PlaylistCard {
  id: string;
  name: string;
  coverUrl: string;
  trackCount: number;
  creatorId?: string;
  specialType?: number;
}

export interface HomeFeed {
  daily: Track[];
  playlists: PlaylistCard[];
  radar: Track[];
  source?: string;
}

export interface PlaylistDetail {
  playlist: PlaylistCard;
  tracks: Track[];
  subscribed?: boolean;
  creatorId?: string;
}

export interface CloudPage {
  tracks: Track[];
  hasMore: boolean;
  offset: number;
}

export interface PlayUrl {
  url: string;
  quality: string;
  via: PlayVia;
  message?: string | null;
}

export interface PlayerSnapshot {
  current: Track | null;
  playing: boolean;
  positionMs: number;
  shuffle: boolean;
  repeat: RepeatMode;
  queueLen: number;
  via: PlayVia | null;
}

export interface LyricLine {
  timeMs: number;
  text: string;
}

export interface LyricPayload {
  trackId: string;
  lines: LyricLine[];
  translated: LyricLine[];
  raw: string;
}

export interface SongComment {
  id: string;
  content: string;
  timeMs: number;
  likedCount: number;
  userId: string;
  nickname: string;
  avatarUrl: string;
  isHot: boolean;
}

export interface CommentPage {
  trackId: string;
  total: number;
  hasMore: boolean;
  hot: SongComment[];
  comments: SongComment[];
}

export interface AccountProfile {
  userId: string;
  nickname: string;
  avatarUrl: string;
  backgroundUrl: string;
  signature: string;
  follows: number;
  followeds: number;
  eventCount: number;
  membershipTier: "none" | "vip" | "svip";
  vipLevel: number;
  vipExpireAt: number | null;
}

export interface AuthStatus {
  loggedIn: boolean;
  profile: AccountProfile | null;
}

export interface QrStart {
  unikey: string;
  qrUrl: string;
  qrSvg: string;
}

export interface QrCheckResult {
  code: number;
  message: string;
  loggedIn: boolean;
  cookieNames: string[];
}
