import "./SearchField.css";

interface Props {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

export function SearchField({
  value,
  onChange,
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
        placeholder={placeholder}
        autoComplete="off"
      />
    </label>
  );
}
