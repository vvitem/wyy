import { useEffect, useState } from "react";
import type { AppSettings } from "../lib/settings";
import {
  bindQqMusicCookie,
  clearQqMusicCookie,
  getQqCredentialStatus,
  type QqCredentialStatus,
} from "../lib/unblockCredentials";
import {
  getUnblockHealth,
  providerHealthDetail,
  providerHealthLabel,
  type ProviderHealthSnapshot,
} from "../lib/unblockHealth";
import type { AppUpdaterState } from "../lib/useAppUpdater";
import "./SettingsView.css";

const UNBLOCK_SOURCES = [
  { id: "bodian", label: "波点 / Bodian", note: "快速主力 · 高置信度匹配" },
  { id: "kugou", label: "酷狗", note: "快速主力 · 无需登录" },
  { id: "qq", label: "QQ 音乐", note: "登录增强 · 绑定后自动参与" },
  { id: "ytdlp", label: "yt-dlp / YouTube", note: "慢速兜底 · 需本机安装，默认关闭" },
  { id: "bilivideo", label: "Bilibili Video", note: "慢速兜底 · 严格过滤翻唱/现场/Remix" },
  { id: "pyncmd", label: "pyncmd", note: "兼容 · 第三方聚合，默认开启" },
  { id: "custom", label: "自定义", note: "备用 · 你配置的 Resolver" },
  { id: "kuwo", label: "酷我", note: "兼容 · 上游不稳定，默认关闭" },
] as const;

interface Props {
  settings: AppSettings;
  onChange: (settings: AppSettings) => void;
  onOpenMiniPlayer?: () => void;
  updaterState?: AppUpdaterState;
  updaterConfigured?: boolean;
  onCheckUpdate?: () => void;
  onDownloadUpdate?: () => void;
  onInstallUpdate?: () => void;
}

function Toggle({
  checked,
  onChange,
  disabled = false,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      className={`settings-toggle ${checked ? "is-checked" : ""} ${disabled ? "is-disabled" : ""}`}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="settings-toggle__track" aria-hidden>
        <span className="settings-toggle__thumb" />
      </span>
    </button>
  );
}

function ShortcutInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="settings-shortcut">
      <span>{label}</span>
      <input
        className="settings-input"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        spellCheck={false}
        autoCapitalize="off"
      />
    </label>
  );
}

function updateStatus(state?: AppUpdaterState) {
  if (!state) return "等待检查";
  switch (state.phase) {
    case "not-configured":
      return "请先配置更新源和签名公钥";
    case "checking":
      return "正在检查更新…";
    case "up-to-date":
      return "当前已经是最新版本";
    case "available":
      return state.update ? `发现 ${state.update.version}` : "发现新版本";
    case "downloading":
      return "正在下载并校验签名…";
    case "downloaded":
      return state.update ? `${state.update.version} 已下载` : "更新已下载";
    case "installing":
      return "正在安装，即将重启…";
    case "error":
      return state.error || "更新失败";
    default:
      return "等待检查";
  }
}

const EMPTY_QQ_STATUS: QqCredentialStatus = {
  configured: false,
  persisted: false,
  accountHint: null,
};

