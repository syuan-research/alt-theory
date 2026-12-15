import { useEffect, useRef, useState } from "react";

export interface MenuSelectOption {
  value: string;
  label: string;
  detail?: string;
}

/** 复用 .menu 模式的下拉选择，替换原生 <select>（OS 弹层不吃应用主题）。
 *  交互与 Composer 的 .menu 一致：Esc / 点击外部关闭；行、勾选、hover 走既有样式。 */
export function MenuSelect(props: {
  value: string;
  options: MenuSelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const { value, options, onChange, ariaLabel, disabled } = props;
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePress, true);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePress, true);
  }, [open]);

  const current = options.find((option) => option.value === value);
  return (
    <span
      className="msel"
      ref={rootRef}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (!open || event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }}
    >
      <button
        type="button"
        ref={triggerRef}
        className="msel-trigger"
        aria-label={ariaLabel}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
      >
        <span className="msel-label">{current ? current.label : value}</span>
        <i className="ph ph-caret-down" aria-hidden="true" />
      </button>
      <div className={`menu msel-menu${open ? " on" : ""}`}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className="mi"
            onClick={() => {
              setOpen(false);
              triggerRef.current?.focus();
              if (option.value !== value) onChange(option.value);
            }}
          >
            <span className="min-w-0 flex-1">
              <span className="block">{option.label}</span>
              {option.detail && <span className="block text-xs text-text-muted" title={option.detail}>{option.detail}</span>}
            </span>
            {option.value === value ? <i className="ph ph-check check" aria-hidden="true" /> : null}
          </button>
        ))}
      </div>
    </span>
  );
}
