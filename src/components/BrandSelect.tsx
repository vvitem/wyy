import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import "./BrandSelect.css";

export type BrandSelectOption<T extends string> = {
  value: T;
  label: string;
  description?: string;
};

type MenuPosition = {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
  placement: "top" | "bottom";
};

type Props<T extends string> = {
  value: T;
  options: readonly BrandSelectOption<T>[];
  onChange: (value: T) => void;
  label: string;
  disabled?: boolean;
  className?: string;
};

export function BrandSelect<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled = false,
  className = "",
}: Props<T>) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const reactId = useId();
  const listboxId = `brand-select-${reactId.replace(/:/g, "")}`;
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [position, setPosition] = useState<MenuPosition | null>(null);

  const selectedIndex = useMemo(() => {
    const index = options.findIndex((option) => option.value === value);
    return index >= 0 ? index : 0;
  }, [options, value]);
  const selectedOption = options[selectedIndex];

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    const rect = trigger.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const edge = 8;
    const gap = 6;
    const desiredHeight = Math.min(264, options.length * 42 + 12);
    const below = Math.max(0, viewportHeight - rect.bottom - edge);
    const above = Math.max(0, rect.top - edge);
    const placement = below < Math.min(desiredHeight, 150) && above > below
      ? "top"
      : "bottom";
    const available = placement === "top" ? above : below;
    const maxHeight = Math.max(84, Math.min(264, available - gap));
    const menuHeight = Math.min(desiredHeight, maxHeight);
    const width = Math.min(
      Math.max(rect.width, 168),
      Math.max(168, viewportWidth - edge * 2),
    );
    const left = Math.min(
      Math.max(edge, rect.left),
      Math.max(edge, viewportWidth - edge - width),
    );
    const top = placement === "top"
      ? Math.max(edge, rect.top - gap - menuHeight)
      : Math.min(viewportHeight - edge - menuHeight, rect.bottom + gap);

    setPosition({ left, top, width, maxHeight, placement });
  }, [options.length]);

  const openMenu = useCallback(
    (index = selectedIndex) => {
      if (disabled || options.length === 0) return;
      setActiveIndex(Math.max(0, Math.min(options.length - 1, index)));
      setOpen(true);
    },
    [disabled, options.length, selectedIndex],
  );

  const closeMenu = useCallback(() => {
    setOpen(false);
    setPosition(null);
  }, []);

  const choose = useCallback(
    (index: number) => {
      const option = options[index];
      if (!option) return;
      onChange(option.value);
      closeMenu();
      requestAnimationFrame(() => triggerRef.current?.focus());
    },
    [closeMenu, onChange, options],
  );

  useEffect(() => {
    if (!open) return;

    updatePosition();
    const frame = requestAnimationFrame(updatePosition);
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        closeMenu();
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeMenu();
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [closeMenu, open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const option = menuRef.current?.querySelector<HTMLElement>(
      `[data-option-index="${activeIndex}"]`,
    );
    option?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  const moveActive = (delta: number) => {
    if (options.length === 0) return;
    setActiveIndex((current) =>
      (current + delta + options.length) % options.length,
    );
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (!open) openMenu(selectedIndex);
        else moveActive(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        if (!open) openMenu(selectedIndex);
        else moveActive(-1);
        break;
      case "Home":
        if (open) {
          event.preventDefault();
          setActiveIndex(0);
        }
        break;
      case "End":
        if (open) {
          event.preventDefault();
          setActiveIndex(Math.max(0, options.length - 1));
        }
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        if (open) choose(activeIndex);
        else openMenu(selectedIndex);
        break;
      case "Tab":
        if (open) closeMenu();
        break;
      default:
        break;
    }
  };

  return (
    <div className={`brand-select ${className}`.trim()}>
      <button
        ref={triggerRef}
        type="button"
        className={`brand-select__trigger ${open ? "is-open" : ""}`}
        disabled={disabled}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => (open ? closeMenu() : openMenu(selectedIndex))}
        onKeyDown={handleKeyDown}
      >
        <span className="brand-select__value">
          {selectedOption?.label ?? value}
        </span>
        <span className="brand-select__chevron" aria-hidden>
          <svg viewBox="0 0 14 14" focusable="false">
            <path d="M3.25 5.25 7 9l3.75-3.75" />
          </svg>
        </span>
      </button>

      {open && position && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={menuRef}
              id={listboxId}
              role="listbox"
              aria-label={label}
              className={`brand-select__menu is-${position.placement}`}
              style={{
                left: position.left,
                top: position.top,
                width: position.width,
                maxHeight: position.maxHeight,
              }}
            >
              {options.map((option, index) => {
                const selected = option.value === value;
                const active = index === activeIndex;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-option-index={index}
                    className={`brand-select__option ${active ? "is-active" : ""} ${selected ? "is-selected" : ""}`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choose(index)}
                  >
                    <span className="brand-select__option-copy">
                      <strong>{option.label}</strong>
                      {option.description ? (
                        <small>{option.description}</small>
                      ) : null}
                    </span>
                    <span className="brand-select__check" aria-hidden>
                      {selected ? "✓" : ""}
                    </span>
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
