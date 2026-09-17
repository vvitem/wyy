import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { UserProfileView } from "./UserProfileView";

const profile = {
  userId: "163",
  nickname: "黑胶听众",
  avatarUrl: "",
  membershipTier: "vip" as const,
  vipLevel: 5,
  vipExpireAt: 1_893_427_200_000,
  signature: "让唱针落在今晚。",
  backgroundUrl: "",
  follows: 12,
  followeds: 34,
  eventCount: 5,
};

describe("UserProfileView", () => {
  it("renders membership identity, listening stats, and useful destinations", () => {
    const html = renderToStaticMarkup(
      <UserProfileView
        profile={profile}
        likedCount={48}
        playlistCount={6}
        recentCount={19}
        onNavigate={vi.fn()}
        onLogout={vi.fn()}
      />,
    );

    expect(html).toContain("黑胶听众");
    expect(html).toContain("黑胶 VIP");
    expect(html).toContain("让唱针落在今晚。");
    expect(html).toContain("48");
    expect(html).toContain("我喜欢的音乐");
    expect(html).toContain("最近播放");
    expect(html).toContain("退出当前账号");
  });
});
