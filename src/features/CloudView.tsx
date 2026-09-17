import { useEffect, useState } from "react";
import type { Track } from "../lib/types";
import { EmptyState } from "../components/EmptyState";
import { TrackRow } from "../components/TrackRow";
import { getCloudSongs } from "../lib/api";
import "./CloudView.css";

interface Props {
  loggedIn: boolean;
  onLogin: () => void;
  activeId: string | null;
  onPlay: (track: Track, queue: Track[]) => void;
  likedIds?: Set<string>;
  canLike?: boolean;
  onToggleLike?: (track: Track) => void;
}

export function CloudView({
  loggedIn,
  onLogin,
  activeId,
  onPlay,
  likedIds,
  canLike,
  onToggleLike,
}: Props) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);

  const load = async (nextOffset: number, append: boolean) => {
    setLoading(true);
    setError(null);
    try {
      const page = await getCloudSongs(50, nextOffset);
      setTracks((prev) => (append ? [...prev, ...page.tracks] : page.tracks));
      setHasMore(page.hasMore);
      setOffset(nextOffset + page.tracks.length);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!loggedIn) return;
    void load(0, false);
  }, [loggedIn]);

  if (!loggedIn) {
    return (
      <EmptyState
        eyebrow="MUSIC CLOUD"
        title="云盘未解锁"
        body="登录后查看已上传到网易云的音乐文件。"
        actionLabel="扫码登录"
        onAction={onLogin}
        details={["读取已上传歌曲", "直接加入播放队列", "保留原始音乐信息"]}
        variant="cloud"
      />
    );
  }

  return (
    <div className="cloud">
      <header className="cloud__hero">
        <p className="cloud__eyebrow">Cloud</p>
        <h1>云盘</h1>
        <p className="cloud__lead">你上传的音乐文件，可直接加入播放队列。</p>
      </header>

      {error ? (
        <EmptyState
          eyebrow="CLOUD OFFLINE"
          title="加载失败"
          body={error}
          actionLabel="重试"
          onAction={() => void load(0, false)}
          variant="error"
        />
      ) : null}

      {!error && !loading && tracks.length === 0 ? (
        <EmptyState
          eyebrow="MUSIC CLOUD"
          title="云盘里还没有声音"
          body="在手机或网页上传歌曲后，这里会列出可播文件。"
          variant="cloud"
        />
      ) : null}

      {tracks.length > 0 ? (
        <div className="track-list" role="list">
          {tracks.map((track, i) => (
            <TrackRow
              key={`${track.id}-${i}`}
              track={track}
              index={i}
              active={track.id === activeId}
              liked={likedIds?.has(track.id)}
              canLike={canLike}
              onPlay={(t) => onPlay(t, tracks)}
              onToggleLike={onToggleLike}
            />
          ))}
        </div>
      ) : null}

      {hasMore ? (
        <button
          type="button"
          className="cloud__more"
          disabled={loading}
          onClick={() => void load(offset, true)}
        >
          {loading ? "加载中…" : "加载更多"}
        </button>
      ) : null}
    </div>
  );
}
