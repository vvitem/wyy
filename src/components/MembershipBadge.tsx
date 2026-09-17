import "./MembershipBadge.css";

interface Props {
  tier: "none" | "vip" | "svip";
  compact?: boolean;
  level?: number;
}

function VipMark({ svip }: { svip: boolean }) {
  if (svip) {
    return (
      <svg viewBox="0 0 18 18" aria-hidden>
        <path d="m9 1.7 5.8 4.2-2.2 6.8H5.4L3.2 5.9 9 1.7Z" />
        <path d="m6.1 6.4 2.9 5 2.9-5H6.1Z" className="membership-badge__cut" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 18 18" aria-hidden>
      <path d="m2.2 5.2 3.3 2.1L9 2.8l3.5 4.5 3.3-2.1-1.4 8.3H3.6L2.2 5.2Z" />
      <path d="M4.2 11.2h9.6" className="membership-badge__cut" />
    </svg>
  );
}

export function MembershipBadge({ tier, compact = false, level = 0 }: Props) {
  if (tier === "none") return null;
  const svip = tier === "svip";
  const name = svip ? "黑胶 SVIP" : "黑胶 VIP";

  return (
    <span
      className={`membership-badge membership-badge--${tier}${compact ? " is-compact" : ""}`}
      aria-label={name}
      title={name}
    >
      <span className="membership-badge__mark">
        <VipMark svip={svip} />
      </span>
      <span>{svip ? "SVIP" : "VIP"}</span>
      {!compact && level > 0 ? (
        <span className="membership-badge__level">· V{level}</span>
      ) : null}
    </span>
  );
}
