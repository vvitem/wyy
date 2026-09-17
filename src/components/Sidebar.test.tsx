import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AccountDock, Sidebar } from "./Sidebar";

describe("Sidebar", () => {
  it("gives every primary destination a visible icon and current-page state", () => {
    const html = renderToStaticMarkup(
      <Sidebar active="home" onNavigate={vi.fn()} />,
    );

    expect(html.match(/sidebar__nav-icon/g)).toHaveLength(6);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("Discover");
  });

  it("shows the real membership badge in the bottom-left account dock", () => {
    const html = renderToStaticMarkup(
      <AccountDock
        loggedIn
        profile={{
          userId: "163",
          nickname: "黑胶听众",
          avatarUrl: "",
          membershipTier: "svip",
          vipLevel: 7,
          vipExpireAt: null,
          signature: "",
          backgroundUrl: "",
          follows: 0,
          followeds: 0,
          eventCount: 0,
        }}
        onLogin={vi.fn()}
        onLogout={vi.fn()}
        onProfile={vi.fn()}
        onSettings={vi.fn()}
      />,
    );

    expect(html).toContain("SVIP");
    expect(html).toContain('aria-label="黑胶 SVIP"');
    expect(html).toContain("account-dock__profile");
  });
});
