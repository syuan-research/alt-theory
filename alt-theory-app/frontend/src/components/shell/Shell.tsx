import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { useApp } from "@/context/AppProvider";
import { useShell } from "@/context/ShellContext";
import { useMainView } from "@/context/MainView";
import { LEFT_PANE, RIGHT_PANE } from "@/lib/pane-layout";
import { t } from "@/i18n";
import { applyTitlebarVar, getViewSize } from "@/lib/native";
import { LeftNav } from "@/components/shell/LeftNav";
import { ConversationPanel } from "@/components/shell/ConversationPanel";
import { InspectorPanel } from "@/components/shell/InspectorPanel";
import { SettingsView } from "@/components/shell/SettingsView";
import { ConversationFilesPage } from "@/components/shell/ConversationFilesPage";

import { ExternalAiSetupDialog } from "@/components/shell/ExternalAiSetupDialog";
import { VersionsDialog } from "@/components/shell/VersionsDialog";
import { ApprovalNotice } from "@/components/shell/ApprovalNotice";
import { SessionImportDialog } from "@/components/shell/SessionImportDialog";
import { FindBar } from "@/components/shell/FindBar";
import { PromptQuickSavePopover } from "@/components/conversation/PromptQuickSavePopover";

type PaneSide = "left" | "right";

