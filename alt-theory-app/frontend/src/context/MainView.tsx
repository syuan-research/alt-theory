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
import { t } from "@/i18n";
import { notifyBackground } from "@/lib/notify";
import { discardDraft, NEW_DRAFT, updateDraft } from "@/lib/draft";
import { familyKeyOf } from "@/lib/sessionList";
import { chooseSlot, EMPTY_CENTER, opensNewDeskForDraft, type CenterState, type Place, type Slot } from "@/lib/workspaces";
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
   *  `newWorkspace` (Cmd/Ctrl+click, menu) always opens a new one. */
  openCatalogSession: (sessionId: string, options?: { newWorkspace?: boolean }) => boolean;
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
  forkCurrentSession: (purpose: "fork" | "side" | "ab-arm", seedPrompt?: string) => void;
  askAboutAlt: () => void;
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
        // The list shows tag and role (its run state is pushed): refresh
        // when they moved.
        const row = app.sessions.find((item) => item.sessionId === message.payload.sessionId);
        if (
          row &&
          (row.rolePresetSlug !== message.payload.rolePresetSlug ||
            JSON.stringify(row.studyTag ?? null) !== JSON.stringify(message.payload.studyTag ?? null))
        ) {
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

  // Workspaces: only the one on show is live; the others keep their
  // conversation and right pane until they come back on show.
  const [slots, setSlots] = useState<Slot[]>([{ id: 1, sessionId: null, pane: null }]);
  const [activeSlot, setActiveSlot] = useState(1);
  // What the right pane sent to this desk's center (lib/workspaces.ts CenterState).
  const [center, setCenter] = useState<CenterState>(EMPTY_CENTER);
  const nextSlot = useRef(2);
  const liveSessionId = conv.opening ?? sessionId;
  const placeOf = useCallback((id: string): Place | null => {
    const byId = new Map(app.sessions.map((item) => [item.sessionId, item]));
    const summary = byId.get(id);
    return summary ? { project: summary.workspacePrimaryDir ?? "", family: familyKeyOf(summary, byId) } : null;
  }, [app.sessions]);
  const leaveSlot = useCallback((savedCenter = center) => {
    const pane = shell.paneSnapshot();
    setSlots((current) => current.map((slot) => slot.id === activeSlot ? { ...slot, sessionId: liveSessionId, pane, center: savedCenter } : slot));
  }, [activeSlot, liveSessionId, center, shell.paneSnapshot]);
  const showSlot = useCallback((slot: Slot, target: string | null): boolean => {
    shell.restorePane(slot.pane);
    setActiveSlot(slot.id);
    setCenter(target === slot.sessionId ? slot.center ?? EMPTY_CENTER : EMPTY_CENTER);
    if (target) return conv.open(target);
    conv.startNew();
    return true;
  }, [conv, shell.restorePane]);

  const openCatalogSession = useCallback(
    (target: string, options?: { newWorkspace?: boolean }): boolean => {
      if (!target) return false;
      const summary = app.sessions.find((item) => item.sessionId === target);
      // A conversation still in its first turn has no file yet but is live
      // on the server, so it opens; an idle one without a file does not.
      if (summary && !summary.hasSessionFile && (summary.runStatus ?? "idle") === "idle") {
        conv.notify({ kind: "text", text: t("Conversation cannot be opened.") });
        return false;
      }
      const choice = chooseSlot(slots, activeSlot, liveSessionId, target, placeOf, app.autoWorkspace, Boolean(options?.newWorkspace));
      if (choice.kind === "here") {
        // Opening from the list ends what was sent to the center.
        setCenter(EMPTY_CENTER);
        // Re-clicking the open conversation still brings the center back.
        if (target === sessionId) { shell.layout.showCenter(); return false; }
        return conv.open(target);
      }
      leaveSlot();
      if (choice.kind === "switch") {
        const slot = slots.find((item) => item.id === choice.id)!;
        return showSlot(slot, target);
      }
      const slot: Slot = { id: nextSlot.current++, sessionId: target, pane: null };
      setSlots((current) => [...current, slot]);
      return showSlot(slot, target);
    },
    [app.sessions, app.autoWorkspace, conv, sessionId, liveSessionId, slots, activeSlot, placeOf, leaveSlot, showSlot, shell.layout.showCenter],
  );

  const addConversationDesk = useCallback((target: string) => {
    if (target === liveSessionId) return;
    const slot: Slot = { id: nextSlot.current++, sessionId: target, pane: null };
    setSlots((current) => {
      if (current.some((slot) => slot.id !== activeSlot && slot.sessionId === target)) return current;
      return [...current, slot];
    });
  }, [activeSlot, liveSessionId]);

  const switchWorkspace = useCallback((id: number) => {
    if (id === activeSlot) { shell.layout.showCenter(); return; }
    const slot = slots.find((item) => item.id === id);
    if (!slot) return;
    leaveSlot();
    showSlot(slot, slot.sessionId);
  }, [activeSlot, slots, leaveSlot, showSlot, shell.layout.showCenter]);

  const closeWorkspace = useCallback((id: number) => {
    if (slots.length < 2) return;
    const at = slots.findIndex((item) => item.id === id);
    if (id === activeSlot) {
      const next = slots[at + 1] ?? slots[at - 1];
      showSlot(next, next.sessionId);
    }
    setSlots((current) => current.filter((item) => item.id !== id));
  }, [activeSlot, slots, showSlot]);

  const workspaces = useMemo(
    () => slots.map((slot) => ({
      id: slot.id,
      sessionId: slot.id === activeSlot ? liveSessionId : slot.sessionId,
      active: slot.id === activeSlot,
      file: (slot.id === activeSlot ? center : slot.center ?? EMPTY_CENTER).file,
    })),
    [slots, activeSlot, liveSessionId, center],
  );

  // The center takes what the right pane sends it and keeps one step back
  // (owner 2026-11-27): a file covers the conversation until Back; a
  // conversation replaces it and Back reopens the one before.
  const toCenter = useCallback<MainViewValue["toCenter"]>((target) => {
    shell.layout.showCenter();
    if (target.kind === "file") {
      setCenter((current) => ({ ...current, file: target.file }));
      return;
    }
    if (target.sessionId === liveSessionId) {
      setCenter((current) => ({ ...current, file: null }));
      shell.closeTarget();
      return;
    }
    const desk = slots.find((slot) => slot.id !== activeSlot && slot.sessionId === target.sessionId);
    if (desk) {
      switchWorkspace(desk.id);
      return;
    }
    const from = liveSessionId;
    if (!conv.open(target.sessionId)) return;
    shell.closeTarget();
    setCenter({ file: null, back: from ? { from, to: target.sessionId } : null });
  }, [conv, liveSessionId, slots, activeSlot, switchWorkspace, shell.layout.showCenter, shell.closeTarget]);
  const centerBack = center.file ? liveSessionId : center.back && center.back.to === liveSessionId ? center.back.from : null;
  const backFromCenter = useCallback(() => {
    if (center.file) { setCenter((current) => ({ ...current, file: null })); return; }
    const back = center.back;
    setCenter(EMPTY_CENTER);
    if (!back || back.to !== liveSessionId) return;
    const desk = slots.find((slot) => slot.id !== activeSlot && slot.sessionId === back.from);
    if (desk) {
      leaveSlot(EMPTY_CENTER);
      showSlot(desk, back.from);
    } else {
      conv.open(back.from);
    }
  }, [center, conv, liveSessionId, slots, activeSlot, leaveSlot, showSlot]);

  const startNewSession = useCallback((projectDir = conv.workspacePrimaryDir ?? null) => {
    const openDesk = liveSessionId !== null && opensNewDeskForDraft(
      app.autoWorkspace,
      placeOf(liveSessionId)?.project ?? conv.workspacePrimaryDir ?? "",
      projectDir ?? "",
    );
    if (!conv.startNew()) return;
    conv.setDraftWorkspace(projectDir);
    setCenter(EMPTY_CENTER);
    if (!openDesk) return;

    leaveSlot();
    const slot: Slot = { id: nextSlot.current++, sessionId: null, pane: null };
    setSlots((current) => [...current, slot]);
    shell.restorePane(null);
    setActiveSlot(slot.id);
  }, [conv, liveSessionId, placeOf, app.autoWorkspace, leaveSlot, shell.restorePane]);

  const compactCurrentSession = useCallback(() => {
    if (!sessionId || conv.isRunning) return;
    conv.compact();
  }, [conv, sessionId]);

  const forkCurrentSession = useCallback(
    (purpose: "fork" | "side" | "ab-arm", seedPrompt?: string) => {
      if (!sessionId) return;
      // The child asks the question the user already typed, instead of
      // opening with "what can I help with?".
      conv.fork(purpose, seedPrompt?.trim() ? { text: seedPrompt.trim(), autoSend: true } : undefined);
    },
    [conv, sessionId],
  );

  const askAboutAlt = useCallback(() => {
    if (!conv.startNew()) return;
    updateDraft(NEW_DRAFT, (draft) => ({
      ...draft,
      text: draft.text.startsWith("/skill:at-alt-theory-help")
        ? draft.text
        : `/skill:at-alt-theory-help ${draft.text}`,
    }));
  }, [conv]);

  // Duplicate straight from the session list — no need to open the source
  // first. The server attaches to the copy, so the view follows it.
  const duplicateSession = useCallback((target: string) => {
    conv.duplicate(target);
  }, [conv]);

  const clearChildSeed = useCallback(() => setChildSeed(null), []);

  const setRelatedSessionListed = useCallback(
    async (target: string, listed: boolean) => {
      await setRelatedSessionListedRequest(target, listed);
      await app.refreshSessions();
    },
    [app],
  );

  const renameSession = useCallback(
    async (target: string, name: string) => {
      const alias = normalizeSessionAlias(name);
      try {
        await saveSessionAlias(target, alias);
        app.setSessionDisplayName(target, alias);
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
    [app, conv],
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
        // A workspace off show whose conversation is gone goes with it.
        setSlots((current) => current.filter((slot) => slot.id === activeSlot || !slot.sessionId || !deletedIds.includes(slot.sessionId)));
        // Nothing of a deleted conversation stays on show or comes back.
        shell.forgetConversations(deletedIds);
        await app.refreshSessions();
      } catch (err) {
        conv.notify({
          kind: "text",
          text: `Delete failed: ${err instanceof Error ? err.message : String(err)}`,
          warn: true,
        });
      }
    },
    [app, conv, sessionId, activeSlot, shell.forgetConversations],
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
      centerFile: center.file,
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
      center,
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
