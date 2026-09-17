import type { CSSProperties } from "react";
import { IconCloud, IconHistory, IconLibrary } from "../components/Icon";
import { MembershipBadge } from "../components/MembershipBadge";
import { normalizeCoverUrl, sizedCoverUrl } from "../lib/coverUrl";
import type { AccountProfile } from "../lib/types";
import "./UserProfileView.css";

type Destination = "library" | "recent" | "cloud";

interface Props {
  profile: AccountProfile;
  likedCount: number;
  playlistCount: number;
  recentCount: number;
  onNavigate: (destination: Destination) => void;
  onLogout: () => void;
}

const destinationItems = [
  {
    id: "library",
    title: "我的音乐",
    detail: "回到收藏与专属曲库",
    Icon: IconLibrary,
  },
  {
    id: "recent",
    title: "最近播放",
    detail: "继续上一段聆听旅程",
    Icon: IconHistory,
  },
  {
    id: "cloud",
    title: "音乐云盘",
    detail: "查看已上传的私人曲目",
    Icon: IconCloud,
  },
] satisfies Array<{
  id: Destination;
  title: string;
  detail: string;
  Icon: typeof IconLibrary;
}>;

function formatExpireAt(value: number | null) {
  if (!value) return null;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(new Date(value));
}

export function UserProfileView({
  profile,
  likedCount,
  playlistCount,
  recentCount,
  onNavigate,
  onLogout,
}: Props) {
  const expireAt = formatExpireAt(profile.vipExpireAt);
  const membershipName =
    profile.membershipTier === "svip"
      ? "黑胶 SVIP"
      : profile.membershipTier === "vip"
        ? "黑胶 VIP"
        : "普通听众";
  const heroStyle = profile.backgroundUrl
    ? ({
        ["--profile-cover"]: `url(${normalizeCoverUrl(profile.backgroundUrl)})`,
      } as CSSProperties)
    : undefined;

  return (
    <section className="user-profile" aria-labelledby="user-profile-title">
      <header className="user-profile__passport" style={heroStyle}>
        <div className="user-profile__passport-cover" aria-hidden />
        <div className="user-profile__identity">
          <div className="user-profile__avatar-orbit">
            {profile.avatarUrl ? (
              <img
                className="user-profile__avatar"
                src={sizedCoverUrl(profile.avatarUrl, 240)}
                alt={`${profile.nickname}的头像`}
                width={120}
                height={120}
                referrerPolicy="no-referrer"
              />
            ) : (
              <span className="user-profile__avatar user-profile__avatar--empty" aria-hidden>
                {profile.nickname.slice(0, 1).toUpperCase()}
              </span>
            )}
          </div>

          <div className="user-profile__copy">
            <p className="user-profile__eyebrow">Listener Passport · 个人资料</p>
            <div className="user-profile__name-row">
              <h1 id="user-profile-title">{profile.nickname}</h1>
              <MembershipBadge
                tier={profile.membershipTier}
                level={profile.vipLevel}
              />
            </div>
            <p className="user-profile__signature">
              {profile.signature || "今晚，也让音乐替你说话。"}
            </p>
            <div className="user-profile__identity-meta">
              <span>UID {profile.userId}</span>
              <span>{membershipName}</span>
              {expireAt ? <span>有效期至 {expireAt}</span> : null}
            </div>
          </div>
        </div>
        <div className="user-profile__serial" aria-hidden>
          WYYYY / {profile.userId.slice(-6).padStart(6, "0")}
        </div>
      </header>

      <div className="user-profile__metrics" aria-label="音乐资料概览">
        <button type="button" onClick={() => onNavigate("library")}>
          <strong>{likedCount}</strong>
          <span>我喜欢的音乐</span>
        </button>
        <button type="button" onClick={() => onNavigate("library")}>
          <strong>{playlistCount}</strong>
          <span>创建的歌单</span>
        </button>
        <button type="button" onClick={() => onNavigate("recent")}>
          <strong>{recentCount}</strong>
          <span>最近播放</span>
        </button>
      </div>

      <div className="user-profile__body">
        <section className="user-profile__social" aria-labelledby="social-title">
          <div className="user-profile__section-head">
            <div>
              <p>Community</p>
              <h2 id="social-title">听众档案</h2>
            </div>
            <span>{membershipName}</span>
          </div>
          <dl>
            <div>
              <dt>关注</dt>
              <dd>{profile.follows}</dd>
            </div>
            <div>
              <dt>粉丝</dt>
              <dd>{profile.followeds}</dd>
            </div>
            <div>
              <dt>动态</dt>
              <dd>{profile.eventCount}</dd>
            </div>
          </dl>
          <p className="user-profile__membership-note">
            {profile.membershipTier === "svip"
              ? "SVIP 权益已同步，专属音质与会员身份会随账号状态更新。"
              : profile.membershipTier === "vip"
                ? "VIP 权益已同步，会员身份会随账号状态更新。"
                : "当前账号未检测到有效黑胶会员权益。"}
          </p>
        </section>

        <section className="user-profile__destinations" aria-labelledby="destinations-title">
          <div className="user-profile__section-head">
            <div>
              <p>Shortcuts</p>
              <h2 id="destinations-title">继续聆听</h2>
            </div>
          </div>
          <div className="user-profile__destination-list">
            {destinationItems.map(({ id, title, detail, Icon }) => (
              <button key={id} type="button" onClick={() => onNavigate(id)}>
                <span className="user-profile__destination-icon" aria-hidden>
                  <Icon size={18} />
                </span>
                <span>
                  <strong>{title}</strong>
                  <small>{detail}</small>
                </span>
                <span aria-hidden>↗</span>
              </button>
            ))}
          </div>
        </section>
      </div>

      <footer className="user-profile__footer">
        <p>账号资料与会员状态来自当前网易云音乐登录会话。</p>
        <button type="button" onClick={onLogout}>退出当前账号</button>
      </footer>
    </section>
  );
}
