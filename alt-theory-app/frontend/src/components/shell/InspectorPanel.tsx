import { useLayoutEffect, useRef, useState } from "react";
import { useFoldOnBlankDoubleClick } from "@/lib/blankDoubleClick";
import { useConversationContext } from "@/context/ConversationContext";
import { useMainView } from "@/context/MainView";
import { useApp } from "@/context/AppProvider";
import { useShell, type RailKey } from "@/context/ShellContext";
import { t } from "@/i18n";
import { targetKey, targetTitle } from "@/lib/viewTarget";
import { RecordsPanel } from "@/components/inspector/RecordsPanel";
import { ProvenancePanel } from "@/components/inspector/ProvenancePanel";
import { WorkspaceTree } from "@/components/inspector/WorkspaceTree";
import { ChangesPanel } from "@/components/inspector/ChangesPanel";
import { LocalPage } from "@/components/inspector/LocalPage";
import { OpenFilesPanel } from "@/components/inspector/OpenFilesPanel";
import { MarksPanel } from "@/components/inspector/MarksPanel";
import { RelatedConversationsPanel, useRelatedList } from "@/components/inspector/RelatedConversationsPanel";
import { SlideMark } from "@/components/ui/SlideMark";
import { PaneActionsHost } from "@/components/shell/PaneActions";
import { paneMemory } from "@/lib/paneMemory";
import { conversationState } from "@/lib/listActivity";

const RAIL_META: Record<RailKey, { title: string; icon: string; adv?: boolean }> = {
  chats: { title: t("Related conversations"), icon: "ph-chats" },
  changes: { title: t("Changes"), icon: "ph-pencil-simple-line" },
  workspace: { title: t("Files"), icon: "ph-folder" },
  open: { title: t("Open files"), icon: "ph-file" },
  marks: { title: t("Bookmarks"), icon: "ph-bookmarks-simple" },
  records: { title: t("Records"), icon: "ph-scroll", adv: true },
  provenance: { title: t("Provenance"), icon: "ph-tree-structure", adv: true },
};

const PRIMARY: RailKey[] = ["chats", "changes", "workspace", "open", "marks"];
const ADVANCED: RailKey[] = ["records", "provenance"];

