import type { AppSettings } from "../lib/settings";
import "./SettingsView.css";

interface Props {
  settings: AppSettings;
  onChange: (settings: AppSettings) => void;
  onOpenMiniPlayer?: () => void;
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
    <label className={`settings-toggle ${disabled ? "is-disabled" : ""}`}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        aria-label={label}
      />
      <span className="settings-toggle__track" aria-hidden>
        <span className="settings-toggle__thumb" />
      </span>
    </label>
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

export function SettingsView({ settings, onChange, onOpenMiniPlayer }: Props) {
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
              <h2>更新</h2>
              <p>使用签名更新包进行安全更新。</p>
            </div>
            <span className="settings-badge">下一阶段</span>
          </div>
          <div className="settings-row">
            <div>
              <strong>启动时检查更新</strong>
              <p>
                当前渠道：{settings.updates.channel === "stable" ? "Stable" : "Beta"}
              </p>
            </div>
            <Toggle
              label="启动时检查更新"
              checked={settings.updates.autoCheck}
              onChange={() => undefined}
              disabled
            />
          </div>
        </section>

        <section className="settings-card settings-card--wide">
          <div className="settings-card__head">
            <div>
              <h2>灰歌处理</h2>
              <p>官方音源优先，失败后进入可配置的安全回退与自动跳过流程。</p>
            </div>
            <span className="settings-badge">下一阶段</span>
          </div>
          <div className="settings-row">
            <div>
              <strong>高置信度匹配</strong>
              <p>避免同名歌曲或错误版本被自动替换。</p>
            </div>
            <Toggle
              label="高置信度灰歌匹配"
              checked={settings.unblock.highConfidenceOnly}
              onChange={() => undefined}
              disabled
            />
          </div>
        </section>
      </div>
    </section>
  );
}
