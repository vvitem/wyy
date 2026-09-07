import "./Sidebar.css";

export type NavId = "daily" | "home" | "fm" | "library" | "cloud";

export interface UserProfile {
  userId: string;
  nickname: string;
  avatarUrl: string;
}

interface SidebarProps {
  active: NavId;
  onNavigate: (id: NavId) => void;
}

interface AccountDockProps {
  loggedIn: boolean;
  profile: UserProfile | null;
  onLogin: () => void;
  onLogout: () => void;
}

const items: { id: NavId; label: string; hint: string }[] = [
  { id: "daily", label: "每日推荐", hint: "Daily" },
  { id: "home", label: "发现", hint: "Discover" },
  { id: "fm", label: "漫游", hint: "FM" },
  { id: "library", label: "我的", hint: "Library" },
  { id: "cloud", label: "云盘", hint: "Cloud" },
];

export function Sidebar({ active, onNavigate }: SidebarProps) {
  return (
    <aside className="sidebar" aria-label="主导航">
      <div className="sidebar__brand">
        <span className="sidebar__mark" aria-hidden />
        <div>
          <p className="sidebar__name">雲音</p>
          <p className="sidebar__tag">Vinyl Night</p>
        </div>
      </div>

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
    </aside>
  );
}

/** Bottom-left dock cell — shares height & surface with PlayerBar. */
export function AccountDock({
  loggedIn,
  profile,
  onLogin,
  onLogout,
}: AccountDockProps) {
  return (
    <div className="account-dock" aria-label="账号">
      {loggedIn && profile ? (
        <div className="account-dock__inner">
          {profile.avatarUrl ? (
            <img
              className="account-dock__avatar"
              src={profile.avatarUrl}
              alt=""
              width={40}
              height={40}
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
    </div>
  );
}
