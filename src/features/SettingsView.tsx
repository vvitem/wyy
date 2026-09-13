import { useEffect, useState, type ReactNode } from "react";
import { BrandSelect } from "../components/BrandSelect";
import type { AppSettings, UnblockSource } from "../lib/settings";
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
  { id: "bilivideo", label: "Bilibili Video", note: "视频兜底 · 严格过滤翻唱/现场/Remix" },
  { id: "pyncmd", label: "pyncmd", note: "兼容兜底 · 第三方聚合" },
  { id: "ytdlp", label: "yt-dlp / YouTube", note: "慢速兜底 · 需本机安装" },
  { id: "custom", label: "自定义", note: "备用 · 你配置的 Resolver" },
  { id: "kuwo", label: "酷我", note: "兼容 · 上游不稳定" },
] as const;

const CLOSE_BEHAVIOR_OPTIONS = [
  { value: "tray", label: "最小化到托盘", description: "继续在后台播放" },
  { value: "quit", label: "退出 WYYYY", description: "同时停止播放" },
] as const;

const UPDATE_CHANNEL_OPTIONS = [
  { value: "stable", label: "Stable", description: "稳定版本" },
  { value: "beta", label: "Beta", description: "提前体验新功能" },
] as const;

const UNBLOCK_MODE_OPTIONS = [
  { value: "auto", label: "智能自动", description: "优先快源，自动绕过异常源" },
  { value: "fixed", label: "指定音源", description: "只使用一个音源" },
] as const;

const UNBLOCK_SOURCE_OPTIONS = UNBLOCK_SOURCES.map((source) => ({
  value: source.id,
  label: source.label,
  description: source.note,
}));

const FAILURE_BEHAVIOR_OPTIONS = [
  { value: "skip", label: "自动跳过", description: "当前歌曲失败后继续队列" },
  { value: "stop", label: "停止播放", description: "保留当前歌曲等待处理" },
] as const;

const RECOMMENDED_FAST_SOURCES: UnblockSource[] = [
  "bodian",
  "kugou",
  "qq",
  "bilivideo",
  "pyncmd",
];

type SettingsPane = "playback" | "general" | "desktop" | "updates";
let settingsPaneSession: SettingsPane = "playback";
let unblockAdvancedSession = false;
let updateAdvancedSession = false;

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

