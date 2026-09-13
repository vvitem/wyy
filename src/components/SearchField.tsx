import { useRef } from "react";
import "./SearchField.css";

interface Props {
  value: string;
  onChange: (value: string) => void;
  /** Fired on Enter. When omitted, Enter does nothing special. */
  onSubmit?: (value: string) => void;
  placeholder?: string;
}

export function SearchField({
  value,
  onChange,
  onSubmit,
  placeholder = "搜索歌曲、歌手、歌单",
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);

  const clear = () => {
    onChange("");
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <div className="search" role="search">
      <span className="search__icon" aria-hidden>
        <svg width="16" height="16" viewBox="0 0 24 24" focusable="false">
          <circle
            cx="11"
            cy="11"
            r="6.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          />
          <path
            d="m16 16 4.2 4.2"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <input
        ref={inputRef}
        className="search__input"
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            if (value) clear();
            else inputRef.current?.blur();
            return;
          }
          if (e.key !== "Enter" || !onSubmit) return;
          e.preventDefault();
          onSubmit(value);
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        autoComplete="off"
        enterKeyHint="search"
      />
      {value ? (
        <button
          type="button"
          className="search__clear"
          aria-label="清空搜索"
          title="清空"
          onMouseDown={(e) => e.preventDefault()}
          onClick={clear}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden focusable="false">
            <path
              d="M7 7l10 10M17 7 7 17"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
            />
          </svg>
        </button>
      ) : null}
    </div>
  );
}
