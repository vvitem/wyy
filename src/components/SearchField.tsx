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
  return (
    <label className="search">
      <span className="search__icon" aria-hidden>
        ⌕
      </span>
      <input
        className="search__input"
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !onSubmit) return;
          e.preventDefault();
          onSubmit(value);
        }}
        placeholder={placeholder}
        autoComplete="off"
        enterKeyHint="search"
      />
    </label>
  );
}