function SettingRow({
  title,
  description,
  children,
  disabled = false,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <div className={`settings-row ${disabled ? "is-disabled" : ""}`}>
      <div className="settings-row__copy">
        <strong>{title}</strong>
        {description ? <p>{description}</p> : null}
      </div>
      <div className="settings-row__control">{children}</div>
    </div>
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
  const [pane, setPane] = useState<SettingsPane>(() => settingsPaneSession);
  const [unblockAdvanced, setUnblockAdvanced] = useState(
    () => unblockAdvancedSession,
  );
  const [updateAdvanced, setUpdateAdvanced] = useState(
    () => updateAdvancedSession,
  );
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
    if (pane !== "playback" || !settings.unblock.enabled) {
      if (!settings.unblock.enabled) setProviderHealth([]);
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
    const timer = window.setInterval(() => void refresh(), 8_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [pane, settings.unblock.enabled, qqStatus.configured]);

  const healthBySource = new Map(
    providerHealth.map((health) => [health.source, health] as const),
  );
  const enabledSources =
    settings.unblock.mode === "fixed"
      ? [settings.unblock.fixedSource]
      : settings.unblock.sourcePriority;
  const healthySources = enabledSources.filter((source) => {
    const status = healthBySource.get(source)?.status;
    return status === "healthy" || status === "unknown" || status === undefined;
  }).length;
  const sourceChain = enabledSources
    .map((id) => UNBLOCK_SOURCES.find((source) => source.id === id)?.label ?? id)
    .join(" → ");

  const changePane = (next: SettingsPane) => {
    settingsPaneSession = next;
    setPane(next);
  };

  const toggleUnblockAdvanced = () => {
    unblockAdvancedSession = !unblockAdvanced;
    setUnblockAdvanced(unblockAdvancedSession);
  };

  const toggleUpdateAdvanced = () => {
    updateAdvancedSession = !updateAdvanced;
    setUpdateAdvanced(updateAdvancedSession);
  };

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

  const setAutoSourceEnabled = (source: UnblockSource, enabled: boolean) => {
    const selected = new Set(settings.unblock.sourcePriority);
    if (enabled) selected.add(source);
    else if (selected.size > 1) selected.delete(source);
    const order = UNBLOCK_SOURCES.map((item) => item.id);
    updateUnblock({ sourcePriority: order.filter((item) => selected.has(item)) });
  };

  const applyFastPreset = () => {
    const sourcePriority = [...RECOMMENDED_FAST_SOURCES];
    if (settings.unblock.customResolverEndpoint.trim()) sourcePriority.push("custom");
    updateUnblock({
      enabled: true,
      mode: "auto",
      sourcePriority,
      autoBypassUnhealthy: true,
      failureBehavior: "skip",
    });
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
        <div>
          <p className="settings-view__eyebrow">Preferences</p>
          <h1 id="settings-title">设置</h1>
          <p>按功能分区管理。所有修改会自动保存并即时应用。</p>
        </div>
        <div className="settings-save-state" aria-label="设置自动保存">
          <span aria-hidden />
          自动保存
        </div>
      </header>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="设置分类">
          <button
            type="button"
            className={pane === "playback" ? "is-active" : undefined}
            onClick={() => changePane("playback")}
          >
            <span className="settings-nav__icon" aria-hidden>♪</span>
            <span><strong>播放与解锁</strong><small>灰歌、音源与播放失败处理</small></span>
          </button>
          <button
            type="button"
            className={pane === "general" ? "is-active" : undefined}
            onClick={() => changePane("general")}
          >
            <span className="settings-nav__icon" aria-hidden>○</span>
            <span><strong>通用</strong><small>托盘、启动和窗口行为</small></span>
          </button>
          <button
            type="button"
            className={pane === "desktop" ? "is-active" : undefined}
            onClick={() => changePane("desktop")}
          >
            <span className="settings-nav__icon" aria-hidden>⌘</span>
            <span><strong>桌面体验</strong><small>迷你播放器与快捷键</small></span>
          </button>
          <button
            type="button"
            className={pane === "updates" ? "is-active" : undefined}
            onClick={() => changePane("updates")}
          >
            <span className="settings-nav__icon" aria-hidden>↻</span>
            <span><strong>更新</strong><small>版本、渠道与更新源</small></span>
          </button>
        </nav>

        <div className="settings-content">
          {pane === "playback" ? (
            <div className="settings-pane">
              <section className="settings-card settings-card--feature">
                <div className="settings-card__head settings-card__head--feature">
                  <div>
                    <p className="settings-card__kicker">Playback Recovery</p>
                    <h2>灰歌解锁</h2>
                    <p>优先快速音源，异常源自动熔断；点击歌曲的等待时间现在有上限。</p>
                  </div>
                  <span className={`settings-badge ${settings.unblock.enabled ? "is-ready" : ""}`}>
                    {settings.unblock.enabled ? "运行中" : "已关闭"}
                  </span>
                </div>

                <div className="settings-metrics" aria-label="灰歌解锁状态">
                  <div><span>策略</span><strong>{settings.unblock.mode === "auto" ? "智能自动" : "指定音源"}</strong></div>
                  <div><span>参与音源</span><strong>{enabledSources.length}</strong></div>
                  <div><span>当前可用</span><strong>{settings.unblock.enabled ? `${healthySources}/${enabledSources.length}` : "—"}</strong></div>
                </div>

                <div className="settings-callout">
                  <div>
                    <strong>快速回退链路</strong>
                    <p title={sourceChain}>{sourceChain || "未配置音源"}</p>
                  </div>
                  <button type="button" className="settings-text-action" onClick={applyFastPreset}>
                    恢复推荐配置
                  </button>
                </div>

                <SettingRow
                  title="启用灰歌解锁"
                  description="仅在网易云官方地址不可播放或只有试听时启用回退。"
                >
                  <Toggle
                    label="启用灰歌解锁"
                    checked={settings.unblock.enabled}
                    onChange={(enabled) => updateUnblock({ enabled })}
                  />
                </SettingRow>

                <SettingRow
                  title="音源策略"
                  description="智能模式会根据速度、命中率与健康状态动态排序。"
                  disabled={!settings.unblock.enabled}
                >
                  <BrandSelect
                    className="settings-brand-select"
                    label="灰歌音源策略"
                    value={settings.unblock.mode}
                    options={UNBLOCK_MODE_OPTIONS}
                    disabled={!settings.unblock.enabled}
                    onChange={(mode) => updateUnblock({ mode })}
                  />
                </SettingRow>

                {settings.unblock.mode === "fixed" ? (
                  <SettingRow
                    title="指定音源"
                    description="失败后不切换其他音源。"
                    disabled={!settings.unblock.enabled}
                  >
                    <BrandSelect
                      className="settings-brand-select"
                      label="指定灰歌音源"
                      value={settings.unblock.fixedSource}
                      options={UNBLOCK_SOURCE_OPTIONS}
                      disabled={!settings.unblock.enabled}
                      onChange={(fixedSource) => updateUnblock({ fixedSource })}
                    />
                  </SettingRow>
                ) : null}

                <SettingRow
                  title="解锁失败时"
                  description="自动跳过适合连续播放；停止则保留当前歌曲。"
                  disabled={!settings.unblock.enabled}
                >
                  <BrandSelect
                    className="settings-brand-select"
                    label="灰歌失败行为"
                    value={settings.unblock.failureBehavior}
                    options={FAILURE_BEHAVIOR_OPTIONS}
                    disabled={!settings.unblock.enabled}
                    onChange={(failureBehavior) => updateUnblock({ failureBehavior })}
                  />
                </SettingRow>

                <button
                  type="button"
                  className="settings-disclosure"
                  aria-expanded={unblockAdvanced}
                  onClick={toggleUnblockAdvanced}
                >
                  <span>
                    <strong>音源与高级设置</strong>
                    <small>音源池、健康诊断、QQ 登录、匹配与验证</small>
                  </span>
                  <span className="settings-disclosure__chevron" aria-hidden>⌄</span>
                </button>

                {unblockAdvanced ? (
                  <div className="settings-advanced">
                    {settings.unblock.mode === "auto" ? (
                      <section className="settings-subsection">
                        <div className="settings-subsection__head">
                          <div><h3>音源池</h3><p>至少保留一个音源。异常源会按健康状态自动绕过。</p></div>
                          <span>{settings.unblock.sourcePriority.length} 个启用</span>
                        </div>
                        <div className="settings-source-grid">
                          {UNBLOCK_SOURCES.map((source) => {
                            const health = healthBySource.get(source.id);
                            const selected = settings.unblock.sourcePriority.includes(source.id);
                            const lockedLast = selected && settings.unblock.sourcePriority.length <= 1;
                            return (
                              <div
                                className={`settings-source-option ${selected ? "is-active" : ""}`}
                                key={source.id}
                                title={health?.lastError || undefined}
                              >
                                <div>
                                  <strong>{source.label}</strong>
                                  <small>{providerHealthLabel(health)} · {providerHealthDetail(health)}</small>
                                  <small>{source.note}</small>
                                </div>
                                <Toggle
                                  label={`自动回退 ${source.label}`}
                                  checked={selected}
                                  disabled={!settings.unblock.enabled || lockedLast}
                                  onChange={(enabled) => setAutoSourceEnabled(source.id, enabled)}
                                />
                              </div>
                            );
                          })}
                        </div>
                        <p className="settings-note">
                          yt-dlp 与酷我默认关闭；QQ 未绑定时会自动跳过。慢源只作为后备，不会优先阻塞播放。
                        </p>
                      </section>
                    ) : null}

                    <section className="settings-subsection">
                      <div className="settings-subsection__head">
                        <div><h3>可靠性</h3><p>这些选项决定匹配精度与异常源处理。</p></div>
                      </div>
                      <SettingRow
                        title="高置信度匹配"
                        description="要求更严格的歌曲/歌手/时长匹配，减少串歌。"
                        disabled={!settings.unblock.enabled}
                      >
                        <Toggle
                          label="高置信度灰歌匹配"
                          checked={settings.unblock.highConfidenceOnly}
                          disabled={!settings.unblock.enabled}
                          onChange={(highConfidenceOnly) => updateUnblock({ highConfidenceOnly })}
                        />
                      </SettingRow>
                      <SettingRow
                        title="音频预验证"
                        description="播放前检查媒体类型、体积和时长，减少提示音与坏链接。"
                        disabled={!settings.unblock.enabled}
                      >
                        <Toggle
                          label="灰歌音频预验证"
                          checked={settings.unblock.validateAudio}
                          disabled={!settings.unblock.enabled}
                          onChange={(validateAudio) => updateUnblock({ validateAudio })}
                        />
                      </SettingRow>
                      <SettingRow
                        title="自动绕过异常源"
                        description="连续失败的音源进入冷却，不再让每首歌重复等待。"
                        disabled={!settings.unblock.enabled}
                      >
                        <Toggle
                          label="自动绕过异常灰歌源"
                          checked={settings.unblock.autoBypassUnhealthy}
                          disabled={!settings.unblock.enabled}
                          onChange={(autoBypassUnhealthy) => updateUnblock({ autoBypassUnhealthy })}
                        />
                      </SettingRow>
                    </section>

                    <section className="settings-subsection">
                      <div className="settings-subsection__head">
                        <div><h3>QQ 音乐登录增强</h3><p>绑定后 QQ 音源会自动参与智能回退。</p></div>
                        <span>{qqStatus.configured ? "已绑定" : "未绑定"}</span>
                      </div>
                      {qqStatus.configured ? (
                        <div className="settings-inline-status">
                          <span>
                            {qqStatus.accountHint ? `账号 ${qqStatus.accountHint}` : "登录凭据已配置"}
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
                        <div className="settings-bind-row">
                          <input
                            className="settings-input settings-input--wide"
                            type="password"
                            value={qqCookie}
                            placeholder="粘贴 QQ 音乐 Cookie"
                            onChange={(event) => setQqCookie(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") void handleBindQq();
                            }}
                            spellCheck={false}
                            autoComplete="off"
                          />
                          <button
                            type="button"
                            className="settings-action"
                            disabled={qqBusy || !qqCookie.trim()}
                            onClick={() => void handleBindQq()}
                          >
                            {qqBusy ? "绑定中…" : "绑定"}
                          </button>
                        </div>
                      )}
                      <p className="settings-note">Cookie 不写入普通设置；支持的平台会使用系统凭据库存储。</p>
                      {qqError ? <p className="settings-error">{qqError}</p> : null}
                    </section>

                    <section className="settings-subsection">
                      <div className="settings-subsection__head">
                        <div><h3>自定义 Resolver</h3><p>仅在你有自建解析服务时填写。</p></div>
                      </div>
                      <input
                        className="settings-input settings-input--wide"
                        value={settings.unblock.customResolverEndpoint}
                        placeholder="https://resolver.example.com/resolve"
                        disabled={!settings.unblock.enabled}
                        onChange={(event) => updateUnblock({ customResolverEndpoint: event.target.value })}
                        spellCheck={false}
                      />
                    </section>
                  </div>
                ) : null}
              </section>
            </div>
          ) : null}

          {pane === "general" ? (
            <div className="settings-pane">
              <section className="settings-card">
                <div className="settings-card__head">
                  <div><p className="settings-card__kicker">Application</p><h2>通用</h2><p>控制主窗口、托盘与启动行为。</p></div>
                  <span className="settings-badge is-ready">即时生效</span>
                </div>
                <SettingRow title="系统托盘" description="显示 WYYYY 托盘图标和播放菜单。">
                  <Toggle
                    label="系统托盘"
                    checked={settings.general.trayEnabled}
                    onChange={(trayEnabled) => updateGeneral({
                      trayEnabled,
                      closeBehavior: trayEnabled ? settings.general.closeBehavior : "quit",
                      startMinimized: trayEnabled ? settings.general.startMinimized : false,
                    })}
                  />
                </SettingRow>
                <SettingRow
                  title="关闭主窗口时"
                  description="保留后台播放，或直接退出应用。"
                  disabled={!settings.general.trayEnabled}
                >
                  <BrandSelect
                    className="settings-brand-select"
                    label="关闭主窗口行为"
                    value={settings.general.closeBehavior}
                    options={CLOSE_BEHAVIOR_OPTIONS}
                    disabled={!settings.general.trayEnabled}
                    onChange={(closeBehavior) => updateGeneral({ closeBehavior })}
                  />
                </SettingRow>
                <SettingRow
                  title="启动后隐藏到托盘"
                  description="适合将 WYYYY 作为后台播放器常驻。"
                  disabled={!settings.general.trayEnabled}
                >
                  <Toggle
                    label="启动后隐藏到托盘"
                    checked={settings.general.startMinimized}
                    disabled={!settings.general.trayEnabled}
                    onChange={(startMinimized) => updateGeneral({ startMinimized })}
                  />
                </SettingRow>
              </section>
            </div>
          ) : null}

          {pane === "desktop" ? (
            <div className="settings-pane settings-pane--stack">
              <section className="settings-card">
                <div className="settings-card__head">
                  <div><p className="settings-card__kicker">Mini Player</p><h2>迷你播放器</h2><p>独立轻量窗口，和主窗口共享同一个播放实例。</p></div>
                  <button type="button" className="settings-text-action" onClick={onOpenMiniPlayer}>立即打开</button>
                </div>
                <SettingRow title="始终置顶" description="迷你窗口保持在其他窗口上方。">
                  <Toggle label="迷你播放器始终置顶" checked={settings.miniPlayer.alwaysOnTop} onChange={(alwaysOnTop) => updateMiniPlayer({ alwaysOnTop })} />
                </SettingRow>
                <SettingRow title="从任务栏隐藏" description="仅保留迷你窗口与托盘入口。">
                  <Toggle label="迷你播放器从任务栏隐藏" checked={settings.miniPlayer.skipTaskbar} onChange={(skipTaskbar) => updateMiniPlayer({ skipTaskbar })} />
                </SettingRow>
                <SettingRow title="记住窗口位置" description="下次打开恢复上次拖动位置。">
                  <Toggle label="记住迷你播放器位置" checked={settings.miniPlayer.rememberPosition} onChange={(rememberPosition) => updateMiniPlayer({ rememberPosition })} />
                </SettingRow>
                <SettingRow title="显示歌词" description="迷你播放器中显示当前歌词。">
                  <Toggle label="迷你播放器显示歌词" checked={settings.miniPlayer.showLyric} onChange={(showLyric) => updateMiniPlayer({ showLyric })} />
                </SettingRow>
              </section>

              <section className="settings-card">
                <div className="settings-card__head">
                  <div><p className="settings-card__kicker">Shortcuts</p><h2>系统媒体与快捷键</h2><p>全局热键、系统媒体面板和耳机按键统一控制播放器。</p></div>
                  <Toggle label="全局快捷键" checked={settings.shortcuts.enabled} onChange={(enabled) => updateShortcuts({ enabled })} />
                </div>
                {settings.shortcuts.enabled ? (
                  <div className="settings-shortcuts">
                    <ShortcutInput label="播放 / 暂停" value={settings.shortcuts.playPause} onChange={(playPause) => updateShortcuts({ playPause })} />
                    <ShortcutInput label="上一首" value={settings.shortcuts.previous} onChange={(previous) => updateShortcuts({ previous })} />
                    <ShortcutInput label="下一首" value={settings.shortcuts.next} onChange={(next) => updateShortcuts({ next })} />
                    <ShortcutInput label="静音" value={settings.shortcuts.mute} onChange={(mute) => updateShortcuts({ mute })} />
                    <ShortcutInput label="音量 +" value={settings.shortcuts.volumeUp} onChange={(volumeUp) => updateShortcuts({ volumeUp })} />
                    <ShortcutInput label="音量 -" value={settings.shortcuts.volumeDown} onChange={(volumeDown) => updateShortcuts({ volumeDown })} />
                  </div>
                ) : (
                  <div className="settings-empty-note">全局快捷键已关闭。系统媒体面板仍可由平台能力继续工作。</div>
                )}
              </section>
            </div>
          ) : null}

          {pane === "updates" ? (
            <div className="settings-pane">
              <section className="settings-card">
                <div className="settings-card__head">
                  <div><p className="settings-card__kicker">Updates</p><h2>自动更新</h2><p>检查与下载在后台进行，安装始终由你确认。</p></div>
                  <span className={`settings-badge ${updaterConfigured ? "is-ready" : ""}`}>{updaterConfigured ? "已配置" : "需配置源"}</span>
                </div>
                <SettingRow title="启动时检查更新" description="启动 5 秒后后台检查，不阻塞首页。">
                  <Toggle label="启动时检查更新" checked={settings.updates.autoCheck} onChange={(autoCheck) => updateUpdates({ autoCheck })} />
                </SettingRow>
                <SettingRow title="自动下载" description="发现新版本后自动下载并验证签名，不会自动安装。">
                  <Toggle label="自动下载更新" checked={settings.updates.autoDownload} onChange={(autoDownload) => updateUpdates({ autoDownload })} />
                </SettingRow>
                <SettingRow title="更新渠道" description="Stable 更稳，Beta 会更早收到新功能。">
                  <BrandSelect className="settings-brand-select" label="更新渠道" value={settings.updates.channel} options={UPDATE_CHANNEL_OPTIONS} onChange={(channel) => updateUpdates({ channel })} />
                </SettingRow>

                <div className="settings-inline-status settings-inline-status--update">
                  <span>{updateStatus(updaterState)}</span>
                  {progress !== null && updaterState?.phase === "downloading" ? <strong>{progress}%</strong> : null}
                </div>
                {progress !== null && updaterState?.phase === "downloading" ? (
                  <div className="settings-progress" aria-label={`更新下载 ${progress}%`}><span style={{ width: `${progress}%` }} /></div>
                ) : null}
                <div className="settings-actions settings-actions--multi">
                  <button type="button" className="settings-action settings-action--secondary" disabled={updaterState?.phase === "checking" || updaterState?.phase === "downloading"} onClick={onCheckUpdate}>检查更新</button>
                  {updaterState?.phase === "available" ? <button type="button" className="settings-action" onClick={onDownloadUpdate}>下载更新</button> : null}
                  {updaterState?.phase === "downloaded" ? <button type="button" className="settings-action" onClick={onInstallUpdate}>安装并重启</button> : null}
                </div>

                <button type="button" className="settings-disclosure" aria-expanded={updateAdvanced} onClick={toggleUpdateAdvanced}>
                  <span><strong>更新源高级设置</strong><small>一般不需要修改，适合自建发布源</small></span>
                  <span className="settings-disclosure__chevron" aria-hidden>⌄</span>
                </button>
                {updateAdvanced ? (
                  <div className="settings-advanced">
                    <section className="settings-subsection">
                      <label className="settings-field">
                        <span>更新源</span>
                        <input className="settings-input settings-input--wide" value={settings.updates.endpoint} placeholder="https://updates.example.com/{channel}/latest.json" onChange={(event) => updateUpdates({ endpoint: event.target.value })} spellCheck={false} />
                      </label>
                      <label className="settings-field">
                        <span>签名公钥</span>
                        <textarea className="settings-input settings-textarea" value={settings.updates.pubkey} placeholder="Tauri updater public key" onChange={(event) => updateUpdates({ pubkey: event.target.value })} spellCheck={false} />
                      </label>
                    </section>
                  </div>
                ) : null}
              </section>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
