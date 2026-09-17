import { useEffect, useState } from "react";
import type { CommentPage, SongComment, Track } from "../lib/types";
import { getSongComments } from "../lib/api";
import { EmptyState } from "./EmptyState";
import "./CommentsDrawer.css";

interface Props {
  open: boolean;
  track: Track | null;
  onClose: () => void;
}

function formatCommentTime(ms: number) {
  if (!ms) return "";
  const d = new Date(ms);
  const now = new Date();
  const pad = (n: number) => n.toString().padStart(2, "0");
  if (d.getFullYear() === now.getFullYear()) {
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function CommentItem({ comment }: { comment: SongComment }) {
  return (
    <article className={`comment ${comment.isHot ? "is-hot" : ""}`}>
      <img
        className="comment__avatar"
        src={comment.avatarUrl || undefined}
        alt=""
        width={36}
        height={36}
        referrerPolicy="no-referrer"
      />
      <div className="comment__body">
        <header className="comment__head">
          <span className="comment__name">{comment.nickname}</span>
          {comment.isHot ? <span className="comment__hot">热评</span> : null}
          <span className="comment__time">{formatCommentTime(comment.timeMs)}</span>
        </header>
        <p className="comment__content">{comment.content}</p>
        {comment.likedCount > 0 ? (
          <p className="comment__likes">{comment.likedCount} 赞</p>
        ) : null}
      </div>
    </article>
  );
}

export function CommentsDrawer({ open, track, onClose }: Props) {
  const [page, setPage] = useState<CommentPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !track) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPage(null);
    void getSongComments(track.id, 20, 0)
      .then((data) => {
        if (!cancelled) {
          setPage(data);
          setLoading(false);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "评论加载失败");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, track?.id]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;

    const sidebar = document.querySelector(".sidebar");
    const accountDock = document.querySelector(".account-dock");
    const shell = document.querySelector(".shell");
    const observer = new MutationObserver((mutations) => {
      const navigationChanged = mutations.some((mutation) => {
        if (mutation.type !== "attributes") return false;
        const target = mutation.target as HTMLElement;
        if (target === shell && mutation.attributeName === "class") return true;
        return target.matches(
          ".sidebar__link, .sidebar__playlist-row, .account-dock__settings",
        );
      });
      if (navigationChanged) onClose();
    });

    if (sidebar) {
      observer.observe(sidebar, {
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "aria-current"],
      });
    }
    if (accountDock) {
      observer.observe(accountDock, {
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "aria-pressed"],
      });
    }
    if (shell) {
      observer.observe(shell, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }

    return () => observer.disconnect();
  }, [open, onClose]);

  const loadMore = async () => {
    if (!track || !page?.hasMore || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await getSongComments(track.id, 20, page.comments.length);
      setPage({
        ...next,
        hot: page.hot,
        comments: [...page.comments, ...next.comments],
        total: next.total || page.total,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载更多失败");
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <>
      <div
        className={`comments-scrim ${open ? "is-open" : ""}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={`comments-drawer ${open ? "is-open" : ""}`}
        aria-hidden={!open}
        aria-label="歌曲评论"
      >
        <header className="comments-drawer__head">
          <div className="comments-drawer__heading">
            <h2>评论</h2>
            <p title={track?.name}>
              {track
                ? `${track.name}${page ? ` · ${page.total} 条` : ""}`
                : "选择一首正在播放的歌"}
            </p>
          </div>
          <button
            type="button"
            className="comments-drawer__close"
            onClick={onClose}
            aria-label="关闭评论"
            tabIndex={open ? 0 : -1}
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              aria-hidden="true"
              focusable="false"
            >
              <path
                d="M6.5 6.5l11 11m0-11-11 11"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </header>

        <div className="comments-drawer__list scroll-area">
          {!track ? (
            <EmptyState title="暂无曲目" body="先播放一首歌再看评论。" compact />
          ) : null}
          {loading ? <p className="comments-drawer__hint">加载评论中…</p> : null}
          {error ? (
            <EmptyState
              title="评论加载失败"
              body={error}
              actionLabel="重试"
              onAction={() => {
                if (!track) return;
                setLoading(true);
                setError(null);
                void getSongComments(track.id, 20, 0)
                  .then((data) => {
                    setPage(data);
                    setLoading(false);
                  })
                  .catch((e) => {
                    setError(e instanceof Error ? e.message : "评论加载失败");
                    setLoading(false);
                  });
              }}
              variant="error"
              compact
            />
          ) : null}

          {!loading && !error && page && page.hot.length > 0 ? (
            <section className="comments-section" aria-label="精彩评论">
              <h3>精彩评论</h3>
              {page.hot.map((c) => (
                <CommentItem key={`hot-${c.id}`} comment={c} />
              ))}
            </section>
          ) : null}

          {!loading && !error && page ? (
            <section className="comments-section" aria-label="最新评论">
              <h3>最新评论</h3>
              {page.comments.length === 0 ? (
                <p className="comments-drawer__hint">还没有评论</p>
              ) : (
                page.comments.map((c) => <CommentItem key={c.id} comment={c} />)
              )}
            </section>
          ) : null}

          {page?.hasMore ? (
            <button
              type="button"
              className="comments-drawer__more"
              disabled={loadingMore}
              onClick={() => void loadMore()}
              tabIndex={open ? 0 : -1}
            >
              {loadingMore ? "加载中…" : "加载更多"}
            </button>
          ) : null}
        </div>
      </aside>
    </>
  );
}
