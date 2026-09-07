import type { CSSProperties } from "react";
import { useEffect, useState } from "react";
import type { Track } from "../lib/types";
import { CoverArt } from "../components/CoverArt";
import { EmptyState } from "../components/EmptyState";
import { fmGet, fmTrash } from "../lib/api";
import "./FmView.css";

interface Props {
  loggedIn: boolean;
  onLogin: () => void;
  onPlay: (track: Track, queue: Track[]) => void;
  activeId: string | null;
  playing: boolean;
}

export function FmView({ loggedIn, onLogin, onPlay, activeId, playing }: Props) {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (signal?: { cancelled: boolean }) => {
    setLoading(true);
    setError(null);
    try {
      const list = await fmGet();
      if (signal?.cancelled) return;
      setTracks(list);
      setIndex(0);
      if (list[0]) onPlay(list[0], list);
    } catch (e) {
      if (signal?.cancelled) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (!signal?.cancelled) setLoading(false);
    }
  };

  useEffect(() => {
    if (!loggedIn) return;
    const signal = { cancelled: false };
    void load(signal);
    return () => {
      signal.cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loggedIn]);

  if (!loggedIn) {
    return (
      <EmptyState
        title="漫游还在门外"
        body="登录后开启私人漫游，下一首只为你选。"
        actionLabel="扫码登录"
        onAction={onLogin}
      />
    );
  }

  const current = tracks[index] ?? null;
  const bleed = current
    ? `color-mix(in srgb, var(--accent) 45%, transparent)`
    : undefined;

  const next = async () => {
    if (index + 1 < tracks.length) {
      const n = index + 1;
      setIndex(n);
      onPlay(tracks[n], tracks);
      return;
    }
    await load();
  };

  const trash = async () => {
    if (!current) return;
    try {
      await fmTrash(current.id);
    } catch {
      /* still skip */
    }
    await next();
  };

  if (error) {
    return (
      <EmptyState
        title="今晚电台暂时静音"
        body={error}
        actionLabel="重试"
        onAction={() => void load()}
      />
    );
  }

  return (
    <div
      className="fm artwork-bleed"
      style={bleed ? ({ ["--bleed"]: bleed } as CSSProperties) : undefined}
      aria-label="私人漫游"
    >
      <div className="fm__stage">
        <p className="fm__eyebrow">私人漫游 · Private FM</p>
        <CoverArt track={current} size={280} className={`fm__cover ${playing ? "is-playing" : ""}`} />
        <h1 className="fm__title">{loading ? "加载中…" : current?.name || "暂无曲目"}</h1>
        <p className="fm__artists">
          {current?.artists.join(" / ") || "—"}
        </p>
        <div className="fm__actions">
          <button type="button" className="fm__btn" onClick={() => void trash()} disabled={!current}>
            不感兴趣
          </button>
          <button
            type="button"
            className="fm__btn fm__btn--primary"
            onClick={() => current && onPlay(current, tracks)}
            disabled={!current}
          >
            {activeId === current?.id && playing ? "播放中" : "播放"}
          </button>
          <button type="button" className="fm__btn" onClick={() => void next()} disabled={loading}>
            下一首
          </button>
        </div>
      </div>
    </div>
  );
}