export function SettingsView({
  settings,
  onChange,
  onOpenMiniPlayer,
  updaterState,
  updaterConfigured = false,
  onCheckUpdate,
  onDownloadUpdate,
  onInstallUpdate,
}: Props) {
  const [providerHealth, setProviderHealth] = useState<ProviderHealthSnapshot[]>([]);
  const [qqStatus, setQqStatus] = useState<QqCredentialStatus>(EMPTY_QQ_STATUS);
  const [qqCookie, setQqCookie] = useState("");
  const [qqBusy, setQqBusy] = useState(false);
  const [qqError, setQqError] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    void getQqCredentialStatus()
      .then((status) => {
        if (!disposed) setQqStatus(status);
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
    };
  }, []);

  useEffect(() => {
    if (!settings.unblock.enabled) {
      setProviderHealth([]);
      return;
    }
    let disposed = false;
    const refresh = async () => {
      try {
        const health = await getUnblockHealth();
        if (!disposed) setProviderHealth(health);
      } catch {
        if (!disposed) setProviderHealth([]);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [settings.unblock.enabled, qqStatus.configured]);

  const healthBySource = new Map(
    providerHealth.map((health) => [health.source, health] as const),
  );

  const updateGeneral = (partial: Partial<AppSettings["general"]>) =>
    onChange({
      ...settings,
      general: { ...settings.general, ...partial },
    });

  const updateShortcuts = (partial: Partial<AppSettings["shortcuts"]>) =>
    onChange({
      ...settings,
      shortcuts: { ...settings.shortcuts, ...partial },
    });

  const updateMiniPlayer = (partial: Partial<AppSettings["miniPlayer"]>) =>
    onChange({
      ...settings,
      miniPlayer: { ...settings.miniPlayer, ...partial },
    });

  const updateUpdates = (partial: Partial<AppSettings["updates"]>) =>
    onChange({
      ...settings,
      updates: { ...settings.updates, ...partial },
    });

  const updateUnblock = (partial: Partial<AppSettings["unblock"]>) =>
    onChange({
      ...settings,
      unblock: { ...settings.unblock, ...partial },
    });

  const setAutoSourceEnabled = (
    source: AppSettings["unblock"]["fixedSource"],
    enabled: boolean,
  ) => {
    const selected = new Set(settings.unblock.sourcePriority);
    if (enabled) selected.add(source);
    else if (selected.size > 1) selected.delete(source);
    const order = UNBLOCK_SOURCES.map((item) => item.id);
    updateUnblock({ sourcePriority: order.filter((item) => selected.has(item)) });
  };

  const handleBindQq = async () => {
    if (!qqCookie.trim() || qqBusy) return;
    setQqBusy(true);
    setQqError(null);
    try {
      const status = await bindQqMusicCookie(qqCookie);
      setQqStatus(status);
      setQqCookie("");
    } catch (error) {
      setQqError(error instanceof Error ? error.message : String(error));
    } finally {
      setQqBusy(false);
    }
  };

  const handleClearQq = async () => {
    if (qqBusy) return;
    setQqBusy(true);
    setQqError(null);
    try {
      setQqStatus(await clearQqMusicCookie());
    } catch (error) {
      setQqError(error instanceof Error ? error.message : String(error));
    } finally {
      setQqBusy(false);
    }
  };

  const progress = updaterState?.contentLength
    ? Math.min(
        100,
        Math.round(
          ((updaterState.downloaded || 0) / updaterState.contentLength) * 100,
        ),
      )
    : null;

  return (
    <section className="settings-view" aria-labelledby="settings-title">
      <header className="settings-view__hero">
        <p className="settings-view__eyebrow">Desktop Preferences</p>
        <h1 id="settings-title">设置</h1>
        <p>桌面行为统一从这里管理。修改后的设置会自动保存并即时应用。</p>
      </header>

      <div className="settings-view__grid">
        <section className="settings-card">
          <div className="settings-card__head">
            <div>
              <h2>通用</h2>
              <p>控制托盘、启动方式与主窗口关闭行为。</p>
            </div>
            <span className="settings-badge is-ready">已接入</span>
          </div>

          <div className="settings-row">
            <div>
              <strong>系统托盘</strong>
              <p>显示 WYYYY 托盘图标和播放菜单。</p>
            </div>
            <Toggle
              label="系统托盘"
              checked={settings.general.trayEnabled}
              onChange={(trayEnabled) =>
                updateGeneral({
                  trayEnabled,
                  closeBehavior: trayEnabled
                    ? settings.general.closeBehavior
                    : "quit",
                })
              }
            />
          </div>

          <div className="settings-row">
            <div>
              <strong>关闭主窗口时</strong>
              <p>保留后台播放，或直接退出应用。</p>
            </div>
            <select
              className="settings-select"
              value={settings.general.closeBehavior}
              disabled={!settings.general.trayEnabled}
              onChange={(event) =>
                updateGeneral({
                  closeBehavior:
                    event.target.value === "tray" ? "tray" : "quit",
                })
              }
              aria-label="关闭主窗口行为"
            >
              <option value="tray">最小化到托盘</option>
              <option value="quit">退出 WYYYY</option>
            </select>
          </div>

          <div className="settings-row">
            <div>
              <strong>启动后隐藏到托盘</strong>
              <p>适合将 WYYYY 作为后台播放器常驻。</p>
            </div>
            <Toggle
              label="启动后隐藏到托盘"
              checked={settings.general.startMinimized}
              disabled={!settings.general.trayEnabled}
              onChange={(startMinimized) => updateGeneral({ startMinimized })}
            />
          </div>
        </section>

        <section className="settings-card">
          <div className="settings-card__head">
            <div>
              <h2>系统媒体快捷键</h2>
              <p>全局热键 + 系统媒体面板/耳机按键统一控制当前播放器。</p>
            </div>
            <span className="settings-badge is-ready">已接入</span>
          </div>
          <div className="settings-row">
            <div>
              <strong>全局快捷键</strong>
              <p>若组合键被其他应用占用，会在应用内提示冲突。</p>
            </div>
            <Toggle
              label="全局快捷键"
              checked={settings.shortcuts.enabled}
              onChange={(enabled) => updateShortcuts({ enabled })}
            />
          </div>
          <div
            className={`settings-shortcuts ${settings.shortcuts.enabled ? "" : "is-disabled"}`}
          >
            <ShortcutInput
              label="播放 / 暂停"
              value={settings.shortcuts.playPause}
              onChange={(playPause) => updateShortcuts({ playPause })}
            />
            <ShortcutInput
              label="上一首"
              value={settings.shortcuts.previous}
              onChange={(previous) => updateShortcuts({ previous })}
            />
            <ShortcutInput
              label="下一首"
              value={settings.shortcuts.next}
              onChange={(next) => updateShortcuts({ next })}
            />
            <ShortcutInput
              label="静音"
              value={settings.shortcuts.mute}
              onChange={(mute) => updateShortcuts({ mute })}
            />
            <ShortcutInput
              label="音量 +"
              value={settings.shortcuts.volumeUp}
              onChange={(volumeUp) => updateShortcuts({ volumeUp })}
            />
            <ShortcutInput
              label="音量 -"
              value={settings.shortcuts.volumeDown}
              onChange={(volumeDown) => updateShortcuts({ volumeDown })}
            />
          </div>
        </section>

        <section className="settings-card">
          <div className="settings-card__head">
            <div>
              <h2>迷你播放器</h2>
              <p>独立轻量窗口，复用主窗口唯一音频实例。</p>
            </div>
            <span className="settings-badge is-ready">已接入</span>
          </div>
          <div className="settings-row">
            <div>
              <strong>始终置顶</strong>
              <p>迷你窗口保持在其他窗口上方。</p>
            </div>
            <Toggle
              label="迷你播放器始终置顶"
              checked={settings.miniPlayer.alwaysOnTop}
              onChange={(alwaysOnTop) => updateMiniPlayer({ alwaysOnTop })}
            />
          </div>
          <div className="settings-row">
            <div>
              <strong>从任务栏隐藏</strong>
              <p>只保留迷你窗口和系统托盘入口。</p>
            </div>
            <Toggle
              label="迷你播放器从任务栏隐藏"
              checked={settings.miniPlayer.skipTaskbar}
              onChange={(skipTaskbar) => updateMiniPlayer({ skipTaskbar })}
            />
          </div>
          <div className="settings-row">
            <div>
              <strong>记住窗口位置</strong>
              <p>下次打开时恢复到上次拖动的位置。</p>
            </div>
            <Toggle
              label="记住迷你播放器位置"
              checked={settings.miniPlayer.rememberPosition}
              onChange={(rememberPosition) => updateMiniPlayer({ rememberPosition })}
            />
          </div>
          <div className="settings-actions">
            <button
              type="button"
              className="settings-action"
              onClick={onOpenMiniPlayer}
            >
              打开迷你播放器
            </button>
          </div>
        </section>

        <section className="settings-card">
          <div className="settings-card__head">
            <div>
              <h2>自动更新</h2>
              <p>签名校验后下载，安装动作仍由你确认。</p>
            </div>
            <span
              className={`settings-badge ${updaterConfigured ? "is-ready" : ""}`}
            >
              {updaterConfigured ? "已配置" : "需配置源"}
            </span>
          </div>
          <div className="settings-row">
            <div>
              <strong>启动时检查更新</strong>
              <p>启动 5 秒后后台检查，不阻塞首页。</p>
            </div>
            <Toggle
              label="启动时检查更新"
              checked={settings.updates.autoCheck}
              onChange={(autoCheck) => updateUpdates({ autoCheck })}
            />
          </div>
          <div className="settings-row">
            <div>
              <strong>自动下载</strong>
              <p>发现新版本后自动下载并验证签名，不会自动安装。</p>
            </div>
            <Toggle
              label="自动下载更新"
              checked={settings.updates.autoDownload}
              onChange={(autoDownload) => updateUpdates({ autoDownload })}
            />
          </div>
          <div className="settings-row">
            <div>
              <strong>更新渠道</strong>
              <p>更新源可使用 {'{channel}'} 占位符。</p>
            </div>
            <select
              className="settings-select"
              value={settings.updates.channel}
              onChange={(event) =>
                updateUpdates({
                  channel: event.target.value === "beta" ? "beta" : "stable",
                })
              }
              aria-label="更新渠道"
            >
              <option value="stable">Stable</option>
              <option value="beta">Beta</option>
            </select>
          </div>
          <div className="settings-fields">
            <label>
              <span>更新源</span>
              <input
                className="settings-input settings-input--wide"
                value={settings.updates.endpoint}
                placeholder="https://updates.example.com/{channel}/latest.json"
                onChange={(event) =>
                  updateUpdates({ endpoint: event.target.value })
                }
                spellCheck={false}
              />
            </label>
            <label>
              <span>签名公钥</span>
              <textarea
                className="settings-input settings-textarea"
                value={settings.updates.pubkey}
                placeholder="Tauri updater public key"
                onChange={(event) =>
                  updateUpdates({ pubkey: event.target.value })
                }
                spellCheck={false}
              />
            </label>
          </div>
          <div className="settings-status">
            <span>{updateStatus(updaterState)}</span>
            {progress !== null && updaterState?.phase === "downloading" ? (
              <strong>{progress}%</strong>
            ) : null}
          </div>
          {progress !== null && updaterState?.phase === "downloading" ? (
            <div
              className="settings-progress"
              aria-label={`更新下载 ${progress}%`}
            >
              <span style={{ width: `${progress}%` }} />
            </div>
          ) : null}
          <div className="settings-actions settings-actions--multi">
            <button
              type="button"
              className="settings-action settings-action--secondary"
              disabled={
                updaterState?.phase === "checking" ||
                updaterState?.phase === "downloading"
              }
              onClick={onCheckUpdate}
            >
              检查更新
            </button>
            {updaterState?.phase === "available" ? (
              <button
                type="button"
                className="settings-action"
                onClick={onDownloadUpdate}
              >
                下载更新
              </button>
            ) : null}
            {updaterState?.phase === "downloaded" ? (
              <button
                type="button"
                className="settings-action"
                onClick={onInstallUpdate}
              >
                安装并重启
              </button>
            ) : null}
          </div>
        </section>

        <section className="settings-card settings-card--wide">
          <div className="settings-card__head">
            <div>
              <h2>灰歌处理</h2>
              <p>官方音源优先；快速源失败后进入备用源，并在播放前预验证候选音频。</p>
            </div>
            <span className="settings-badge is-ready">v2</span>
          </div>
          <div className="settings-row">
            <div>
              <strong>启用灰歌回退</strong>
              <p>默认链路：波点 → 酷狗 → QQ（已绑定时）→ BiliVideo → pyncmd → Custom。</p>
            </div>
            <Toggle
              label="启用灰歌回退"
              checked={settings.unblock.enabled}
              onChange={(enabled) => updateUnblock({ enabled })}
            />
          </div>
          <div className="settings-row">
            <div>
              <strong>音源策略</strong>
              <p>智能自动会绕过熔断源；指定模式只使用你选中的一个源。</p>
            </div>
            <select
              className="settings-select"
              value={settings.unblock.mode}
              onChange={(event) =>
                updateUnblock({
                  mode: event.target.value === "fixed" ? "fixed" : "auto",
                })
              }
              aria-label="灰歌音源策略"
            >
              <option value="auto">智能自动</option>
              <option value="fixed">指定音源</option>
            </select>
          </div>

          {settings.unblock.mode === "auto" ? (
            <div className="settings-source-block">
              <div className="settings-source-block__head">
                <strong>音源池</strong>
                <span>{settings.unblock.sourcePriority.join(" → ")}</span>
              </div>
              <div className="settings-source-grid">
                {UNBLOCK_SOURCES.map((source) => {
                  const health = healthBySource.get(source.id);
                  return (
                    <div
                      className="settings-source-option"
                      key={source.id}
                      title={health?.lastError || undefined}
                    >
                      <div>
                        <strong>
                          {source.label} · {providerHealthLabel(health)}
                        </strong>
                        <small>
                          {source.note} · {providerHealthDetail(health)}
                        </small>
                      </div>
                      <Toggle
                        label={`自动回退 ${source.label}`}
                        checked={settings.unblock.sourcePriority.includes(
                          source.id,
                        )}
                        onChange={(enabled) =>
                          setAutoSourceEnabled(source.id, enabled)
                        }
                      />
                    </div>
                  );
                })}
              </div>
              <p className="settings-source-warning">
                yt-dlp 只有在本机已安装后才建议开启；pyncmd 默认参与回退并继续受健康评分/熔断保护；酷我仍可能返回 APP 提示音，默认关闭。
              </p>
            </div>
          ) : (
            <div className="settings-row">
              <div>
                <strong>指定音源</strong>
                <p>该源失败后不会切换其他源，按下方“回退失败时”策略处理。</p>
              </div>
              <select
                className="settings-select"
                value={settings.unblock.fixedSource}
                onChange={(event) =>
                  updateUnblock({
                    fixedSource: event.target
                      .value as AppSettings["unblock"]["fixedSource"],
                  })
                }
                aria-label="指定灰歌音源"
              >
                {UNBLOCK_SOURCES.map((source) => (
                  <option key={source.id} value={source.id}>
                    {source.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="settings-fields">
            <label>
              <span>QQ 音乐登录增强</span>
              {qqStatus.configured ? (
                <div className="settings-status">
                  <span>
                    已绑定{qqStatus.accountHint ? ` · ${qqStatus.accountHint}` : ""}
                    {qqStatus.persisted ? " · 系统凭据安全存储" : " · 当前会话"}
                  </span>
                  <button
                    type="button"
                    className="settings-action settings-action--secondary"
                    disabled={qqBusy}
                    onClick={() => void handleClearQq()}
                  >
                    解绑
                  </button>
                </div>
              ) : (
                <div className="settings-actions settings-actions--multi">
                  <input
                    className="settings-input settings-input--wide"
                    type="password"
                    value={qqCookie}
                    placeholder="粘贴 QQ 音乐 Cookie（至少包含 uin / qqmusic_key 等登录字段）"
                    onChange={(event) => setQqCookie(event.target.value)}
                    spellCheck={false}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="settings-action"
                    disabled={qqBusy || !qqCookie.trim()}
                    onClick={() => void handleBindQq()}
                  >
                    {qqBusy ? "绑定中…" : "绑定 QQ 音乐"}
                  </button>
                </div>
              )}
              <small>
                Cookie 不写入普通 AppSettings；Windows/macOS 使用系统凭据库，其他平台仅保留当前进程或可通过 WYYYY_QQ_COOKIE 提供。
              </small>
              {qqError ? <small>{qqError}</small> : null}
            </label>
          </div>

          <div className="settings-row">
            <div>
              <strong>高置信度匹配</strong>
              <p>默认要求 ≥90%，并硬性拒绝与目标时长相差超过 8 秒的已知候选。</p>
            </div>
            <Toggle
              label="高置信度灰歌匹配"
              checked={settings.unblock.highConfidenceOnly}
              onChange={(highConfidenceOnly) =>
                updateUnblock({ highConfidenceOnly })
              }
            />
          </div>
          <div className="settings-row">
            <div>
              <strong>音频预验证</strong>
              <p>播放前检查 HTTP、Content-Type、媒体体积和候选时长，拦截短提示音与伪音频。</p>
            </div>
            <Toggle
              label="灰歌音频预验证"
              checked={settings.unblock.validateAudio}
              onChange={(validateAudio) => updateUnblock({ validateAudio })}
            />
          </div>
          <div className="settings-row">
            <div>
              <strong>自动绕过异常源</strong>
              <p>同一音源连续异常 3 次后熔断 10 分钟，避免每首歌都等待坏源超时。</p>
            </div>
            <Toggle
              label="自动绕过异常灰歌源"
              checked={settings.unblock.autoBypassUnhealthy}
              onChange={(autoBypassUnhealthy) =>
                updateUnblock({ autoBypassUnhealthy })
              }
            />
          </div>
          <div className="settings-row">
            <div>
              <strong>回退失败时</strong>
              <p>自动跳过适合连续播放；停止则保留当前歌曲等待人工处理。</p>
            </div>
            <select
              className="settings-select"
              value={settings.unblock.failureBehavior}
              onChange={(event) =>
                updateUnblock({
                  failureBehavior:
                    event.target.value === "stop" ? "stop" : "skip",
                })
              }
              aria-label="灰歌失败行为"
            >
              <option value="skip">自动跳过</option>
              <option value="stop">停止播放</option>
            </select>
          </div>
          <div className="settings-fields">
            <label>
              <span>自定义 Resolver</span>
              <input
                className="settings-input settings-input--wide"
                value={settings.unblock.customResolverEndpoint}
                placeholder="https://resolver.example.com/resolve"
                onChange={(event) =>
                  updateUnblock({
                    customResolverEndpoint: event.target.value,
                  })
                }
                spellCheck={false}
              />
              <small>
                POST 接收 id/name/artists/album/durationMs，返回候选 URL 与匹配元数据；允许 localhost HTTP。
              </small>
            </label>
          </div>
        </section>
      </div>
    </section>
  );
}
