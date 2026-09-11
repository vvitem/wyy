import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  IconPause,
  IconPlay,
  IconPrev,
  IconSkip,
  IconVolume,
  IconVolumeMute,
} from "../components/Icon";
import { sizedCoverUrl } from "../lib/coverUrl";
import {
  emitMiniPlayerAction,
  emitMiniPlayerSeek,
  listenMiniPlayerState,
  type MiniPlayerState,
} from "../lib/miniPlayer";
import { loadAppSettings, saveMiniPlayerPosition } from "../lib/settingsStore";
import "./MiniPlayerView.css";

const EMPTY_STATE: MiniPlayerState = {
  track: null,
  playing: false,
  positionMs: 0,
  durationMs: 0,
  volume: 0.3,
  muted: false,
  via: null,
};

function formatTime(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = String(total % 60).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

export function MiniPlayerView() {
  const [state, setState] = useState<MiniPlayerState>(EMPTY_STATE);
  const max = Math.max(1, state.durationMs || state.track?.durationMs || 1);
  const progress = Math.min(max, Math.max(0, state.positionMs));
  const progressStyle = {
    "--mini-progress": `${(progress / max) * 100}%`,
  } as CSSProperties;
  const subtitle = useMemo(() => {
    if (!state.track) return "等待播放";
    const artists = state.track.artists.join(" / ");
    return artists || state.track.album || "WYYYY";
  }, [state.track]);

  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    void listenMiniPlayerState((next) => {
      if (!disposed) setState(next);
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    });
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    let timer: number | undefined;
    const current = getCurrentWindow();

    void loadAppSettings().then((settings) => {
      if (disposed || !settings.miniPlayer.rememberPosition) return;
      void current.onMoved((event) => {
        if (timer) window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          void saveMiniPlayerPosition({
            x: event.payload.x,
            y: event.payload.y,
          });
        }, 220);
      }).then((unlisten) => {
        if (disposed) unlisten();
        else stop = unlisten;
      });
    });

    return () => {
      disposed = true;
      if (timer) window.clearTimeout(timer);
      stop?.();
    };
  }, []);

  return (
    <main className="mini-player">
      <div className="mini-player__drag" data-tauri-drag-region aria-hidden />
      <div className="mini-player__cover-wrap" data-tauri-drag-region>
        {state.track?.coverUrl ? (
          <img
            className="mini-player__cover"
            src={sizedCoverUrl(state.track.coverUrl, 160)}
            alt=""
            width={84}
            height={84}
            draggable={false}
          />
        ) : (
          <div className="mini-player__cover mini-player__cover--empty" aria-hidden />
        )}
      </div>

      <section className="mini-player__body">
        <div className="mini-player__meta" data-tauri-drag-region>
          <div className="mini-player__text">
            <strong title={state.track?.name ?? "WYYYY"}>
              {state.track?.name ?? "WYYYY"}
            </strong>
            <span title={subtitle}>{subtitle}</span>
          </div>
          <button
            type="button"
            className="mini-player__close"
            aria-label="关闭迷你播放器"
            onClick={() => void getCurrentWindow().close()}
          >
            ×
          </button>
        </div>

        <div className="mini-player__controls">
          <button
            type="button"
            aria-label="上一首"
            onClick={() => void emitMiniPlayerAction("previous")}
          >
            <IconPrev size={17} />
          </button>
          <button
            type="button"
            className="mini-player__play"
            aria-label={state.playing ? "暂停" : "播放"}
            onClick={() => void emitMiniPlayerAction("toggle")}
          >
            {state.playing ? <IconPause size={18} /> : <IconPlay size={18} />}
          </button>
          <button
            type="button"
            aria-label="下一首"
            onClick={() => void emitMiniPlayerAction("next")}
          >
            <IconSkip size={17} />
          </button>
          <button
            type="button"
            className="mini-player__mute"
            aria-label={state.muted ? "取消静音" : "静音"}
            onClick={() => void emitMiniPlayerAction("mute")}
          >
            {state.muted ? (
              <IconVolumeMute size={16} />
            ) : (
              <IconVolume size={16} />
            )}
          </button>
          <span className="mini-player__time">
            {formatTime(progress)} / {formatTime(max)}
          </span>
        </div>

        <input
          className="mini-player__progress"
          type="range"
          min={0}
          max={max}
          step={250}
          value={progress}
          style={progressStyle}
          aria-label="播放进度"
          onChange={(event) => void emitMiniPlayerSeek(Number(event.target.value))}
        />
      </section>
    </main>
  );
}
