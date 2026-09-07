import "./AppToast.css";

interface Props {
  message: string | null;
}

/** App-level toast — top of main pane, centered in the right content area. */
export function AppToast({ message }: Props) {
  if (!message) return null;
  return (
    <div className="app-toast" role="status" aria-live="polite">
      <p className="app-toast__text">{message}</p>
    </div>
  );
}