export function InspectorPanel() {
  const app = useApp();
  const conv = useConversationContext();
  const shell = useShell();
  const main = useMainView();
  const related = useRelatedList();
  const advanced = app.viewMode === "researcher";
  const open = shell.rightPanel !== null;
  const foldOnDoubleClick = useFoldOnBlankDoubleClick(open, shell.closeRight);
  const active = shell.rightPanel;
  const railRef = useRef<HTMLDivElement>(null);
  const [actionsHost, setActionsHost] = useState<HTMLElement | null>(null);

  const attentionCount = related.visible.filter((row) => {
    const state = conversationState(row.runStatus, main.sessionAlerts[row.session.sessionId]);
    return state === "approval" || state === "failed";
  }).length;
  const relatedRunning = related.visible.some((row) => conversationState(row.runStatus) === "running");

  // The open files name the view; their count is the rail icon's badge only (owner 2026-11-27).
  const title = active === "open"
    ? RAIL_META.open.title
    : (shell.target && targetTitle(shell.target)) ?? (active ? RAIL_META[active].title : "");

  // Scroll memory per (conversation, rail, sub): saved on scroll, restored
  // when that view mounts again. Content (file text, lists) arrives after
  // the mount and grows the scroll height, so the restore retries while the
  // content changes instead of on a fixed frame budget: DOM mutations cover
  // React renders, a ResizeObserver on the content covers height-only
  // changes (images loading). Both stop once the position lands; scrolling
  // updates the saved value, so a restore during active reading is a no-op.
  const bodyRef = useRef<HTMLDivElement>(null);
  // An open target keeps its own scroll whatever the center shows; a list's
  // scroll is the center conversation's, and so is the scroll of a file that
  // is not on show (it stays mounted).
  const scrollKey = active === "open"
    ? `open:${shell.activeFile}:scroll`
    : shell.target
      ? `${active}:${targetKey(shell.target)}:scroll`
      : `${conv.sessionId}:${active}::scroll`;
  useLayoutEffect(() => {
    const el = bodyRef.current;
    const saved = paneMemory.get<number>(scrollKey) ?? 0;
    if (!el) return;
    // Since every preview mode scrolls inside its card (2026-09-28), the
    // element that actually scrolls is the solo preview's card when one is
    // open, of the open file on show, the pane itself for lists. One key
    // serves all.
    const scroller = () =>
      el.querySelector<HTMLElement>(
        ":scope > .preview > .change-preview-body, :scope > .open-files > .open-file-reader:not([hidden]) > .preview > .change-preview-body",
      ) ?? el;
    scroller().scrollTop = saved;
    if (!saved) return;
    let resize: ResizeObserver | null = null;
    let lastSet = scroller().scrollTop;
    const restore = () => {
      const s = scroller();
      // Someone else moved the view (the user, a Ctrl+F jump): their
      // position wins, stop restoring.
      if (s.scrollTop !== lastSet) {
        mutations.disconnect();
        resize?.disconnect();
        return;
      }
      s.scrollTop = saved;
      lastSet = s.scrollTop;
      if (Math.abs(s.scrollTop - saved) <= 1) {
        mutations.disconnect();
        resize?.disconnect();
        return;
      }
      // The content element is replaced as views swap; follow it. The card
      // keeps a fixed height while its content grows, so the content child
      // is the height signal, not the card.
      resize?.disconnect();
      const content = (s === el ? el.firstElementChild : s.firstElementChild) ?? null;
      if (content) {
        resize = new ResizeObserver(restore);
        resize.observe(content);
      }
    };
    const mutations = new MutationObserver(restore);
    mutations.observe(el, { childList: true, subtree: true });
    restore();
    return () => {
      mutations.disconnect();
      resize?.disconnect();
    };
  }, [scrollKey]);

  return (
    <aside className={`right${open ? " open" : ""}`} {...foldOnDoubleClick}>
      <PaneActionsHost.Provider value={actionsHost}>
      <div className="rpanel">
        {active ? (
          <div className={`head${shell.target || active === "open" ? " sub" : ""}`}>
            {/* Collapse sits on the inner edge: on a narrow window the outer
                edge is the first thing to go off-screen. */}
            <button
              className="rp-close"
              onClick={shell.closeRight}
              data-tip={t("Collapse")}
            >
              <i className="ph ph-sidebar-simple" style={{ transform: "scaleX(-1)" }} />
            </button>
            <button className="back" onClick={shell.closeTarget} data-tip={t("Back")}>
              <i className="ph ph-arrow-left" />
            </button>
            <span>{title}</span>
            {/* What the thing on show can do (to the center, its menu), then the pane's own width. */}
            <span className="rp-actions" ref={setActionsHost} />
            <button
              className="rp-full"
              onClick={() => shell.layout.setRightFull(!shell.layout.geometry.rightFull)}
              data-tip={shell.layout.geometry.rightFull ? t("Restore") : t("Full width")}
            >
              <i className={`ph ${shell.layout.geometry.rightFull ? "ph-arrows-in-line-horizontal" : "ph-arrows-out-line-horizontal"}`} />
            </button>
          </div>
        ) : null}
        <div
          className={`body${active === "open" ? " with-tabs" : ""}`}
          ref={bodyRef}
          onScrollCapture={(event) => {
            // Memory follows whichever element actually scrolls: the pane
            // for lists, the solo preview's card for file views. Inner
            // scrollers (the edit textarea) are not recorded.
            const t = event.target;
            if (
              t instanceof HTMLElement &&
              (t === event.currentTarget || t.classList.contains("change-preview-body"))
            )
              paneMemory.set(scrollKey, t.scrollTop);
          }}
        >
          {active === "chats" ? <RelatedConversationsPanel list={related} /> : null}
          {active === "changes" ? <ChangesPanel /> : null}
          {active === "workspace" ? shell.target?.kind === "page" ? <LocalPage /> : <WorkspaceTree /> : null}
          {active === "open" ? <OpenFilesPanel /> : null}
          {active === "marks" ? <MarksPanel /> : null}
          {active === "records" ? (
            <RecordsPanel
              sessionId={conv.sessionId}
              sessionReady={conv.sessionReady}
              tabActive
            />
          ) : null}
          {active === "provenance" ? (
            <ProvenancePanel
              sessionId={conv.sessionId}
              sessionReady={conv.sessionReady}
              discovery={app.discovery}
              tabActive
            />
          ) : null}
        </div>
      </div>
      <div
        className="rail"
        ref={railRef}
        // A click on the collapsed strip's empty space opens the pane, as on the left.
        onClick={(event) => {
          if (!open && !(event.target as HTMLElement).closest("button")) shell.reopenRight();
        }}
      >
        {PRIMARY.map((key) => (
          <button
            key={key}
            className={active === key ? "on" : ""}
            data-tip={key === "chats" && attentionCount
              ? attentionCount === 1 ? t("1 conversation needs your attention")
                : t("{count} conversations need your attention", { count: attentionCount })
              : RAIL_META[key].title}
            onClick={() => shell.toggleRail(key)}
          >
            <i className={`ph ${RAIL_META[key].icon}${key === "chats" && relatedRunning ? " activity-shimmer" : ""}`} />
            {key === "chats" && attentionCount > 0 ? <span className="attention-count">{attentionCount}</span> : null}
            {key === "open" && shell.openedFiles.length > 0 ? <span className="attention-count">{shell.openedFiles.length}</span> : null}
          </button>
        ))}
        {advanced
          ? ADVANCED.map((key) => (
              <button
                key={key}
                className={active === key ? "on" : ""}
                data-tip={RAIL_META[key].title}
                onClick={() => shell.toggleRail(key)}
              >
                <i className={`ph ${RAIL_META[key].icon}`} />
              </button>
            ))
          : null}
        <SlideMark within={railRef} at={active} />
      </div>
      </PaneActionsHost.Provider>
    </aside>
  );
}
