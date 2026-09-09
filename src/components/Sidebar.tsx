import { useEffect, useRef, useState } from "react";
import { IconPlus, IconSliders } from "./Icon";
import { normalizeCoverUrl, sizedCoverUrl } from "../lib/coverUrl";
import type { PlaylistCard } from "../lib/types";
import "./Sidebar.css";

export type NavId = "daily" | "home" | "fm" | "library" | "cloud" | "recent" | "settings";

export interface UserProfile {
  userId: string;
  nickname: string;
  avatarUrl: string;
}

interface SidebarProps {
  active: NavId;
  onNavigate: (id: NavId) => void;
  createdPlaylists?: PlaylistCard[];
  activePlaylistId?: string | null;
  onOpenPlaylist?: (p: PlaylistCard) => void;
  onCreatePlaylist?: () => void;
  onRenamePlaylist?: (p: PlaylistCard) => void;
  loggedIn?: boolean;
}

interface AccountDockProps {
  loggedIn: boolean;
  profile: UserProfile | null;
  onLogin: () => void;
  onLogout: () => void;
  onSettings: () => void;
  settingsActive?: boolean;
}

const items: { id: NavId; label: string; hint: string }[] = [
  { id: "daily", label: "每日推荐", hint: "Daily" },
  { id: "home", label: "发现", hint: "Discover" },
  { id: "fm", label: "漫游", hint: "FM" },
  { id: "recent", label: "最近播放", hint: "Recent" },
  { id: "library", label: "我的", hint: "Library" },
  { id: "cloud", label: "云盘", hint: "Cloud" },
];

export function Sidebar({
  active,
  onNavigate,
  createdPlaylists = [],
  activePlaylistId = null,
  onOpenPlaylist,
  onCreatePlaylist,
  onRenamePlaylist,
  loggedIn = false,
}: SidebarProps) {
  const [menu, setMenu] = useState<{
    playlist: PlaylistCard;
    x: number;
    y: number;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    const onScroll = () => setMenu(null);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [menu]);

  return (
    <aside className="sidebar" aria-label="主导航">
      <div className="sidebar__brand">
        <span className="sidebar__mark" aria-hidden />
        <div>
          <p className="sidebar__name">WYYYY</p>
          <p className="sidebar__tag">Vinyl Night</p>
        </div>
      </div>

      <div className="sidebar__body">
        <nav className="sidebar__nav">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`sidebar__link ${active === item.id ? "is-active" : ""}`}
              onClick={() => onNavigate(item.id)}
              aria-current={active === item.id ? "page" : undefined}
            >
              <span>{item.label}</span>
              <span className="sidebar__hint">{item.hint}</span>
            </button>
          ))}
        </nav>

        <section className="sidebar__section" aria-label="创建的歌单">
          <div className="sidebar__section-head">
            <span className="sidebar__section-label">创建的歌单</span>
            {onCreatePlaylist ? (
              <button
                type="button"
                className="sidebar__section-add"
                onClick={onCreatePlaylist}
                aria-label="新建歌单"
              >
                <IconPlus size={14} />
              </button>
            ) : null}
          </div>

          <div className="sidebar__playlist-list scroll-area">
            {!loggedIn ? (
              <p className="sidebar__playlist-empty">登录后查看</p>
            ) : createdPlaylists.length === 0 ? (
              <p className="sidebar__playlist-empty">暂无歌单</p>
            ) : (
              createdPlaylists.map((playlist) => {
                const isActive = activePlaylistId === playlist.id;
                return (
                  <button
                    key={playlist.id}
                    type="button"
                    className={`sidebar__playlist-row${isActive ? " is-active" : ""}`}
                    onClick={() => onOpenPlaylist?.(playlist)}
                    onContextMenu={(e) => {
                      if (!onRenamePlaylist) return;
                      e.preventDefault();
                      setMenu({ playlist, x: e.clientX, y: e.clientY });
                    }}
                    aria-current={isActive ? "true" : undefined}
                    title={
                      onRenamePlaylist ? `${playlist.name}（右键可重命名）` : playlist.name
                    }
                  >
                    {playlist.coverUrl ? (
                      <img
                        className="sidebar__playlist-cover"
                        src={sizedCoverUrl(playlist.coverUrl, 36)}
                        alt=""
                        width={36}
                        height={36}
                        loading="lazy"
                        decoding="async"
                      referrerPolicy="no-referrer"
                      />
                    ) : (
                      <span
                        className="sidebar__playlist-cover sidebar__playlist-cover--empty"
                        aria-hidden
                      />
                    )}
                    <span className="sidebar__playlist-name">{playlist.name}</span>
                  </button>
                );
              })
            )}
          </div>
        </section>
      </div>

      {menu && onRenamePlaylist ? (
        <div
          ref={menuRef}
          className="sidebar__ctx"
          role="menu"
          style={{ left: menu.x, top: menu.y }}
        >
          <button
            type="button"
            role="menuitem"
            className="sidebar__ctx-item"
            onClick={() => {
              onRenamePlaylist(menu.playlist);
              setMenu(null);
            }}
          >
            重命名
          </button>
        </div>
      ) : null}
    </aside>
  );
}

/** Bottom-left dock cell — shares height & surface with PlayerBar. */
export function AccountDock({
  loggedIn,
  profile,
  onLogin,
  onLogout,
  onSettings,
  settingsActive = false,
}: AccountDockProps) {
  return (
    <div className="account-dock" aria-label="账号">
      {loggedIn && profile ? (
        <div className="account-dock__inner">
          {profile.avatarUrl ? (
            <img
              className="account-dock__avatar"
              src={normalizeCoverUrl(profile.avatarUrl)}
              alt=""
              width={40}
              height={40}
              referrerPolicy="no-referrer"
            />
          ) : (
            <span className="account-dock__avatar account-dock__avatar--empty" />
          )}
          <div className="account-dock__user">
            <p className="account-dock__nick">{profile.nickname}</p>
            <button
              type="button"
              className="account-dock__logout"
              onClick={onLogout}
            >
              退出
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="account-dock__login" onClick={onLogin}>
          扫码登录
        </button>
      )}
      <button
        type="button"
        className={`account-dock__settings ${settingsActive ? "is-active" : ""}`}
        onClick={onSettings}
        aria-label="设置"
        aria-pressed={settingsActive}
        title="设置"
      >
        <IconSliders size={17} />
      </button>
    </div>
  );
}
