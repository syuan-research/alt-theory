import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  deleteSession as deleteSessionRequest,
  deleteSessionFamily as deleteSessionFamilyRequest,
  normalizeSessionAlias,
  setRelatedSessionListed as setRelatedSessionListedRequest,
  saveSessionAlias,
} from "@/api/sessions";
import type { ServerMessage } from "@/api/types";
import { useApp, type SessionAlert } from "@/context/AppProvider";
import { alertsFor, type ActivityChange } from "@/lib/listActivity";
import { ConversationScope } from "@/context/ConversationContext";
import { useShell } from "@/context/ShellContext";
import { useConversation, type Conversation } from "@/hooks/useConversation";
import { onOpenTarget, takeOpenTarget, type OpenConversationTarget } from "@/lib/native";
import { t } from "@/i18n";
import { notifyBackground } from "@/lib/notify";
import { discardDraft, NEW_DRAFT, updateDraft } from "@/lib/draft";
import { activeDesk, chooseSlot, opensNewDeskForDraft, type Place } from "@/lib/workspaces";
import type { OpenFile } from "@/lib/viewTarget";

/**
 * The main view: which conversation the center shows, and what follows from
 * that — its navigation (open, new, branch, copy, delete), the list
 * highlight, the right-pane seeds, and the list's attention marks. The
 * conversation itself is a plain useConversation, bound to the subtree.
 */
export interface MainViewValue {
  conversation: Conversation;
  /** The list highlight: the conversation being opened, else the one shown. */
  selectedCatalogSessionId: string | null;
  /** Conversations that changed state while you were looking elsewhere. */
  sessionAlerts: Record<string, SessionAlert>;
  markSessionRead: (sessionId: string) => void;
  /** False when nothing was sent (same session, cannot open, socket down).
   *  The auto-workspace setting decides which workspace it opens in;
   *  `newWorkspace` (Cmd/Ctrl+click, menu) always opens a new one;
   *  `row` queues a scroll-to-row jump once that session is on show. */
  openCatalogSession: (sessionId: string, options?: { newWorkspace?: boolean; row?: string }) => boolean;
  addConversationDesk: (sessionId: string) => void;
  /** The workspaces (lib/workspaces.ts); the list shows them once there are two. */
  workspaces: Array<{ id: number; sessionId: string | null; active: boolean; file: OpenFile | null }>;
  /** A file shown in the center over the conversation (owner 2026-11-27). */
  centerFile: OpenFile | null;
  /** Where the center's one step back goes: the conversation under a file, or the one shown before. */
  centerBack: string | null;
  /** Send a conversation or a file from the right pane to the center of this desk. */
  toCenter: (target: { kind: "conversation"; sessionId: string } | { kind: "file"; file: OpenFile }) => void;
  backFromCenter: () => void;
  switchWorkspace: (id: number) => void;
  closeWorkspace: (id: number) => void;
  startNewSession: (projectDir?: string | null) => void;
  compactCurrentSession: () => void;
  forkCurrentSession: (purpose: "fork" | "side", seedPrompt?: string) => void;
  askAboutAlt: (question?: string) => void;
  duplicateSession: (sessionId: string) => void;
  /** Draft for a just-created child; helper sends immediately, compare waits. */
  childSeed: { sessionId: string; text: string; autoSend: boolean } | null;
  /** A child pane's created conversation starts from its seed the same way. */
  seedChild: (seed: { sessionId: string; text: string; autoSend: boolean }) => void;
  clearChildSeed: () => void;
  setRelatedSessionListed: (sessionId: string, listed: boolean) => Promise<void>;
  renameSession: (sessionId: string, name: string) => Promise<boolean>;
  deleteSession: (sessionId: string) => void;
  deleteSessionFamily: (sessionId: string) => void;
}

const MainViewContext = createContext<MainViewValue | null>(null);

