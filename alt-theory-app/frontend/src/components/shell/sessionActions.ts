import { useCallback } from "react";
import {
  fetchSessionDetail,
  promoteToMainline,
  stopAgents,
} from "@/api/sessions";
import type { SessionSummary } from "@/api/types";
import type { ContextMenuItem } from "@/components/shell/ContextMenu";
import { useApp } from "@/context/AppProvider";
import { useMainView } from "@/context/MainView";
import { useShell } from "@/context/ShellContext";
import { t } from "@/i18n";
import { copyText } from "@/lib/clipboard";
import { locateInList } from "@/lib/listLocate";
import { isListMember } from "@/lib/listMember";
import { addLabMaterials, createLabExperiment, listLabExperiments } from "@/api/lab";
import { conversationLink, hasConversationLink, openLabWindow, revealPath } from "@/lib/native";
import { sessionTitle, type SessionIndex } from "@/lib/sessionList";
import {
  downloadMarkdown,
  markdownFileName,
  sessionTranscriptToMarkdown,
} from "@/lib/sessionMarkdown";

export type SessionActionSurface = "list" | "related" | "reference";

function copyConversationLink(sessionId: string, row?: string): void {
  void conversationLink(sessionId, row)
    .then((url) => { if (url) return copyText(url); return false; })
    .catch((error) => window.alert(error instanceof Error ? error.message : String(error)));
}

export function isSessionRunning(session: Pick<SessionSummary, "runStatus"> | null | undefined): boolean {
  return session?.runStatus === "running" || session?.runStatus === "awaiting-approval";
}

export interface StopCapabilities {
  canStopCurrent: boolean;
  canStopFamily: boolean;
  canStopAll: boolean;
}

/**
 * Pure run-state gating for scoped agent stops.
 * - `current`: the target session itself is active (`running` or `awaiting-approval`).
 * - `family`: at least one subagent in the session's family is active.
 * - `all`: any session in the app is active (context menu only shows "Stop all"
 *   when `current` is active so idle sessions never show spurious stop actions).
 */
export function stopCapabilities(
  session: SessionSummary | null | undefined,
  sessionIndex: SessionIndex,
  allSessions: readonly SessionSummary[],
): StopCapabilities {
  const canStopCurrent = isSessionRunning(session);
  const canStopFamily = session
    ? sessionIndex
        .familyMembersOf(session)
        .some((member) => member.forkedFrom?.purpose === "subagent" && isSessionRunning(member))
    : false;
  const canStopAll = allSessions.some((item) => isSessionRunning(item));
  return { canStopCurrent, canStopFamily, canStopAll };
}

export function stopAgentsAction(scope: Parameters<typeof stopAgents>[0], sessionId?: string): void {
  void stopAgents(scope, sessionId).catch((error: Error) => {
    window.alert(t("Could not stop agents: {error}", { error: error.message }));
  });
}

async function fetchSessionRoot(sessionId: string): Promise<string> {
  const detail = await fetchSessionDetail(sessionId);
  if (!detail.sessionRoot) throw new Error(t("Session folder is available in the desktop app."));
  return detail.sessionRoot;
}

export interface SessionMenuOptions {
  surface: SessionActionSurface;
  /** Open conversation (e.g. "Open on a new desk"); falls back to `main.openCatalogSession`. */
  onOpen?: (id: string, newWorkspace?: boolean) => void;
  /** Enter inline rename mode for this session in the calling surface. */
  onRename?: (session: SessionSummary, currentName: string) => void;
}

/**
 * Deep conversation-action module shared by the left list, right Related rail,
 * and inline transcript agent references. Actions, labels, confirmations, and
 * run-state gating live in one place; surfaces differ only in explicit,
 * context-bound options (`surface`, `onRename`).
 */