export function Shell() {
  const app = useApp();
  const shell = useShell();
  const main = useMainView();
  const [noticeHost, setNoticeHost] = useState<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const latest = useRef(shell);
  // The left rail fades in only when the user opens it, not when the app starts.
  const leftWasCollapsed = useRef(false);
  if (shell.leftCollapsed) leftWasCollapsed.current = true;
  latest.current = shell;
  const dragCleanup = useRef<(() => void) | null>(null);
  const { state: layout, geometry, measure } = shell.layout;

  const { showCenter, setLeftCollapsed } = shell.layout;
  useEffect(() => () => dragCleanup.current?.(), []);
  // Whatever the left column opens shows in the center: a new conversation,
  // surface, settings tab, or Assets category closes the left float and leaves right full.
  useLayoutEffect(() => { showCenter(); }, [main.conversation.sessionId, shell.surface, shell.settingsPanel, shell.assetsCategory, showCenter]);
  useEffect(() => {
    if (!geometry.leftFloat) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest("aside.left")) setLeftCollapsed(true);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing) {
        event.preventDefault();
        setLeftCollapsed(true);
      }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [geometry.leftFloat, setLeftCollapsed]);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const update = () => measure(root.getBoundingClientRect().width);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(root);
    return () => observer.disconnect();
  }, [app.loading, shell.surface, measure]);

  const beginResize = (side: PaneSide, event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    if (side === "right" ? geometry.rightFull : layout.narrow) return;
    dragCleanup.current?.();
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    // Keep the drag in this document when the pointer crosses an HTML preview iframe.
    handle.setPointerCapture(pointerId);
    let lastX = event.clientX;
    const pane = side === "left" ? LEFT_PANE : RIGHT_PANE;
    let collapsed = side === "left" ? shell.leftCollapsed : !shell.rightPanel;
    let gesture = side === "left" ? geometry.left : geometry.right;
    let changed = false;
    let pendingWidth: number | null = null;
    let rafId: number | null = null;
    const cssVar = side === "left" ? "--left-width" : "--right-width";
    const applyDomWidth = (width: number) => {
      const root = rootRef.current;
      if (!root) return;
      root.style.setProperty(cssVar, `${width}px`);
      if (side === "left") root.classList.toggle("leftNarrow", width <= 240);
    };
    const flushFrame = () => {
      rafId = null;
      if (pendingWidth !== null) applyDomWidth(pendingWidth);
    };
    document.body.classList.add("resizing-pane");

    const move = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      if ((moveEvent.buttons & 1) === 0) { end(moveEvent); return; }
      const current = latest.current;
      if (current.layout.geometry.rightFull) { cancel(); return; }
      const delta = moveEvent.clientX - lastX;
      lastX = moveEvent.clientX;
      gesture += side === "left" ? delta : -delta;
      const nextCollapsed = gesture < pane.min / 2;
      if (nextCollapsed !== collapsed) {
        if (side === "left") current.setLeftCollapsed(nextCollapsed);
        else if (nextCollapsed) current.closeRight();
        else current.reopenRight();
        collapsed = nextCollapsed;
        gesture = collapsed ? (side === "left" ? LEFT_PANE.collapsed : 0) : pane.min;
        if (collapsed) pendingWidth = null;
      }
      if (!collapsed) {
        const actual = current.layout.geometry;
        const max = side === "left" ? actual.leftMax : actual.rightMax;
        if (max < pane.min) return;
        // Discard upper-bound overshoot, so reversing the pointer moves immediately.
        gesture = Math.min(max, gesture);
        const next = Math.max(pane.min, gesture);
        changed ||= next !== (side === "left" ? actual.left : actual.right);
        pendingWidth = next;
        if (rafId === null) rafId = window.requestAnimationFrame(flushFrame);
      } else {
        gesture = Math.max(0, gesture);
      }
    };
    const cleanup = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", cancelPointer);
      window.removeEventListener("blur", cancel);
      handle.removeEventListener("lostpointercapture", cancelPointer);
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      document.body.classList.remove("resizing-pane");
      window.dispatchEvent(new Event("alt-pane-resize-end"));
      dragCleanup.current = null;
    };
    const cancel = () => {
      cleanup();
      const actual = latest.current.layout.geometry;
      applyDomWidth(side === "left" ? actual.left : actual.right);
    };
    const cancelPointer = (pointerEvent: PointerEvent) => {
      if (pointerEvent.pointerId === pointerId) cancel();
    };
    const end = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      cleanup();
      if (pendingWidth !== null && !collapsed) {
        applyDomWidth(pendingWidth);
        latest.current.layout.setWidth(side, pendingWidth, side === "left");
      } else if (changed) {
        latest.current.layout.commitWidth(side);
      }
    };

    dragCleanup.current = cleanup;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", cancelPointer);
    window.addEventListener("blur", cancel, { once: true });
    handle.addEventListener("lostpointercapture", cancelPointer);
  };

  const resizeKey = (side: PaneSide, key: string) => {
    if (key !== "ArrowLeft" && key !== "ArrowRight") return;
    if (side === "left" && shell.leftCollapsed) {
      if (key === "ArrowRight") shell.setLeftCollapsed(false);
      return;
    }
    if (side === "right" && !shell.rightPanel) {
      if (key === "ArrowLeft") shell.reopenRight();
      return;
    }
    // Left handle: ArrowRight grows left. Right handle sits on the panel's left
    // edge, so ArrowLeft grows the right pane and ArrowRight shrinks it.
    if (side === "left") {
      const direction = key === "ArrowRight" ? 16 : -16;
      shell.layout.setWidth("left", geometry.left + direction, true);
    } else {
      const delta = key === "ArrowLeft" ? 16 : -16;
      shell.layout.setWidth("right", geometry.right + delta, true);
    }
  };

  // Reserve the right height for the OS overlay-button band at any zoom level.
  useEffect(() => {
    void getViewSize().then(applyTitlebarVar);
  }, []);

  if (app.loading) {
    return (
      <div className="app-root" style={{ alignItems: "center", justifyContent: "center" }}>
        <div className="rp-empty">{t("Loading app state…")}</div>
      </div>
    );
  }

  const rootClass = [
    "app-root",
    shell.leftCollapsed ? "leftCol" : "",
    !shell.leftCollapsed && leftWasCollapsed.current ? "leftOpened" : "",
    (geometry.leftFloat ? layout.leftWidth : geometry.left) <= 240 ? "leftNarrow" : "",
    geometry.leftFloat ? "leftFloat" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const centerVisible = shell.surface === "app" && !geometry.rightFull;
  const notices = (
    <div className="global-notice-stack" ref={setNoticeHost}>
      <ApprovalNotice />
    </div>
  );

  return (
    <div
      className={rootClass}
      ref={rootRef}
      data-right-full={geometry.rightFull || undefined}
      style={
        {
          "--left-width": `${geometry.left}px`,
          "--left-float-width": `${layout.leftWidth}px`,
          "--right-width": `${geometry.right}px`,
          "--right-rail-width": `${geometry.rail}px`,
          visibility: layout.width > 0 ? undefined : "hidden",
        } as CSSProperties
      }
    >

      <ExternalAiSetupDialog />
      <VersionsDialog />
      <PromptQuickSavePopover />
      <FindBar />
      {!centerVisible && (
        <div className="global-notice-fallback" style={{ insetInlineStart: geometry.left }}>{notices}</div>
      )}
      <SessionImportDialog open={shell.importOpen} onClose={() => shell.setImportOpen(false)} noticeHost={noticeHost} />
      <LeftNav />
      <div
        className="pane-resizer"
        hidden={layout.narrow || geometry.rightFull}
        role="separator"
        aria-label={t("Resize conversation list")}
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={geometry.leftMax}
        aria-valuenow={shell.leftCollapsed ? 0 : geometry.left}
        tabIndex={0}
        onPointerDown={(event) => beginResize("left", event)}
        onDoubleClick={() => shell.leftCollapsed && shell.setLeftCollapsed(false)}
        onKeyDown={(event) => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") event.preventDefault(); resizeKey("left", event.key); }}
      />
      {shell.surface === "settings" ? (
        <SettingsView />
      ) : shell.surface === "files" ? (
        <ConversationFilesPage />
      ) : null}
      {/* The conversation subtree stays mounted while Settings or Conversation files is
          open — hidden, not unmounted — so the composer draft, DOM editing
          state, and browser undo survive the round trip (v1.4.7). */}
      <div
        className="cols a2cols"
        hidden={shell.surface !== "app"}
      >
        <ConversationPanel notices={centerVisible ? notices : null} />
        <div
          className="pane-resizer"
          hidden={geometry.rightFull}
          role="separator"
          aria-label={t("Resize files and details panel")}
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={geometry.rightMax}
          aria-valuenow={shell.rightPanel ? geometry.right : 0}
          tabIndex={0}
          onPointerDown={(event) => beginResize("right", event)}
          onDoubleClick={() => !shell.rightPanel && shell.reopenRight()}
          onKeyDown={(event) => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") event.preventDefault(); resizeKey("right", event.key); }}
        />
        <InspectorPanel />
      </div>
    </div>
  );
}
