/** Compact inline icons — no icon package. */

type Props = { size?: number; className?: string };

export function IconHeart({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="currentColor"
        d="M12 21s-6.7-4.35-9.33-8.1C.7 9.9 1.6 6.2 4.6 4.7c1.8-.9 3.9-.4 5.2 1.1L12 8l2.2-2.2c1.3-1.5 3.4-2 5.2-1.1 3 1.5 3.9 5.2 1.93 8.2C18.7 16.65 12 21 12 21z"
      />
    </svg>
  );
}

export function IconHeartOutline({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        d="M12.1 8.1 12 8l-2.2-2.2C8.5 4.3 6.4 3.8 4.6 4.7 1.6 6.2.7 9.9 2.67 12.9 5.3 16.65 12 21 12 21s6.7-4.35 9.33-8.1C23.3 9.9 22.4 6.2 19.4 4.7c-1.8-.9-3.9-.4-5.2 1.1z"
      />
    </svg>
  );
}

export function IconVolume({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="currentColor"
        d="M4 10v4h3.2L12 18V6L7.2 10H4zm11.5 2a3.5 3.5 0 0 0-1.8-3.1v6.2A3.5 3.5 0 0 0 15.5 12zm-1.8-7.1v1.6a6 6 0 0 1 0 11v1.6a7.6 7.6 0 0 0 0-14.2z"
      />
    </svg>
  );
}

export function IconVolumeMute({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="currentColor"
        d="M4 10v4h3.2L12 18V6L7.2 10H4zm12.5 1.1 1.4-1.4 1.1 1.1-1.4 1.4 1.4 1.4-1.1 1.1-1.4-1.4-1.4 1.4-1.1-1.1 1.4-1.4-1.4-1.4 1.1-1.1z"
      />
    </svg>
  );
}

export function IconLyric({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="currentColor"
        d="M5 5h10v2H5V5zm0 4h14v2H5V9zm0 4h10v2H5v-2zm0 4h14v2H5v-2z"
      />
    </svg>
  );
}

export function IconComment({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="currentColor"
        d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"
      />
    </svg>
  );
}

export function IconQueue({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="currentColor"
        d="M4 6h16v2H4V6zm0 5h12v2H4v-2zm0 5h16v2H4v-2zm16.5-4.5L14 16V9l6.5 2.5z"
      />
    </svg>
  );
}

export function IconDislike({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      {/* Broken heart 💔 — same silhouette as IconHeart, split with a crack */}
      <path
        fill="currentColor"
        d="M11.15 8.05 9.8 5.8C8.5 4.3 6.4 3.8 4.6 4.7 1.6 6.2.7 9.9 2.67 12.9c1.55 2.25 4.55 4.85 7.18 6.9l1.3 1V14.2l-2.1-1.7 2.1-1.85-2.05-1.9 2.05-1.7z"
      />
      <path
        fill="currentColor"
        d="m12.85 8.05 1.35-2.25c1.3-1.5 3.4-2 5.2-1.1 3 1.5 3.9 5.2 1.93 8.2C19.78 15.15 16.78 17.75 14.15 19.8l-1.3 1V14.2l2.1-1.7-2.1-1.85 2.05-1.9-2.05-1.7z"
      />
    </svg>
  );
}

export function IconSkip({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path fill="currentColor" d="M6 6v12l8.5-6L6 6zm10 0h2v12h-2V6z" />
    </svg>
  );
}

export function IconPrev({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path fill="currentColor" d="M18 6v12l-8.5-6L18 6zM6 6h2v12H6V6z" />
    </svg>
  );
}

export function IconPlay({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      {/* Optical nudge: triangle mass sits left of geometric center */}
      <path fill="currentColor" d="M9 5.5v13l10-6.5-10-6.5z" />
    </svg>
  );
}

export function IconPause({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path fill="currentColor" d="M7 5h3.5v14H7V5zm6.5 0H17v14h-3.5V5z" />
    </svg>
  );
}

export function IconShuffle({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M16 4h4v4M20 4l-5.5 5.5M4 20l5.5-5.5M16 20h4v-4M20 20l-5.5-5.5M4 4l5.5 5.5"
      />
    </svg>
  );
}

export function IconRepeat({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4"
      />
    </svg>
  );
}

export function IconRepeatOne({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4"
      />
      <path
        fill="currentColor"
        d="M11.2 9.2h1.4V15h-1.6v-4.2l-1.2.7-.7-1.2 2.1-1.3z"
      />
    </svg>
  );
}

export function IconChevronDown({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        d="M6 9l6 6 6-6"
      />
    </svg>
  );
}

export function IconExpand({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        d="M8 4H4v4M16 4h4v4M8 20H4v-4M16 20h4v-4"
      />
    </svg>
  );
}

export function IconPlus({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        d="M12 5v14M5 12h14"
      />
    </svg>
  );
}

export function IconSliders({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        d="M4 8h10M18 8h2M12 8a2 2 0 1 0 0-.01M4 16h2M10 16h10M8 16a2 2 0 1 0 0-.01"
      />
    </svg>
  );
}

export function IconCompress({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"
      />
    </svg>
  );
}

export function IconSparkles({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 3.5c.6 4.1 2.4 5.9 6.5 6.5-4.1.6-5.9 2.4-6.5 6.5-.6-4.1-2.4-5.9-6.5-6.5 4.1-.6 5.9-2.4 6.5-6.5ZM18.5 16.5c.25 1.7 1.05 2.5 2.75 2.75-1.7.25-2.5 1.05-2.75 2.75-.25-1.7-1.05-2.5-2.75-2.75 1.7-.25 2.5-1.05 2.75-2.75Z"
      />
    </svg>
  );
}

export function IconCompass({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="m15.8 8.2-2.1 5.5-5.5 2.1 2.1-5.5 5.5-2.1Z" fill="currentColor" />
    </svg>
  );
}

export function IconRadio({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <circle cx="12" cy="12" r="2.2" fill="currentColor" />
      <path fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.8 4.8a10.2 10.2 0 0 0 0 14.4M19.2 4.8a10.2 10.2 0 0 1 0 14.4" />
    </svg>
  );
}

export function IconHistory({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" d="M5.2 7.2V3.8M5.2 7.2h3.4M5.4 7A8 8 0 1 1 4 14.5M12 7.5V12l3 1.8" />
    </svg>
  );
}

export function IconLibrary({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" d="M5 4v16M9 4v16M13.5 5.5 17.8 4l3.1 14.4-4.3 1.6-3.1-14.5Z" />
    </svg>
  );
}

export function IconCloud({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" d="M7.5 18h10.2a4.3 4.3 0 0 0 .8-8.5A6.5 6.5 0 0 0 6.1 8.1 5 5 0 0 0 7.5 18Z" />
    </svg>
  );
}

export function IconLogout({ size = 16, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <path fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" d="M10 5H6.5A1.5 1.5 0 0 0 5 6.5v11A1.5 1.5 0 0 0 6.5 19H10M14.5 8.5 18 12l-3.5 3.5M9 12h9" />
    </svg>
  );
}