export function useSessionActions() {
  const app = useApp();
  const main = useMainView();
  const shell = useShell();

  const stopItemsFor = useCallback(
    (sessionId: string, session?: SessionSummary | null): ContextMenuItem[] => {
      if (!session) return [];
      const caps = stopCapabilities(session, app.sessionIndex, app.sessions);
      const items: ContextMenuItem[] = [];
      if (caps.canStopCurrent) {
        items.push({
          label: t("Stop this agent"),
          icon: "ph-stop",
          onSelect: () => stopAgentsAction("current", sessionId),
        });
      }
      if (caps.canStopFamily) {
        items.push({
          label: t("Stop all subagents in this family"),
          icon: "ph-stop",
          onSelect: () => stopAgentsAction("family", sessionId),
        });
      }
      if (caps.canStopCurrent) {
        items.push({
          label: t("Stop all agents"),
          icon: "ph-stop",
          onSelect: () => stopAgentsAction("all"),
        });
      }
      if (items.length > 0) {
        items[items.length - 1].separatorAfter = true;
      }
      return items;
    },
    [app.sessionIndex, app.sessions],
  );

  const buildMenu = useCallback(
    (sessionOrId: SessionSummary | string, options: SessionMenuOptions): ContextMenuItem[] => {
      const sessionId = typeof sessionOrId === "string" ? sessionOrId : sessionOrId.sessionId;
      const session = typeof sessionOrId === "string"
        ? app.sessionIndex.byId.get(sessionId) ?? null
        : sessionOrId;
      const openSession = options.onOpen ?? ((id: string, newWorkspace?: boolean) => {
        shell.openApp();
        main.openCatalogSession(id, { newWorkspace });
      });

      // Transcript reference to a session not in the loaded catalog: keep
      // stops, locate, and copy ID available.
      if (!session) {
        return [
          ...stopItemsFor(sessionId, null),
          ...(options.surface !== "list" ? [{
            label: t("Find in list"),
            icon: "ph-magnifying-glass",
            onSelect: () => { shell.openApp(); locateInList(sessionId); },
          }] : []),
          {
            label: t("Copy Session ID"),
            icon: "ph-link-simple",
            onSelect: () => void copyText(sessionId),
          },
          ...(hasConversationLink() ? [{
            label: t("Copy link"),
            icon: "ph-link",
            onSelect: () => copyConversationLink(sessionId),
          }] : []),
        ];
      }

      const title = sessionTitle(session, app.sessionDisplayNames, app.sessions);
      const pinned = app.pinnedSessions.includes(session.sessionId);
      const familyCount = app.sessionIndex.livingFamilyCountOf(session);
      const externalRoot = session.externalOrigin && !session.forkedFrom;
      const background = externalRoot && session.externalOrigin?.listVisibility === "background";
      const canShowInList = background || !isListMember(session);
      const canHideFromList = Boolean(
        externalRoot || (session.forkedFrom && session.forkedFrom.purpose !== "fork" && isListMember(session)),
      );

      const copyFolder = () => void fetchSessionRoot(session.sessionId)
        .then(copyText)
        .catch((error) => window.alert(error instanceof Error ? error.message : String(error)));
      const openFolder = () => void fetchSessionRoot(session.sessionId)
        .then(revealPath)
        .catch((error) => window.alert(error instanceof Error ? error.message : String(error)));
      const exportMarkdown = () => void fetchSessionDetail(session.sessionId)
        .then((detail) => downloadMarkdown(
          markdownFileName(title),
          sessionTranscriptToMarkdown(title, detail.transcript ?? []),
        ))
        .catch((error) => window.alert(error instanceof Error ? error.message : String(error)));
      const promote = () => void promoteToMainline(session.sessionId)
        .then(() => app.refreshSessions())
        .catch((error) => window.alert(error instanceof Error ? error.message : String(error)));
      const remove = () => app.requestConfirm({
        message: t("Delete this conversation?"),
        confirmLabel: t("Delete"),
        onConfirm: () => main.deleteSession(session.sessionId),
      });
      const removeFamily = () => app.requestConfirm({
        message: t("Delete all {count} conversations in this family?", { count: String(familyCount) }),
        confirmLabel: t("Delete entire family"),
        onConfirm: () => main.deleteSessionFamily(session.sessionId),
      });

      const addToLab = () => {
        void (async () => {
          try {
            const link = await conversationLink(session.sessionId).catch(() => null);
            const profile: "daily" | "isolated" = link?.startsWith("alttheory-lab://") ? "isolated" : "daily";
            const { experiments } = await listLabExperiments();
            let expId = experiments[0]?.id;
            if (!expId) {
              const created = await createLabExperiment({ title });
              expId = created.meta.id;
            }
            await addLabMaterials(expId, [{ profile, sessionId: session.sessionId, title }]);
            await openLabWindow(expId);
          } catch (error) {
            window.alert(error instanceof Error ? error.message : String(error));
          }
        })();
      };

      const items: ContextMenuItem[] = [
        ...stopItemsFor(session.sessionId, session),
        {
          label: t("Open on a new desk"),
          icon: "ph-squares-four",
          onSelect: () => openSession(session.sessionId, true),
        },
        {
          label: t("Add to Lab"),
          icon: "ph-flask",
          onSelect: addToLab,
        },
        ...(options.surface !== "list" ? [{
          label: t("Find in list"),
          icon: "ph-magnifying-glass",
          onSelect: () => { shell.openApp(); locateInList(session.sessionId); },
        }] : []),
        {
          label: pinned ? t("Unpin") : t("Pin"),
          icon: "ph-push-pin",
          onSelect: () => app.togglePin(session.sessionId),
        },
        ...(canShowInList ? [{
          label: t("Show in conversation list"),
          icon: "ph-list-plus",
          onSelect: () => void main.setRelatedSessionListed(session.sessionId, true),
        }] : canHideFromList ? [{
          label: t("Hide from conversation list"),
          icon: "ph-list-plus",
          onSelect: () => void main.setRelatedSessionListed(session.sessionId, false),
        }] : []),
        ...(app.sessionIndex.canTakeMainline(session) ? [{
          label: t("Make this the main conversation"),
          icon: "ph-crown-simple",
          onSelect: promote,
        }] : []),
        ...(options.onRename ? [{
          label: t("Rename"),
          icon: "ph-pencil-simple",
          onSelect: () => options.onRename!(
            session,
            app.sessionDisplayNames[session.sessionId]?.alias || title,
          ),
        }] : []),
        {
          label: t("Duplicate"),
          icon: "ph-files",
          onSelect: () => main.duplicateSession(session.sessionId),
        },
        {
          label: t("Delete"),
          icon: "ph-trash",
          danger: true,
          onSelect: remove,
        },
        {
          label: t("Delete entire family"),
          icon: "ph-tree-structure",
          danger: true,
          onSelect: removeFamily,
        },
        {
          label: t("Export Markdown"),
          icon: "ph-download-simple",
          separator: true,
          onSelect: exportMarkdown,
        },
        {
          label: t("Copy Session ID"),
          icon: "ph-link-simple",
          onSelect: () => void copyText(session.sessionId),
        },
        ...(hasConversationLink() ? [{
          label: t("Copy link"),
          icon: "ph-link",
          onSelect: () => copyConversationLink(session.sessionId),
        }] : []),
        {
          label: t("Copy session folder path"),
          icon: "ph-copy",
          onSelect: copyFolder,
        },
        {
          label: t("Open session folder"),
          icon: "ph-folder-open",
          onSelect: openFolder,
        },
      ];
      return items;
    },
    [app, main, shell, stopItemsFor],
  );

  const canStopFamily = useCallback(
    (sessionId: string | null | undefined): boolean => {
      if (!sessionId) return false;
      const session = app.sessionIndex.byId.get(sessionId);
      return session ? stopCapabilities(session, app.sessionIndex, app.sessions).canStopFamily : false;
    },
    [app.sessionIndex, app.sessions],
  );

  return {
    buildMenu,
    canStopFamily,
    stopCurrent: (sessionId: string) => stopAgentsAction("current", sessionId),
    stopFamily: (sessionId: string) => stopAgentsAction("family", sessionId),
    stopAll: () => stopAgentsAction("all"),
  };
}
