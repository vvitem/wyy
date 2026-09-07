import { useEffect, useRef, useState } from "react";
import "./CreatePlaylistModal.css";

interface Props {
  open: boolean;
  busy?: boolean;
  mode?: "create" | "rename";
  initialName?: string;
  onClose: () => void;
  onSubmit: (name: string) => void;
}

export function CreatePlaylistModal({
  open,
  busy,
  mode = "create",
  initialName = "",
  onClose,
  onSubmit,
}: Props) {
  const [name, setName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const isRename = mode === "rename";

  useEffect(() => {
    if (!open) return;
    setName(initialName);
    const t = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 40);
    return () => window.clearTimeout(t);
  }, [open, initialName]);

  if (!open) return null;

  const trimmed = name.trim();
  const unchanged = isRename && trimmed === initialName.trim();
  const submit = () => {
    if (!trimmed || busy || unchanged) return;
    onSubmit(trimmed);
  };

  return (
    <div className="create-pl-scrim" role="presentation" onClick={onClose}>
      <div
        className="create-pl-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-pl-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="create-pl-modal__head">
          <div>
            <p className="create-pl-modal__eyebrow">
              {isRename ? "Rename" : "New Playlist"}
            </p>
            <h2 id="create-pl-title">{isRename ? "重命名歌单" : "创建歌单"}</h2>
          </div>
          <button type="button" className="create-pl-modal__close" onClick={onClose}>
            关闭
          </button>
        </header>

        <label className="create-pl-modal__label" htmlFor="create-pl-name">
          名称
        </label>
        <input
          ref={inputRef}
          id="create-pl-name"
          className="create-pl-modal__input"
          type="text"
          maxLength={40}
          placeholder="给你的歌单起个名字"
          value={name}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
          }}
        />

        <div className="create-pl-modal__actions">
          <button
            type="button"
            className="create-pl-modal__btn create-pl-modal__btn--ghost"
            onClick={onClose}
            disabled={busy}
          >
            取消
          </button>
          <button
            type="button"
            className="create-pl-modal__btn create-pl-modal__btn--primary"
            onClick={submit}
            disabled={!trimmed || busy || unchanged}
          >
            {busy
              ? isRename
                ? "保存中…"
                : "创建中…"
              : isRename
                ? "保存"
                : "创建"}
          </button>
        </div>
      </div>
    </div>
  );
}
