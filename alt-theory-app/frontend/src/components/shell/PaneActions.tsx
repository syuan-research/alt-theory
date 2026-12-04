import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CenterIcon } from "@/components/ui/CenterIcon";
import { useContextMenu, type ContextMenuItem } from "@/components/shell/ContextMenu";
import { t } from "@/i18n";

/** The right pane head's slot for what the thing on show can do (owner
 *  2026-11-27): one group at the top right, beside Full width, instead of
 *  buttons in each item's own row. */
export const PaneActionsHost = createContext<HTMLElement | null>(null);

export function PaneActions({
  onToCenter,
  menuItems,
  children,
}: {
  onToCenter?: () => void;
  menuItems?: () => ContextMenuItem[];
  children?: ReactNode;
}) {
  const host = useContext(PaneActionsHost);
  const menu = useContextMenu();
  if (!host) return null;
  return (
    <>
      {createPortal(
        <>
          {onToCenter ? (
            <button
              type="button"
              className="rp-act rp-center"
              aria-label={t("Show in the center")}
              data-tip={t("Show in the center")}
              onClick={onToCenter}
            >
              <CenterIcon />
            </button>
          ) : null}
          {menuItems ? (
            <button
              type="button"
              className="rp-act"
              aria-label={t("More actions")}
              aria-haspopup="menu"
              aria-expanded={menu.isOpen}
              data-tip={t("More actions")}
              onClick={(event) => menu.openFor(event.currentTarget, menuItems(), "right")}
            >
              <i className="ph ph-dots-three" aria-hidden="true" />
            </button>
          ) : null}
          {children}
        </>,
        host,
      )}
      {menu.element}
    </>
  );
}