export function MainViewProvider({ children }: { children: ReactNode }) {
  const app = useApp();
  // Conversation events that open a side conversation go straight to the
  // navigation owner (ShellProvider is outside this provider).
  const shell = useShell();
  const [childSeed, setChildSeed] = useState<MainViewValue["childSeed"]>(null);
  const [sessionAlerts, setSessionAlerts] = useState<Record<string, SessionAlert>>({});

  const onMessageRef = useRef<(message: ServerMessage) => void>(() => {});
  const { conversation: conv, parts } = useConversation({
    sessionId: null,
    enabled: !app.loading,
    onMessage: (message) => onMessageRef.current(message),
  });
  const sessionId = conv.sessionId;
  const { resetSubagentDispatches } = app;
  useEffect(() => {
    if (!conv.wsConnected) resetSubagentDispatches();
  }, [conv.wsConnected, resetSubagentDispatches]);

  // The list highlight follows what the user opened or created, nothing
  // else: a fresh app shows none (owner 2026-09-24); an open in flight shows
  // its target, a refused open falls back to what is shown.
  const selectedCatalogSessionId = conv.opening ?? sessionId;

  // The seed of a created conversation rides on the request that creates
  // it; a refused or lost request takes its seed with it.
  const creatingSeed = () =>
    conv.requests.find(
      (request) =>
        request.status === "sent" &&
        request.seed &&
        (request.message.type === "fork_session" ||
          request.message.type === "create_related_session" ||
          request.message.type === "prepare_branch_revision"),
    )?.seed;

  onMessageRef.current = (message) => {
    switch (message.type) {
      case "session_opened": {
        if (!sessionId && message.payload.sessionId) {
          app.transferPreset(NEW_DRAFT, message.payload.sessionId);
        }
        void app.refreshSessions();
        break;
      }
      case "session_draft":
        void app.refreshSessions();
        break;
      case "activity_snapshot":
      case "session_activity":
        raiseAlerts(app.applyActivity(message));
        break;
      case "session_updated": {
        // Run state is pushed separately. Refresh when the list row changes role.
        const row = app.sessionIndex.byId.get(message.payload.sessionId);
        const rowRoleFile = row?.rolePresetFile?.displayName ?? null;
        const nextRoleFile = message.payload.rolePresetFile?.displayName ?? null;
        if (row && (row.rolePresetSlug !== message.payload.rolePresetSlug || rowRoleFile !== nextRoleFile)) {
          void app.refreshSessions();
        }
        break;
      }
      case "related_session_created":
        // A spawned subagent never opens the rail (owner 2026-09-18); the
        // Related row is its feedback, and seeds belong to user creations.
        if (message.payload.purpose !== "subagent") {
          shell.openTarget({ kind: "conversation", sessionId: message.payload.sessionId });
          const seed = creatingSeed();
          if (seed) setChildSeed({ sessionId: message.payload.sessionId, ...seed });
        }
        break;
      case "branch_created":
        // Main conversation stays in the center; the branch opens on the right.
        shell.openTarget({ kind: "conversation", sessionId: message.payload.sessionId });
        {
          const seed = creatingSeed();
          if (seed) setChildSeed({ sessionId: message.payload.sessionId, ...seed });
        }
        break;
      default:
        break;
    }
  };

  // Unseen failures survive idle snapshots; approval ends when no longer pending.
  const raiseAlerts = (changes: ActivityChange[]) => {
    // An open conversation can still finish while the app is in the background.
    for (const [id, alert] of Object.entries(alertsFor(changes, null))) {
      const name = app.sessionDisplayNames[id]?.alias || t("A conversation");
      if (alert === "done") notifyBackground(t("Work finished"), t("{name} finished its turn.", { name }));
      else if (alert === "failed") notifyBackground(t("Work stopped"), t("{name} ran into an error.", { name }));
      else notifyBackground(t("Waiting for you"), t("{name} needs your approval.", { name }));
    }
    const raised: Record<string, SessionAlert> = alertsFor(changes, sessionId);
    setSessionAlerts((prev) => {
      const next = { ...prev };
      for (const { sessionId: id, now } of changes) {
        if (now !== "idle" || next[id] !== "failed") delete next[id];
      }
      return { ...next, ...raised };
    });
  };

  const markSessionRead = useCallback((id: string) => {
    setSessionAlerts((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  // Reading clears the completion mark, not the conversation's live state.
  useEffect(() => {
    if (sessionId) markSessionRead(sessionId);
  }, [sessionId]);

  // Desks (lib/workspaces): owned by ShellContext's pure reducer; MainView
  // syncs the live center conversation with the active desk.
  const { deskState, dispatchDesk } = shell;
  const currentDesk = activeDesk(deskState);
  const liveSessionId = conv.opening ?? sessionId;
  useEffect(() => {
    dispatchDesk({ type: "syncActiveSession", sessionId: liveSessionId });
  }, [liveSessionId, dispatchDesk]);

  const placeOf = useCallback((id: string): Place | null => {
    const summary = app.sessionIndex.byId.get(id);
    return summary ? { project: summary.workspacePrimaryDir ?? "", family: app.sessionIndex.familyKeyOf(summary) } : null;
  }, [app.sessionIndex]);

  const openCatalogSession = useCallback(
    (target: string, options?: { newWorkspace?: boolean; row?: string }): boolean => {
      if (!target) return false;
      const summary = app.sessionIndex.byId.get(target);
      // A conversation still in its first turn has no file yet but is live
      // on the server, so it opens; an idle one without a file does not.
      if (summary && !summary.hasSessionFile && (summary.runStatus ?? "idle") === "idle") {
        conv.notify({ kind: "text", text: t("Conversation cannot be opened.") });
        return false;
      }
      const choice = chooseSlot(
        deskState.desks,
        deskState.activeId,
        liveSessionId,
        target,
        placeOf,
        app.autoWorkspace,
        Boolean(options?.newWorkspace),
      );
      if (choice.kind === "here" && target === sessionId) {
        // Opening from the list (or jumping to a row) ends any center file overlay.
        dispatchDesk({ type: "openSession", target, choice, row: options?.row });
        shell.layout.showCenter();
        return false;
      }
      if (!conv.open(target)) return false;
      dispatchDesk({ type: "openSession", target, choice, row: options?.row });
      return true;
    },
    [app.sessionIndex, app.autoWorkspace, conv, sessionId, liveSessionId, deskState.desks, deskState.activeId, placeOf, dispatchDesk, shell.layout.showCenter],
  );

  // A conversation requested from outside (CLI open, protocol link): read
  // once at launch and listen while running; open it once the socket and
  // catalog are ready, with an optional scroll-to-row jump.
  const [openRequest, setOpenRequest] = useState<OpenConversationTarget | null>(null);
  useEffect(() => {
    let disposed = false;
    void takeOpenTarget().then((target) => {
      if (!disposed && target?.sessionId) setOpenRequest(target);
    }).catch(() => undefined);
    const off = onOpenTarget((target) => {
      if (target?.sessionId) setOpenRequest(target);
    });
    return () => { disposed = true; off(); };
  }, []);
  useEffect(() => {
    if (!openRequest || app.loading || !conv.wsConnected) return;
    const { sessionId: target, row } = openRequest;
    setOpenRequest(null);
    openCatalogSession(target, row ? { row } : undefined);
  }, [openRequest, app.loading, conv.wsConnected, openCatalogSession]);

  const addConversationDesk = useCallback((target: string) => {
    if (target === liveSessionId) return;
    dispatchDesk({ type: "addDesk", sessionId: target });
  }, [liveSessionId, dispatchDesk]);

  const switchWorkspace = useCallback((id: number) => {
    if (id === deskState.activeId) { shell.layout.showCenter(); return; }
    const slot = deskState.desks.find((item) => item.id === id);
    if (!slot) return;
    if (slot.sessionId) {
      if (!conv.open(slot.sessionId)) return;
    } else if (!conv.startNew()) {
      return;
    }
    dispatchDesk({ type: "switchDesk", id });
  }, [deskState.activeId, deskState.desks, conv, dispatchDesk, shell.layout.showCenter]);

  const closeWorkspace = useCallback((id: number) => {
    if (deskState.desks.length < 2) return;
    const at = deskState.desks.findIndex((item) => item.id === id);
    if (at < 0) return;
    if (id === deskState.activeId) {
      const next = deskState.desks[at + 1] ?? deskState.desks[at - 1];
      if (next.sessionId) conv.open(next.sessionId);
      else conv.startNew();
    }
    dispatchDesk({ type: "closeDesk", id });
  }, [deskState.activeId, deskState.desks, conv, dispatchDesk]);

  const workspaces = useMemo(
    () => deskState.desks.map((desk) => ({
      id: desk.id,
      sessionId: desk.id === deskState.activeId ? liveSessionId : desk.sessionId,
      active: desk.id === deskState.activeId,
      file: desk.center.file,
    })),
    [deskState.desks, deskState.activeId, liveSessionId],
  );

  // The center takes what the right pane sends it and keeps one step back
  // (owner 2026-11-27): a file covers the conversation until Back; a
  // conversation replaces it and Back reopens the one before.
  const toCenter = useCallback<MainViewValue["toCenter"]>((target) => {
    shell.layout.showCenter();
    if (target.kind === "file") {
      dispatchDesk({ type: "toCenter", target });
      return;
    }
    if (target.sessionId === liveSessionId) {
      dispatchDesk({ type: "toCenter", target });
      return;
    }
    const existing = deskState.desks.find((desk) => desk.id !== deskState.activeId && desk.sessionId === target.sessionId);
    if (existing) {
      switchWorkspace(existing.id);
      return;
    }
    if (!conv.open(target.sessionId)) return;
    dispatchDesk({ type: "toCenter", target });
  }, [conv, liveSessionId, deskState.desks, deskState.activeId, switchWorkspace, dispatchDesk, shell.layout.showCenter]);

  const centerFile = currentDesk.center.file;
  const centerBack = centerFile
    ? liveSessionId
    : currentDesk.center.back && currentDesk.center.back.to === liveSessionId
      ? currentDesk.center.back.from
      : null;

  const backFromCenter = useCallback(() => {
    if (currentDesk.center.file) {
      dispatchDesk({ type: "backFromCenter" });
      return;
    }
    const back = currentDesk.center.back;
    if (!back || back.to !== liveSessionId) {
      dispatchDesk({ type: "backFromCenter" });
      return;
    }
    if (!conv.open(back.from)) return;
    dispatchDesk({ type: "backFromCenter" });
  }, [currentDesk.center, conv, liveSessionId, dispatchDesk]);

  const startNewSession = useCallback((projectDir = conv.workspacePrimaryDir ?? null) => {
    const openDesk = liveSessionId !== null && opensNewDeskForDraft(
      app.autoWorkspace,
      placeOf(liveSessionId)?.project ?? conv.workspacePrimaryDir ?? "",
      projectDir ?? "",
    );
    if (!conv.startNew()) return;
    conv.setDraftWorkspace(projectDir);
    dispatchDesk({ type: "startNew", openNewDesk: openDesk });
  }, [conv, liveSessionId, placeOf, app.autoWorkspace, dispatchDesk]);

  const compactCurrentSession = useCallback(() => {
    if (!sessionId || conv.isRunning) return;
    conv.compact();
  }, [conv, sessionId]);

  const forkCurrentSession = useCallback(
    (purpose: "fork" | "side", seedPrompt?: string) => {
      if (!sessionId) return;
      // The child asks the question the user already typed, instead of
      // opening with "what can I help with?".
      conv.fork(purpose, seedPrompt?.trim() ? { text: seedPrompt.trim(), autoSend: true } : undefined);
    },
    [conv, sessionId],
  );

  const askAboutAlt = useCallback((question?: string) => {
    if (!conv.startNew()) return;
    dispatchDesk({ type: "clearCenter" });
    const topic = question?.trim();
    updateDraft(NEW_DRAFT, (draft) => ({
      ...draft,
      text: topic
        ? `/skill:at-alt-theory-help ${topic}`
        : draft.text.startsWith("/skill:at-alt-theory-help")
          ? draft.text
          : `/skill:at-alt-theory-help ${draft.text}`,
    }));
  }, [conv, dispatchDesk]);

  // Duplicate straight from the session list — no need to open the source
  // first. The server attaches to the copy, so the view follows it.
  const duplicateSession = useCallback((target: string) => {
    if (!conv.duplicate(target)) return;
    dispatchDesk({ type: "clearCenter" });
  }, [conv, dispatchDesk]);

  const clearChildSeed = useCallback(() => setChildSeed(null), []);

  const { refreshSessions, setSessionDisplayName } = app;
  const setRelatedSessionListed = useCallback(
    async (target: string, listed: boolean) => {
      await setRelatedSessionListedRequest(target, listed);
      await refreshSessions();
    },
    [refreshSessions],
  );

  const renameSession = useCallback(
    async (target: string, name: string) => {
      const alias = normalizeSessionAlias(name);
      try {
        await saveSessionAlias(target, alias);
        setSessionDisplayName(target, alias);
        return true;
      } catch (err) {
        conv.notify({
          kind: "text",
          text: `Rename failed: ${err instanceof Error ? err.message : String(err)}`,
          warn: true,
        });
        return false;
      }
    },
    [setSessionDisplayName, conv],
  );

  const deleteSessions = useCallback(
    async (target: string, wholeFamily: boolean) => {
      try {
        const deletedIds = wholeFamily
          ? await deleteSessionFamilyRequest(target)
          : (await deleteSessionRequest(target), [target]);
        // A deleted conversation takes its draft with it.
        deletedIds.forEach(discardDraft);
        if (sessionId && deletedIds.includes(sessionId)) conv.startNew();
        // Scrubs active and inactive desks (pane, center, session, row jump) atomically.
        shell.forgetConversations(deletedIds);
        await refreshSessions();
      } catch (err) {
        conv.notify({
          kind: "text",
          text: `Delete failed: ${err instanceof Error ? err.message : String(err)}`,
          warn: true,
        });
      }
    },
    [refreshSessions, conv, sessionId, shell.forgetConversations],
  );

  const value = useMemo<MainViewValue>(
    () => ({
      conversation: conv,
      selectedCatalogSessionId,
      sessionAlerts,
      markSessionRead,
      openCatalogSession,
      addConversationDesk,
      workspaces,
      centerFile,
      centerBack,
      toCenter,
      backFromCenter,
      switchWorkspace,
      closeWorkspace,
      startNewSession,
      compactCurrentSession,
      forkCurrentSession,
      askAboutAlt,
      duplicateSession,
      childSeed,
      seedChild: setChildSeed,
      clearChildSeed,
      setRelatedSessionListed,
      renameSession,
      deleteSession: (target) => void deleteSessions(target, false),
      deleteSessionFamily: (target) => void deleteSessions(target, true),
    }),
    [
      conv,
      selectedCatalogSessionId,
      sessionAlerts,
      markSessionRead,
      openCatalogSession,
      addConversationDesk,
      workspaces,
      centerFile,
      centerBack,
      toCenter,
      backFromCenter,
      switchWorkspace,
      closeWorkspace,
      startNewSession,
      compactCurrentSession,
      forkCurrentSession,
      askAboutAlt,
      duplicateSession,
      childSeed,
      clearChildSeed,
      setRelatedSessionListed,
      renameSession,
      deleteSessions,
    ],
  );

  return (
    <MainViewContext.Provider value={value}>
      <ConversationScope conversation={conv} parts={parts}>
        {children}
      </ConversationScope>
    </MainViewContext.Provider>
  );
}

export function useMainView(): MainViewValue {
  const value = useContext(MainViewContext);
  if (!value) throw new Error("useMainView must be used within MainViewProvider");
  return value;
}
