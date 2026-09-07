import "./AppToast.css";

interface Props {
  message: string | null;
}

/** App-level toast — fixed above the player dock, not inside the bar. */
export function AppToast({ message }: Props) {
  if (!message) return null;
  return (
    <div className="app-toast" role="status" aria-live="polite">
      <p className="app-toast__text">{message}</p>
    </div>
  );
}
