import "./EmptyState.css";

interface Props {
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({ title, body, actionLabel, onAction }: Props) {
  return (
    <div className="empty-state">
      <h2>{title}</h2>
      <p>{body}</p>
      {actionLabel && onAction ? (
        <button type="button" className="empty-state__cta" onClick={onAction}>
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}
