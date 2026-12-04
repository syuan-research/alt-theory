import { useRef } from "react";
import { t } from "@/i18n";

/**
 * A fold handle (owner 2026-11-26/27): click to fold or unfold, or drag
 * toward where the block folds (`up` for the left list's desks, `down` for
 * the composer) and back to unfold.
 */
export function Grab({
  folded,
  onFold,
  toward,
  className,
  fullEdge = false,
  unfoldLabel,
  foldLabel,
}: {
  folded: boolean;
  onFold: (next: boolean) => void;
  toward: "up" | "down";
  className: string;
  fullEdge?: boolean;
  unfoldLabel?: string;
  foldLabel?: string;
}) {
  const press = useRef<{ y: number; onHandle: boolean; moved: boolean } | null>(null);
  const openedByClick = useRef(false);
  const label = folded ? (unfoldLabel ?? t("Unfold")) : (foldLabel ?? t("Fold"));
  return (
    <span
      className={className}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-expanded={!folded}
      data-tip={fullEdge ? undefined : label}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        press.current = { y: event.clientY, onHandle: !fullEdge || event.target !== event.currentTarget, moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerUp={(event) => {
        if (event.button !== 0 || !event.isPrimary || !press.current) return;
        const dy = (event.clientY - press.current.y) * (toward === "up" ? -1 : 1);
        press.current.moved = Math.abs(dy) >= 4;
        if (dy > 8) onFold(true);
        else if (dy < -8) onFold(false);
      }}
      onPointerCancel={() => { press.current = null; }}
      onDragStart={(event) => event.preventDefault()}
      onClick={(event) => {
        const start = press.current;
        press.current = null;
        if (event.detail === 0) {
          onFold(!folded);
          return;
        }
        if (!start || start.moved) return;
        if (start.onHandle || event.detail === 1) {
          openedByClick.current = folded;
          if (start.onHandle || folded) onFold(!folded);
        } else if (event.detail === 2 && !openedByClick.current) {
          window.getSelection()?.removeAllRanges();
          onFold(true);
        }
      }}
      onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onFold(!folded); } }}
    >
      {fullEdge ? <span className="grab-indicator" data-tip={label} aria-hidden="true" /> : null}
    </span>
  );
}
