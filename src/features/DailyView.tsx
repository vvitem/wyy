import type { Track } from "../lib/types";
import { TrackRow } from "../components/TrackRow";
import { EmptyState } from "../components/EmptyState";
import "./DailyView.css";

interface Props {
  tracks: Track[];
  loading: boolean;
  loggedIn: boolean;
  activeId: string | null;
  likedIds: Set<string>;
  onPlay: (track: Track, queue: Track[]) => void;
  onToggleLike: (track: Track) => void;
  onLogin: () => void;
}

export function DailyView({
  tracks,
  loading,
  loggedIn,
  activeId,
  likedIds,
  onPlay,
  onToggleLike,
  onLogin,
}: Props) {
  return (
    <div className="daily">
      <header className="daily__hero">
        <p className="daily__eyebrow">Daily · 今日</p>
        <h1 className="daily__title">每日推荐</h1>
        <p className="daily__lead">
          {loggedIn
            ? "根据你的口味精选三十首，每天 6:00 更新。"
            : "登录后同步你的每日推荐。"}
        </p>
      </header>

      {tracks.length > 0 ? (
        <div className="track-list" role="list">
          {tracks.map((track, i) => (
            <TrackRow
              key={track.id}
              track={track}
              index={i}
              active={track.id === activeId}
              liked={likedIds.has(track.id)}
              canLike={loggedIn}
              onPlay={(t) => onPlay(t, tracks)}
              onToggleLike={onToggleLike}
            />
          ))}
        </div>
      ) : (
        !loading && (
          <EmptyState
            eyebrow={loggedIn ? "DAILY MIX" : "PERSONAL MIX"}
            title={loggedIn ? "今日暂无推荐" : "登录后看每日推荐"}
            body={
              loggedIn
                ? "稍后再试，或去发现页搜索找歌。"
                : "扫码登录网易云账号后，这里会显示你的每日推荐。"
            }
            actionLabel={loggedIn ? undefined : "扫码登录"}
            onAction={loggedIn ? undefined : onLogin}
            details={
              loggedIn
                ? ["每天 6:00 更新", "稍后回来会自动刷新"]
                : ["每天 6:00 更新", "根据收藏和播放习惯生成"]
            }
            variant="daily"
          />
        )
      )}
      {loading && tracks.length === 0 ? (
        <p className="daily__loading">加载中…</p>
      ) : null}
    </div>
  );
}
