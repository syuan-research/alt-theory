import { useRef } from "react";
import { BrandMark } from "@/components/shell/BrandMark";
import { SlideMark } from "@/components/ui/SlideMark";
import { useShell } from "@/context/ShellContext";
import { t } from "@/i18n";
import { useFoldOnBlankDoubleClick } from "@/lib/blankDoubleClick";

const SETTINGS_NAV_ITEMS = [
  { key: "general", label: () => t("General"), icon: "ph-gear" },
  { key: "models", label: () => t("Models"), icon: "ph-cpu" },
  { key: "agents", label: () => t("Subagents"), icon: "ph-arrow-elbow-down-right" },
  { key: "folders", label: () => t("Projects & folders"), icon: "ph-folders" },
  { key: "rolekb", label: () => t("Role & knowledge"), icon: "ph-book-open" },
  { key: "skills", label: () => t("Skills & Prompts"), icon: "ph-magic-wand" },
  { key: "features", label: () => t("Help center"), icon: "ph-lifebuoy" },
  { key: "preview", label: () => t("Feature preview"), icon: "ph-sparkle" },
  { key: "trash", label: () => t("Trash"), icon: "ph-trash" },
  { key: "about", label: () => t("About"), icon: "ph-info" },
] as const;

/**
 * The settings surface's view of the shared left rail. Uses a single DOM tree
 * across collapsed and expanded states so SlideMark and the nav rail never
 * remount on toggle; CSS hides the labels when collapsed.
 */
export function SettingsRail({ runningCount }: { runningCount: number }) {
  const shell = useShell();
  const collapsed = shell.leftCollapsed;
  const setRailRef = useRef<HTMLElement>(null);
  const foldOnDoubleClick = useFoldOnBlankDoubleClick(!collapsed, () => shell.setLeftCollapsed(true));

  return (
    <aside
      className="left"
      {...foldOnDoubleClick}
      onClick={collapsed ? (event) => {
        if (!(event.target as HTMLElement).closest("button")) shell.setLeftCollapsed(false);
      } : undefined}
    >
      <div
        className={collapsed ? undefined : "full"}
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
      >
        <div className="left-head">
          {collapsed ? (
            <button
              className="brand-btn"
              data-tip={t("Expand")}
              onClick={() => shell.setLeftCollapsed(false)}
            >
              <BrandMark count={runningCount} />
            </button>
          ) : (
            <>
              <span className="brand-lockup">
                <BrandMark count={runningCount} />
                <span className="wordmark">{t("Alt Theory")}</span>
              </span>
              <div className="icons">
                <button
                  className="icon-btn"
                  data-tip={t("Collapse")}
                  onClick={() => shell.setLeftCollapsed(true)}
                >
                  <i className="ph ph-sidebar-simple" />
                </button>
              </div>
            </>
          )}
        </div>
        <nav className="set-rail" ref={setRailRef}>
          {SETTINGS_NAV_ITEMS.map((item) => {
            const label = item.label();
            return (
              <button
                key={item.key}
                className={`set-item${shell.settingsPanel === item.key ? " on" : ""}`}
                data-tip={collapsed ? label : undefined}
                onClick={() => shell.setSettingsPanel(item.key)}
              >
                <i className={`ph ${item.icon}`} />
                <span className="lbl">{label}</span>
              </button>
            );
          })}
          <SlideMark within={setRailRef} at={shell.settingsPanel} />
        </nav>
        <div className="left-foot">
          <button
            className="gear"
            data-tip={
              collapsed
                ? shell.settingsReturnSurface === "files"
                  ? t("Back to Assets")
                  : t("Back to app")
                : undefined
            }
            onClick={() => shell.closeSettings()}
          >
            <i className="ph ph-arrow-left" />
            <span className="lbl">
              {shell.settingsReturnSurface === "files" ? t("Back to Assets") : t("Back to app")}
            </span>
          </button>
        </div>
      </div>
    </aside>
  );
}
