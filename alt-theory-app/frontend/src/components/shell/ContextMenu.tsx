import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";

export interface ContextMenuItem {
  label: string;
  icon?: string;
  danger?: boolean;
  separator?: boolean;
  separatorAfter?: boolean;
  /** Shown but not choosable (e.g. the last place something can be shown). */
  disabled?: boolean;
  onSelect: () => void;
  /** Drawn as one row of color dots instead of a labeled button (`label` names the group). */
  swatches?: { color: string; label: string; current?: boolean; onSelect: () => void }[];
}

interface MenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
  anchor: Node | null;
}

export function scrollAffectsAnchor(anchor: Node | null, target: EventTarget | null): boolean {
  if (!anchor || !target || typeof (target as Node).contains !== "function") return true;
  return (target as Node).contains(anchor);
}

export function useContextMenu() {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const openAt = (x: number, y: number, items: ContextMenuItem[], anchor: Node | null = null) =>
    setMenu({ x, y, items, anchor });
  const open = (event: ReactMouseEvent, items: ContextMenuItem[]) => {
    event.preventDefault();
    event.stopPropagation();
    openAt(event.clientX, event.clientY, items, event.currentTarget);
  };
  return {
    open,
    openAt,
    close: () => setMenu(null),
    element: menu ? <ContextMenu {...menu} onClose={() => setMenu(null)} /> : null,
  };
}

function ContextMenu({ x, y, items, anchor, onClose }: MenuState & { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = () => onClose();
    const escape = (event: KeyboardEvent) => event.key === "Escape" && close();
    document.addEventListener("pointerdown", close);
    const closeForScroll = (event: Event) => {
      if (scrollAffectsAnchor(anchor, event.target)) close();
    };
    document.addEventListener("scroll", closeForScroll, true);
    window.addEventListener("resize", close);
    document.addEventListener("keydown", escape);
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("scroll", closeForScroll, true);
      window.removeEventListener("resize", close);
      document.removeEventListener("keydown", escape);
    };
  }, [onClose]);

  const left = Math.max(8, Math.min(x, window.innerWidth - 228));
  const top = Math.max(8, Math.min(y, window.innerHeight - Math.min(320, items.length * 38 + 16)));
  return createPortal(
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      style={{ left, top }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {items.map((item, index) => (
        <div key={`${item.label}-${index}`} className={item.separator || items[index - 1]?.separatorAfter ? "context-menu-separated" : undefined}>
          {item.swatches ? (
            <div className="context-menu-swatches" role="group" aria-label={item.label}>
              {item.swatches.map((swatch) => (
                <button
                  key={swatch.label}
                  type="button"
                  role="menuitem"
                  aria-label={swatch.label}
                  data-tip={swatch.label}
                  className={swatch.current ? "on" : undefined}
                  style={{ background: swatch.color }}
                  onClick={() => {
                    onClose();
                    swatch.onSelect();
                  }}
                />
              ))}
            </div>
          ) : <button
            type="button"
            role="menuitem"
            className={item.danger ? "danger" : undefined}
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            {item.icon ? <i className={`ph ${item.icon}`} aria-hidden="true" /> : null}
            <span>{item.label}</span>
          </button>}
        </div>
      ))}
    </div>,
    document.body,
  );
}
