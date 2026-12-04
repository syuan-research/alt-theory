import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";

export interface ContextMenuItem {
  label: string;
  icon?: string;
  danger?: boolean;
  separator?: boolean;
  separatorAfter?: boolean;
  /** Shown as a non-interactive section heading instead of a button. */
  heading?: boolean;
  /** Trailing checkmark (e.g. active sort or destination choice). */
  checked?: boolean;
  /** Tooltip text (`data-tip`). */
  tip?: string;
  /** Shown but not choosable (e.g. the last place something can be shown). */
  disabled?: boolean;
  onSelect: () => void;
  /** Drawn as one row of color dots instead of a labeled button (`label` names the group). */
  swatches?: { color: string; label: string; current?: boolean; onSelect: () => void }[];
}

interface AnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface MenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
  anchor: Node | null;
  anchorRect?: AnchorRect;
  align?: "left" | "right";
  width?: number;
}

export function scrollAffectsAnchor(anchor: Node | null, target: EventTarget | null): boolean {
  if (!anchor || !target || typeof (target as Node).contains !== "function") return true;
  return (target as Node).contains(anchor);
}

/**
 * Compute clamped viewport coordinates for a menu using its actual rendered
 * size. When anchored to an element (`anchorRect`), aligns left/right edge
 * and flips above the trigger if it would overflow the bottom edge.
 */
export function positionMenu(input: {
  x: number;
  y: number;
  anchorRect?: AnchorRect;
  align?: "left" | "right";
  menuWidth: number;
  menuHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  margin?: number;
  gap?: number;
}): { left: number; top: number } {
  const margin = input.margin ?? 8;
  const gap = input.gap ?? 4;
  const rawLeft = input.anchorRect
    ? input.align === "right"
      ? input.anchorRect.right - input.menuWidth
      : input.anchorRect.left
    : input.x;
  const left = Math.max(margin, Math.min(rawLeft, input.viewportWidth - input.menuWidth - margin));

  if (input.anchorRect) {
    const below = input.anchorRect.bottom + gap;
    const fitsBelow = below + input.menuHeight <= input.viewportHeight - margin;
    const top = fitsBelow
      ? below
      : Math.max(margin, input.anchorRect.top - gap - input.menuHeight);
    return { left, top };
  }
  const top = Math.max(margin, Math.min(input.y, input.viewportHeight - input.menuHeight - margin));
  return { left, top };
}

export function useContextMenu() {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const close = useCallback(() => setMenu(null), []);
  const openAt = useCallback(
    (x: number, y: number, items: ContextMenuItem[], anchor: Node | null = null) =>
      setMenu({ x, y, items, anchor }),
    [],
  );
  const openFor = useCallback(
    (
      anchorEl: HTMLElement,
      items: ContextMenuItem[],
      align: "left" | "right" = "right",
      width?: number,
    ) => {
      const rect = anchorEl.getBoundingClientRect();
      setMenu({
        x: align === "right" ? rect.right : rect.left,
        y: rect.bottom + 4,
        items,
        anchor: anchorEl,
        anchorRect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom },
        align,
        width,
      });
    },
    [],
  );
  const open = useCallback(
    (event: ReactMouseEvent, items: ContextMenuItem[]) => {
      event.preventDefault();
      event.stopPropagation();
      setMenu({ x: event.clientX, y: event.clientY, items, anchor: event.currentTarget });
    },
    [],
  );
  /** Binds both right-click and keyboard (`ContextMenu` / `Shift+F10`) menu triggers. */
  const bind = useCallback(
    (
      getItems: () => ContextMenuItem[],
      options?: { stopPropagation?: boolean; enabled?: boolean },
    ) => ({
      onContextMenu: (event: ReactMouseEvent<HTMLElement>) => {
        if (options?.enabled === false) return;
        const items = getItems();
        if (items.length === 0) return;
        event.preventDefault();
        event.stopPropagation();
        setMenu({ x: event.clientX, y: event.clientY, items, anchor: event.currentTarget });
      },
      onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => {
        if (options?.enabled === false) return;
        if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
        const items = getItems();
        if (items.length === 0) return;
        event.preventDefault();
        if (options?.stopPropagation) event.stopPropagation();
        openFor(event.currentTarget, items, "left");
      },
    }),
    [openFor],
  );
  return {
    isOpen: menu !== null,
    anchor: menu?.anchor ?? null,
    open,
    openAt,
    openFor,
    bind,
    close,
    element: menu ? <ContextMenu {...menu} onClose={close} /> : null,
  };
}

function ContextMenu({
  x,
  y,
  items,
  anchor,
  anchorRect,
  align,
  width,
  onClose,
}: MenuState & { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>(() =>
    positionMenu({
      x,
      y,
      anchorRect,
      align,
      menuWidth: width ?? 220,
      menuHeight: Math.min(320, items.length * 38 + 16),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    }),
  );

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const next = positionMenu({
      x,
      y,
      anchorRect,
      align,
      menuWidth: el.offsetWidth || width || 220,
      menuHeight: el.offsetHeight || Math.min(320, items.length * 38 + 16),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    });
    setCoords((prev) => (prev.left === next.left && prev.top === next.top ? prev : next));
  }, [x, y, anchorRect, align, width, items.length]);

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    const closeForScroll = (event: Event) => {
      if (scrollAffectsAnchor(anchor, event.target)) onClose();
    };
    document.addEventListener("pointerdown", onClose);
    document.addEventListener("scroll", closeForScroll, true);
    window.addEventListener("resize", onClose);
    document.addEventListener("keydown", escape, true);
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    return () => {
      document.removeEventListener("pointerdown", onClose);
      document.removeEventListener("scroll", closeForScroll, true);
      window.removeEventListener("resize", onClose);
      document.removeEventListener("keydown", escape, true);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      style={{ left: coords.left, top: coords.top, ...(width ? { width } : {}) }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {items.map((item, index) => (
        <div
          key={`${item.label}-${index}`}
          className={item.separator || items[index - 1]?.separatorAfter ? "context-menu-separated" : undefined}
        >
          {item.heading ? (
            <div className="context-menu-heading">{item.label}</div>
          ) : item.swatches ? (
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
          ) : (
            <button
              type="button"
              role="menuitem"
              className={item.danger ? "danger" : undefined}
              disabled={item.disabled}
              data-tip={item.tip}
              onClick={() => {
                onClose();
                item.onSelect();
              }}
            >
              {item.icon ? <i className={`ph ${item.icon}`} aria-hidden="true" /> : null}
              <span className="context-menu-label">{item.label}</span>
              {item.checked ? <i className="ph ph-check check" aria-hidden="true" /> : null}
            </button>
          )}
        </div>
      ))}
    </div>,
    document.body,
  );
}
