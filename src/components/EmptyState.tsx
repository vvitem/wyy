import "./EmptyState.css";

import { useId } from "react";

export type EmptyStateVariant =
  | "record"
  | "search"
  | "daily"
  | "radio"
  | "history"
  | "library"
  | "cloud"
  | "error";

interface Props {
  eyebrow?: string;
  title: string;
  body: string;
  details?: readonly string[];
  actionLabel?: string;
  onAction?: () => void;
  variant?: EmptyStateVariant;
  compact?: boolean;
}

export function EmptyState({
  eyebrow,
  title,
  body,
  details = [],
  actionLabel,
  onAction,
  variant = "record",
  compact = false,
}: Props) {
  const titleId = useId();

  return (
    <section
      className={`empty-state empty-state--${variant}${compact ? " empty-state--compact" : ""}`}
      aria-labelledby={titleId}
    >
      <div className="empty-state__panel">
        <div className="empty-state__visual" aria-hidden>
          <span className="empty-state__disc">
            <span />
          </span>
        </div>
        <div className="empty-state__content">
          {eyebrow ? <p className="empty-state__eyebrow">{eyebrow}</p> : null}
          <h2 id={titleId}>{title}</h2>
          <p className="empty-state__body">{body}</p>
          {details.length > 0 ? (
            <ul className="empty-state__details">
              {details.map((detail) => (
                <li key={detail}>{detail}</li>
              ))}
            </ul>
          ) : null}
          {actionLabel && onAction ? (
            <button type="button" className="empty-state__cta" onClick={onAction}>
              {actionLabel}
              <span aria-hidden>↗</span>
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
