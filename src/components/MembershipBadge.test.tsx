import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MembershipBadge } from "./MembershipBadge";

describe("MembershipBadge", () => {
  it.each([
    ["vip", "黑胶 VIP", "membership-badge--vip"],
    ["svip", "黑胶 SVIP", "membership-badge--svip"],
  ] as const)("renders the %s membership icon", (tier, label, className) => {
    const html = renderToStaticMarkup(<MembershipBadge tier={tier} />);

    expect(html).toContain(`aria-label="${label}"`);
    expect(html).toContain(className);
    expect(html).toContain("<svg");
  });

  it("does not invent a badge for a non-member", () => {
    expect(renderToStaticMarkup(<MembershipBadge tier="none" />)).toBe("");
  });
});
