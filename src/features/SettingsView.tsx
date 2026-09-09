import type { AppSettings } from "../lib/settings";
import "./SettingsView.css";

interface Props {
  settings: AppSettings;
  onChange: (settings: AppSettings) => void;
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

export function SettingsView({ settings, onChange }: Props) {
  const updateGeneral = (partial: Partial<AppSettings["general"]>) =>
    onChange({
      ...settings,
      general: { ...settings.general, ...partial },
    });

  return (
    <section className="settings-view" aria-labelledby="settings-title">
      <header className="settings-view__hero">
        <p className="settings-view__eyebrow">Desktop Preferences</p>
        <h1 id="settings-title">设置</h1>
        <p>
          桌面行为统一从这里管理。已接入项会立即生效，其余能力将在后续阶段沿用同一份配置。
        </p>
      </header>

      <div className="settings-view__grid">
        <section className="settings-card">
          <div className="settings-card__head">
            <div>
              <h2>通用</h2>
              <p>控制托盘与主窗口关闭行为。</p>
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
        </section>

        <section className="settings-card">
          <div className="settings-card__head">
            <div>
              <h2>系统媒体快捷键</h2>
              <p>统一接入播放、上一首、下一首和静音。</p>
            </div>
            <span className="settings-badge">下一阶段</span>
          </div>
          <div className="settings-row">
            <div>
              <strong>全局快捷键</strong>
              <p>
                {settings.shortcuts.playPause} · {settings.shortcuts.previous} ·{" "}
                {settings.shortcuts.next}
              </p>
            </div>
            <Toggle
              label="全局快捷键"
              checked={settings.shortcuts.enabled}
              onChange={() => undefined}
              disabled
            />
          </div>
        </section>

        <section className="settings-card">
          <div className="settings-card__head">
            <div>
              <h2>迷你播放器</h2>
              <p>独立窗口，不创建第二个音频实例。</p>
            </div>
            <span className="settings-badge">规划中</span>
          </div>
          <div className="settings-row">
            <div>
              <strong>始终置顶</strong>
              <p>沿用唯一 PlaybackController。</p>
            </div>
            <Toggle
              label="迷你播放器始终置顶"
              checked={settings.miniPlayer.alwaysOnTop}
              onChange={() => undefined}
              disabled
            />
          </div>
        </section>

        <section className="settings-card">
          <div className="settings-card__head">
            <div>
              <h2>更新</h2>
              <p>使用签名更新包进行安全更新。</p>
            </div>
            <span className="settings-badge">规划中</span>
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
              <p>官方音源优先，后续只接受高置信度回退匹配。</p>
            </div>
            <span className="settings-badge">规划中</span>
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
