import { useEffect, useMemo, useState } from "react";
import type { Track } from "../lib/types";
import {
  getLikedIds,
  getSongsDetail,
  searchSongs,
} from "../lib/api";
import { loadRecentSongs } from "../lib/recentStore";
import { sizedCoverUrl } from "../lib/coverUrl";
import { SearchField } from "./SearchField";
import { EmptyState } from "./EmptyState";
import "./AddTracksModal.css";

type TabId = "liked" | "recent" | "search";

interface Props {
  open: boolean;
  busy?: boolean;
  userId: string | null;
  excludeIds?: Set<string>;
  onClose: () => void;
  onConfirm: (tracks: Track[]) => void;
}

export function AddTracksModal({
  open,
  busy,
  userId,
  excludeIds,
  onClose,
  onConfirm,
}: Props) {
  const [tab, setTab] = useState<TabId>("liked");
  const [liked, setLiked] = useState<Track[]>([]);
  const [likedLoading, setLikedLoading] = useState(false);
  const [recent, setRecent] = useState<Track[]>([]);
  const [query, setQuery] = useState("");
  const [searchHits, setSearchHits] = useState<Track[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<Map<string, Track>>(() => new Map());

  useEffect(() => {
    if (!open) return;
    setTab("liked");
    setQuery("");
    setSearchHits([]);
    setSelected(new Map());
    setRecent(loadRecentSongs());
  }, [open]);

  useEffect(() => {
    if (!open || !userId) return;
    let cancelled = false;
    (async () => {
      setLikedLoading(true);
      try {
        const ids = await getLikedIds(userId);
        // Cap picker load for responsiveness
        const slice = ids.slice(0, 200);
        const tracks = await getSongsDetail(slice);
        if (!cancelled) setLiked(tracks);
      } catch {
        if (!cancelled) setLiked([]);
      } finally {
        if (!cancelled) setLikedLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, userId]);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (tab !== "search" || !q) {
      setSearchHits([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(async () => {
      setSearching(true);
      const hits = await searchSongs(q, 40);
      if (!cancelled) {
        setSearchHits(hits);
        setSearching(false);
      }
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [open, query, tab]);

  const list = useMemo(() => {
    if (tab === "liked") return liked;
    if (tab === "recent") return recent;
    return searchHits;
  }, [tab, liked, recent, searchHits]);

  const toggle = (track: Track) => {
    if (excludeIds?.has(track.id)) return;
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(track.id)) next.delete(track.id);
      else next.set(track.id, track);
      return next;
    });
  };

  if (!open) return null;

  const selectedCount = selected.size;
  const confirm = () => {
    if (!selectedCount || busy) return;
    onConfirm([...selected.values()]);
  };

  const emptyTitle =
    tab === "liked"
      ? likedLoading
        ? "加载中…"
        : "还没有喜欢的歌"
      : tab === "recent"
        ? "暂无最近播放"
        : searching
          ? "搜索中…"
          : query.trim()
            ? `没有找到「${query.trim()}」`
            : "输入关键词搜索";

  const emptyBody =
    tab === "liked"
      ? "在播放时点红心，歌曲会出现在这里。"
      : tab === "recent"
        ? "播放过的歌曲会记录在这里。"
        : "按歌名或歌手搜索后多选添加。";

  return (
    <div className="add-tr-scrim" role="presentation" onClick={onClose}>
      <div
        className="add-tr-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-tr-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="add-tr-modal__head">
          <div>
            <p className="add-tr-modal__eyebrow">Add Tracks</p>
            <h2 id="add-tr-title">添加歌曲</h2>
          </div>
          <button type="button" className="add-tr-modal__close" onClick={onClose}>
            关闭
          </button>
        </header>

        <div className="add-tr-modal__tabs" role="tablist" aria-label="选歌来源">
          {(
            [
              ["liked", "我喜欢"],
              ["recent", "最近播放"],
              ["search", "搜索"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={tab === id ? "is-active" : ""}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "search" ? (
          <div className="add-tr-modal__search">
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder="搜索歌曲、歌手"
            />
          </div>
        ) : null}

        <div className="add-tr-modal__list scroll-area" role="list">
          {list.length === 0 ? (
            <EmptyState title={emptyTitle} body={emptyBody} compact />
          ) : (
            list.map((track) => {
              const inPlaylist = !!excludeIds?.has(track.id);
              const checked = selected.has(track.id);
              return (
                <label
                  key={track.id}
                  className={`add-tr-row${checked ? " is-selected" : ""}${
                    inPlaylist ? " is-disabled" : ""
                  }`}
                  role="listitem"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={inPlaylist || busy}
                    onChange={() => toggle(track)}
                  />
                  {track.coverUrl ? (
                    <img
                      className="add-tr-row__cover"
                      src={sizedCoverUrl(track.coverUrl, 40)}
                      alt=""
                      width={40}
                      height={40}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span className="add-tr-row__cover add-tr-row__cover--empty" />
                  )}
                  <span className="add-tr-row__meta">
                    <span className="add-tr-row__title">{track.name}</span>
                    <span className="add-tr-row__artists">
                      {track.artists.join(" / ")}
                      {inPlaylist ? " · 已在歌单" : ""}
                    </span>
                  </span>
                </label>
              );
            })
          )}
        </div>

        <div className="add-tr-modal__actions">
          <span className="add-tr-modal__count">
            {selectedCount > 0 ? `已选 ${selectedCount} 首` : "未选择"}
          </span>
          <button
            type="button"
            className="add-tr-modal__btn add-tr-modal__btn--ghost"
            onClick={onClose}
            disabled={busy}
          >
            取消
          </button>
          <button
            type="button"
            className="add-tr-modal__btn add-tr-modal__btn--primary"
            onClick={confirm}
            disabled={!selectedCount || busy}
          >
            {busy ? "添加中…" : "添加到歌单"}
          </button>
        </div>
      </div>
    </div>
  );
}
