import { useEffect, useRef } from "react";
import "./LoginModal.css";

interface Props {
  open: boolean;
  qrSvg: string | null;
  statusText: string;
  error: string | null;
  onClose: () => void;
  onRefresh: () => void;
}

export function LoginModal({
  open,
  qrSvg,
  statusText,
  error,
  onClose,
  onRefresh,
}: Props) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const frame = window.requestAnimationFrame(() => closeButtonRef.current?.focus());
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onCloseRef.current();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="login-scrim" role="presentation" onClick={onClose}>
      <div
        className="login-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-title"
        aria-describedby="login-hint"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="login-modal__head">
          <div>
            <p className="login-modal__eyebrow">NetEase · QR</p>
            <h2 id="login-title">扫码登录</h2>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="login-modal__close"
            onClick={onClose}
          >
            关闭
          </button>
        </header>

        <div className="login-modal__body">
          <div className="login-modal__qr">
            {qrSvg ? (
              <div
                className="login-modal__svg"
                dangerouslySetInnerHTML={{ __html: qrSvg }}
              />
            ) : (
              <div className="login-modal__skeleton" aria-hidden />
            )}
          </div>
          <p className="login-modal__hint" id="login-hint">
            打开网易云音乐 App → 左侧栏「扫一扫」
          </p>
          <p className="login-modal__status" aria-live="polite">
            {error ?? statusText}
          </p>
          <button type="button" className="login-modal__refresh" onClick={onRefresh}>
            刷新二维码
          </button>
        </div>
      </div>
    </div>
  );
}
