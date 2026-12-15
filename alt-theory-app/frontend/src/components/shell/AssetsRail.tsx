import { useRef } from "react";
import { BrandMark } from "@/components/shell/BrandMark";
import { SlideMark } from "@/components/ui/SlideMark";
import { useShell, type AssetsCategory } from "@/context/ShellContext";
import { t } from "@/i18n";
import { useFoldOnBlankDoubleClick } from "@/lib/blankDoubleClick";

const ASSETS_NAV_ITEMS: Array<{
  key: AssetsCategory;
  label: () => string;
  icon: string;
}> = [
  { key: "records", label: () => t("Process & plan records"), icon: "ph-notebook" },
  { key: "conversation-files", label: () => t("Conversation files"), icon: "ph-folder-open" },
];

/**
 * The Assets surface's view of the shared left rail (mirrors SettingsRail).
 * Uses a single DOM tree across collapsed and expanded states so SlideMark and
 * the nav rail never remount on toggle.
 */
export function AssetsRail({ runningCount }: { runningCount: number }) {
  const shell = useShell();
  const collapsed = shell.leftCollapsed;
  const railRef = useRef<HTMLElement>(null);
  const foldOnDoubleClick = useFoldOnBlankDoubleClick(!collapsed, () => shell.setLeftCollapsed(true));

  const countFor = (key: AssetsCategory): number | null =>
    key === "records" ? shell.assetsCounts.records : shell.assetsCounts.conversationFiles;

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
        <nav className="set-rail" ref={railRef} aria-label={t("Assets")}>
          {ASSETS_NAV_ITEMS.map((item) => {
            const label = item.label();
            const count = countFor(item.key);
            return (
              <button
                key={item.key}
                className={`set-item${shell.assetsCategory === item.key ? " on" : ""}`}
                data-tip={collapsed ? label : undefined}
                onClick={() => shell.setAssetsCategory(item.key)}
              >
                <i className={`ph ${item.icon}`} />
                <span className="lbl">{label}</span>
                {count !== null ? <span className="assets-nav-count">{count}</span> : null}
              </button>
            );
          })}
          <SlideMark within={railRef} at={shell.assetsCategory} />
        </nav>
        <div className="left-foot">
          <button
            className="gear"
            data-tip={collapsed ? t("Back to app") : undefined}
            onClick={() => shell.openApp()}
          >
            <i className="ph ph-arrow-left" />
            <span className="lbl">{t("Back to app")}</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
