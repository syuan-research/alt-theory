import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { RunMark } from "@/components/ui/RunMark";
import { isAgentTool, type AgentReference } from "../../../../shared/agent-tool-inspection";
import { describeAgentToolInput, describeAgentToolResult } from "@/lib/agentToolCopy";
import type {
  ActiveToolState,
  StreamPart,
  ToolDetail,
  TranscriptMessage,
} from "@/api/types";
import { useApp } from "@/context/AppProvider";
import { useConversationContext, useTurnParts } from "@/context/ConversationContext";
import { PendingMark } from "@/components/ui/PendingMark";
import type { DisplayMessage } from "@/lib/conversation";
import { useShell } from "@/context/ShellContext";
import { MarkdownBody } from "@/components/conversation/MarkdownBody";
import { fileName, toolLabel, toolResultText } from "@/lib/tools";
import { ApprovalMark } from "./ApprovalMark";
import { fetchToolInput, fetchToolResult } from "@/api/sessions";
import { cn } from "@/lib/cn";
import { pickDirectory } from "@/lib/native";
import { shouldToggleCollapseOnClick } from "@/lib/collapseAnywhere";
import { replyStopLine, retryDroppedLine } from "@/lib/replyStop";
import { toolOutcome, type ToolOutcome } from "@/lib/toolOutcome";
import { relatedDisplayMarker } from "@/lib/sessionList";
import { isListMember } from "@/lib/listMember";
import { locateInList, showInList } from "@/lib/listLocate";
import { draggableSession } from "@/lib/sessionDrag";
import { isVisibleSessionWarning } from "@/lib/manifest";
import { copyText } from "@/lib/clipboard";
import { useMainView } from "@/context/MainView";
import { t } from "@/i18n";
import { autosizeTextarea } from "@/lib/autosizeTextarea";
import { useStickToBottom } from "@/hooks/useStickToBottom";
import { useEarlierRows } from "@/hooks/useEarlierRows";
import { useContextMenu, type ContextMenuItem } from "@/components/shell/ContextMenu";
import { agentStopActions } from "@/components/shell/agentStopActions";
import { fileMenuItems } from "@/lib/fileMenu";
import { useFindTarget } from "@/lib/find";
import { useMarks } from "@/components/conversation/useMarks";
import { BookmarkAction } from "./BookmarkAction";
import { loadBookmarks, useBookmarks } from "@/lib/bookmarks";
import { marksOf, railMarksOf, subscribeMarks } from "@/lib/marks";
import { clearRowJump, pendingRowJump, subscribeRowJump } from "@/lib/rowJump";

export function MessageList() {
  const conv = useConversationContext();
  useEffect(() => {
    if (conv.sessionId) void loadBookmarks(conv.sessionId).catch((reason) =>
      conv.notify({ kind: "text", text: reason instanceof Error ? reason.message : String(reason), icon: "warning" }),
    );
  }, [conv.sessionId, conv.notify]);
  const actions = useTranscriptActions();
  const streamParts = useTurnParts();
  const messages = conv.messages;
  const {
    containerRef,
    stickRef: stickToBottomRef,
    onScroll,
  } = useStickToBottom([messages, streamParts]);
  const earlier = useEarlierRows(containerRef, messages, conv);
  useFindTarget(containerRef, earlier.findSpec);
  const marks = useMarks(
    containerRef,
    conv.sessionId,
    (reason) => conv.notify({ kind: "text", text: reason instanceof Error ? reason.message : String(reason), icon: "warning" }),
    (text) => conv.notify({ kind: "text", text }),
  );
  const railRef = useRef<HTMLDivElement>(null);
  const [scrubbing, setScrubbing] = useState(false);
  /** The user row under the pointer while dragging the rail: its preview shows at `y`. */
  const [scrubTip, setScrubTip] = useState<{ rowId: string; preview: string; y: number } | null>(null);
  /** The tick under the pointer (owner 2026-11-26): it darkens and shows its preview. */
  const [hoverTick, setHoverTick] = useState(-1);
  /** A released rail jump to a row not loaded yet: loads down to it, then scrolls. */
  const [jumpTo, setJumpTo] = useState<string | null>(null);

  const latestUserIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === "user") return i;
    }
    return -1;
  }, [messages]);
  const latestAssistantIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      // The latest reply with text: it keeps its actions shown (a stopped turn may end without text).
      if (messages[i]?.role === "assistant" && messages[i]?.text?.trim()) return i;
    }
    return -1;
  }, [messages]);

  // Every user row of the conversation, loaded or not (WP 2.2 ii).
  const userRows = conv.userRows;
  // The rail shows each turn's bookmark (a dot) and mark colors (along the tick).
  const bookmarks = useBookmarks(conv.sessionId);
  const textMarks = useSyncExternalStore(subscribeMarks, () => marksOf(conv.sessionId));
  const railMarks = useMemo(
    () => railMarksOf(userRows, bookmarks.map((bookmark) => bookmark.row), textMarks),
    [userRows, bookmarks, textMarks],
  );
  // A user row carries data-row; an answer is found by its marked text.
  const rowElement = (rowId: string): HTMLElement | null => {
    const container = containerRef.current;
    const id = CSS.escape(rowId);
    const el = container?.querySelector(`[data-row="${id}"]`) ?? container?.querySelector(`[data-mark-row="${id}"]`)?.closest(".msg");
    return el instanceof HTMLElement ? el : null;
  };
  const scrollToRow = (rowId: string) => {
    const container = containerRef.current;
    const target = rowElement(rowId);
    if (!container || !target) return false;
    stickToBottomRef.current = false;
    container.scrollTop += target.getBoundingClientRect().top - container.getBoundingClientRect().top - 8;
    return true;
  };

  // The tick nearest the pointer; -1 below the last one (= the latest).
  // Few ticks sit together mid-rail, many spread to its ends (owner 2026-11-25).
  const tickAt = (clientY: number): number => {
    const slots = railRef.current?.querySelectorAll<HTMLElement>(".tick-slot") ?? [];
    let best = -1;
    let distance = Infinity;
    slots.forEach((slot, index) => {
      const rect = slot.getBoundingClientRect();
      const gap = Math.abs(rect.top + rect.height / 2 - clientY);
      if (gap < distance) { distance = gap; best = index; }
    });
    const last = slots[slots.length - 1]?.getBoundingClientRect();
    return last && clientY > last.bottom + 8 ? -1 : best;
  };
  const tipAt = (index: number, clientY: number) => {
    const rail = railRef.current;
    const row = userRows[index];
    return rail && row ? { ...row, y: clientY - rail.getBoundingClientRect().top + rail.offsetTop } : null;
  };

  // Map a pointer position on the rail to a user message: a loaded one
  // scrolls into view while dragging; one not loaded yet shows only its
  // preview, and loads (everything down to it) on release.
  const scrubTo = (clientY: number, release = false) => {
    const container = containerRef.current;
    if (!container || userRows.length === 0) return;
    const index = tickAt(clientY);
    setHoverTick(index);
    if (index < 0) {
      setScrubTip(null);
      stickToBottomRef.current = true;
      container.scrollTop = container.scrollHeight;
      return;
    }
    const row = userRows[index];
    setScrubTip(release ? null : tipAt(index, clientY));
    if (scrollToRow(row.rowId)) return;
    if (release) {
      setJumpTo(row.rowId);
      conv.loadEarlier(row.rowId);
    }
  };
  // A row asked for from elsewhere (the collection pane), once its conversation is on show.
  const asked = useSyncExternalStore(subscribeRowJump, pendingRowJump);
  const hasRows = messages.length > 0;
  useEffect(() => {
    if (!asked || asked.sessionId !== conv.sessionId || !hasRows) return;
    clearRowJump();
    setJumpTo(asked.row);
  }, [asked, conv.sessionId, hasRows]);
  // The jump's rows landed (after the anchor kept the view): go there. A
  // page already in flight when the jump was asked delays it one round.
  // A jump the server refuses (the row is gone) is not asked again.
  const jumpRetried = useRef(false);
  useLayoutEffect(() => {
    if (!jumpTo) {
      jumpRetried.current = false;
      return;
    }
    if (scrollToRow(jumpTo)) {
      const row = rowElement(jumpTo);
      row?.classList.add("row-flash");
      window.setTimeout(() => row?.classList.remove("row-flash"), 1200);
      setJumpTo(null);
    } else if (!conv.loadingEarlier && (jumpRetried.current || !conv.loadEarlier(jumpTo))) setJumpTo(null);
    else if (!conv.loadingEarlier) jumpRetried.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpTo, messages, conv.loadingEarlier]);

  return (
    <div className="msgs-wrap">
    <div
      className="msgs"
      ref={containerRef}
      onScroll={(event) => {
        onScroll(event);
        earlier.onScroll();
      }}
      onContextMenu={marks.onContextMenu}
      onClick={marks.onClick}
      onMouseUp={marks.onMouseUp}
    >
      {conv.sessionId && !conv.selectors.soulSlug ? (
        <SysLine>
          <i className="ph ph-warning" />
          {t("Soul not loaded — this conversation runs without Alt's persona.")}
        </SysLine>
      ) : null}
      {conv.sessionWarnings.filter(isVisibleSessionWarning).map((warning) =>
        // ponytail: the dead-folder notice is matched by its distinctive phrase
        // (backend session-service pushes it verbatim). Keep the strings in sync.
        /main folder .* no longer exists/.test(warning) ? (
          <StaleWorkspaceNotice key={warning} warning={warning} />
        ) : (
          <SysLine key={warning}>
            <i className="ph ph-warning" />
            {warning}
          </SysLine>
        ),
      )}
      <SettledMessages
        messages={messages}
        latestUserIndex={latestUserIndex}
        latestAssistantIndex={latestAssistantIndex}
        isRunning={conv.isRunning}
        actions={actions}
      />
      <StreamPartsView parts={streamParts} />
      <TurnChangesCard />
      {marks.menu}
    </div>
    {userRows.length > 1 ? (
      <div
        className={cn("scrub-rail", scrubbing && "dragging")}
        ref={railRef}
        onPointerDown={(event) => {
          event.preventDefault();
          event.currentTarget.setPointerCapture?.(event.pointerId);
          setScrubbing(true);
          scrubTo(event.clientY);
        }}
        onPointerMove={(event) => {
          if (scrubbing) { scrubTo(event.clientY); return; }
          const index = tickAt(event.clientY);
          setHoverTick(index);
          setScrubTip(index < 0 ? null : tipAt(index, event.clientY));
        }}
        onPointerLeave={() => {
          if (scrubbing) return;
          setHoverTick(-1);
          setScrubTip(null);
        }}
        onPointerUp={(event) => {
          setScrubbing(false);
          scrubTo(event.clientY, true);
        }}
        onPointerCancel={() => {
          setScrubbing(false);
          setScrubTip(null);
          setHoverTick(-1);
        }}
      >
        {userRows.map((row, index) => {
          const mark = railMarks.get(row.rowId);
          const colors = mark?.colors ?? [];
          return (
            <span key={row.rowId} className={cn("tick-slot", index === hoverTick && "hover")}>
              {mark?.bookmark ? <span className="tick-dot" /> : null}
              <span
                className={cn("tick", colors.length > 0 && "marked")}
                style={colors.length ? { background: colors.length === 1 ? colors[0] : `linear-gradient(90deg, ${colors.map((color, i) => `${color} ${(i * 100) / colors.length}% ${((i + 1) * 100) / colors.length}%`).join(", ")})` } : undefined}
              />
            </span>
          );
        })}
      </div>
    ) : null}
    {scrubTip?.preview ? (
      <div className="scrub-tip" style={{ top: scrubTip.y }}>
        {scrubTip.preview}
      </div>
    ) : null}
    </div>
  );
}

/**
 * The settled transcript, memoized as a whole: `messages` keeps its array
 * reference while an answer streams (deltas live in StreamContext), so the
 * token tick re-renders only the streaming tail below, never these rows
 * (perf backlog item 3 — the pattern cherry studio/openwebui use).
 */
export const SettledMessages = memo(function SettledMessages({
  messages,
  latestUserIndex,
  latestAssistantIndex,
  isRunning,
  actions,
}: {
  messages: DisplayMessage[];
  latestUserIndex: number;
  latestAssistantIndex: number;
  isRunning: boolean;
  /** Absent in the right pane — bubbles render identically, no branching. */
  actions?: TranscriptActions;
}) {
  // Tool call/result dedupe, precomputed from the data: a render-time
  // mutable Set broke under memoization — a panel resize re-rendered the
  // entries (ShellContext consumers) without re-running this component,
  // so every tool row matched the stale Set and vanished.
  const duplicateToolCall = useMemo(() => {
    const seen = new Set<string>();
    return messages.map((message) => {
      const callId = message.role === "tool" ? message.toolCallId : undefined;
      if (!callId) return false;
      if (seen.has(callId)) return true;
      seen.add(callId);
      return false;
    });
  }, [messages]);
  // A stopped/failed assistant is filtered from the model's context as a
  // whole message, so its consecutive rows (same entryId + stop reason) form
  // one tinted range with a single line at the end — not one line per block.
  const segments = useMemo(() => {
    const result: (
      | { kind: "solo"; index: number }
      | { kind: "range"; cause: "aborted" | "error"; indexes: number[] }
    )[] = [];
    let index = 0;
    while (index < messages.length) {
      const { stopReason, entryId } = messages[index];
      if (stopReason !== "aborted" && stopReason !== "error") {
        result.push({ kind: "solo", index });
        index += 1;
        continue;
      }
      const indexes: number[] = [];
      while (
        index < messages.length &&
        messages[index].stopReason === stopReason &&
        messages[index].entryId === entryId
      ) {
        indexes.push(index);
        index += 1;
      }
      result.push({ kind: "range", cause: stopReason, indexes });
    }
    return result;
  }, [messages]);
  const entryAt = (index: number) => {
    const message = messages[index];
    return (
      <TranscriptEntry
        // The server's stable row id (one entry can make several rows); a
        // pending bubble keys by its request, so the swap to the settled row
        // is one replacement, not a reshuffle.
        key={message.rowId ?? `${index}-${message.timestamp ?? message.text.slice(0, 12)}`}
        message={message}
        isLatestUser={index === latestUserIndex}
        isLatestAssistant={index === latestAssistantIndex}
        isDuplicateToolCall={duplicateToolCall[index]}
        isRunning={isRunning}
        actions={actions}
      />
    );
  };
  return segments.map((segment) => {
    if (segment.kind === "solo") return entryAt(segment.index);
    return (
      <div
        key={`range-${messages[segment.indexes[0]].rowId ?? segment.indexes[0]}`}
        className={`reply-range ${segment.cause}`}
      >
        {segment.indexes.map(entryAt)}
        <div className="reply-range-line" data-find-skip="">{replyStopLine(segment.cause)}</div>
      </div>
    );
  });
});

export function StreamPartsView({
  parts,
}: {
  parts: StreamPart[];
}) {
  const shell = useShell();
  return parts.map((part, index) => {
    if (part.kind === "text") {
      return <AssistantBubble key={`sp-${index}`} text={part.text} streaming />;
    }
    if (part.kind === "thinking") {
      return (
        <ThinkingBlock
          key={`sp-${index}`}
          text={part.text}
          defaultOpen={shell.thinkingExpanded}
        />
      );
    }
    if (part.kind === "notice") {
      return <div key={`sp-${index}`} className="reply-stop" data-find-skip="">{retryDroppedLine()}</div>;
    }
    return <ToolLine key={part.tool.callId} tool={part.tool} />;
  });
}

/**
 * What the last turn changed on disk (v1.3.0-alpha.3).
 *
 * Machine facts only — file names and line counts, no interpretation and no
 * claim about sources. Counted from the turn's own tool calls rather than the
 * session-wide changes projection, so the numbers belong to this turn.
 * Imported history carries no tool log, so nothing renders there.
 */
function TurnChangesCard() {
  const conv = useConversationContext();
  const shell = useShell();
  const menu = useContextMenu();

  const files = useMemo(() => {
    const totals = new Map<string, { added: number; removed: number }>();
    for (let i = conv.messages.length - 1; i >= 0; i -= 1) {
      const message = conv.messages[i];
      if (message.role === "user") break;
      if (message.role !== "tool" || !message.toolPath) continue;
      if (message.success === false) continue;
      const detail = message.toolDetail;
      if (!detail || detail.kind === "command" || detail.kind === "skill") continue;
      const entry = totals.get(message.toolPath) ?? { added: 0, removed: 0 };
      if (detail.passages) {
        for (const passage of detail.passages) {
          entry.removed += countLines(passage.before);
          entry.added += countLines(passage.after);
        }
      } else if (detail.kind === "prose") {
        entry.added += countLines(detail.body);
      } else {
        for (const line of detail.body.split("\n")) {
          if (line.startsWith("+")) entry.added += 1;
          else if (line.startsWith("-")) entry.removed += 1;
        }
      }
      totals.set(message.toolPath, entry);
    }
    return [...totals.entries()].map(([path, counts]) => ({ path, ...counts }));
  }, [conv.messages]);

  if (conv.isRunning || files.length === 0) return null;

  return (
    <div className="turn-changes" data-find-skip="">
      <span className="tc-head">
        <i className="ph ph-pencil-simple-line" aria-hidden="true" />
        {files.length === 1 ? t("1 file changed") : t("{count} files changed", { count: files.length })}
      </span>
      {files.map((file) => (
        <button
          key={file.path}
          className="tc-file"
          {...fileRowMenu(absoluteOrWorkspacePath(file.path, conv.workspacePrimaryDir), shell, menu)}
          onClick={() => {
            // The change of the conversation drawn here (center or side).
            if (conv.sessionId) {
              shell.openTarget({ kind: "change", sessionId: conv.sessionId, path: file.path, title: file.path });
            }
          }}
        >
          <span className="tc-name">{fileName(file.path)}</span>
          {file.added ? <span className="tc-add">+{file.added}</span> : null}
          {file.removed ? <span className="tc-del">−{file.removed}</span> : null}
        </button>
      ))}
      {menu.element}
    </div>
  );
}

function absoluteOrWorkspacePath(path: string, workspace: string | null): string {
  if (/^(?:[A-Za-z]:[\\/]|\/)/.test(path) || !workspace) return path;
  const separator = workspace.includes("\\") ? "\\" : "/";
  return `${workspace.replace(/[\\/]+$/, "")}${separator}${path.replace(/[\\/]/g, separator)}`;
}

function fileContextItems(path: string, shell: ReturnType<typeof useShell>): ContextMenuItem[] {
  return fileMenuItems(path, () => shell.revealWorkspacePath(path));
}

function fileRowMenu(path: string, shell: ReturnType<typeof useShell>, menu: ReturnType<typeof useContextMenu>) {
  return {
    onContextMenu: (event) => menu.open(event, fileContextItems(path, shell)),
    onKeyDown: (event) => {
      if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      menu.openAt(rect.left + 18, rect.bottom, fileContextItems(path, shell), event.currentTarget);
    },
  } satisfies Pick<React.HTMLAttributes<HTMLElement>, "onContextMenu" | "onKeyDown">;
}

function countLines(text: string): number {
  return text.trim() ? text.split(/\r?\n/).length : 0;
}

/** A tool row's mark and tone follow its outcome; pending stays neutral —
 * the reason the call never ran is said by the reply's own range line. */
const TOOL_ICON: Record<ToolOutcome, string> = {
  running: "ph ph-circle-notch",
  finished: "ph ph-check",
  failed: "ph ph-x",
  pending: "ph ph-minus",
};
const TOOL_TONE: Record<ToolOutcome, "danger" | "ok" | "running" | "pending"> = {
  running: "running",
  finished: "ok",
  failed: "danger",
  pending: "pending",
};

function RunElapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  return <>{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</>;
}

function AgentReferenceLink({ agent }: { agent: AgentReference }) {
  const shell = useShell();
  const app = useApp();
  const main = useMainView();
  const menu = useContextMenu();
  const [unavailable, setUnavailable] = useState(false);
  // Hovering shows where the agent is in the conversation list; leaving puts the list back.
  const hover = useRef<{ timer?: number; undo?: (restoreScroll?: boolean) => void }>({});
  const listed = agent.sessionId ? app.sessions.find((session) => session.sessionId === agent.sessionId) : undefined;
  const items = (): ContextMenuItem[] => {
    if (!agent.sessionId) return [];
    return [
      ...agentStopActions(agent.sessionId).items,
      ...(listed && !isListMember(listed) ? [{
        label: t("Show in conversation list"), icon: "ph-list-plus",
        onSelect: () => void main.setRelatedSessionListed(agent.sessionId!, true),
      }] : []),
      { label: t("Find in list"), icon: "ph-magnifying-glass", onSelect: () => { shell.openApp(); locateInList(agent.sessionId!); } },
      { label: t("Copy ID"), icon: "ph-identification-card", onSelect: () => void copyText(agent.sessionId!) },
    ];
  };
  const familyOf = () => {
    const byId = new Map(app.sessions.map((session) => [session.sessionId, session]));
    let root = listed?.sessionId;
    for (let node = listed; node?.forkedFrom?.sessionId;) {
      node = byId.get(node.forkedFrom.sessionId);
      if (node) root = node.sessionId;
    }
    return root;
  };
  const open = async () => {
    setUnavailable(false);
    if (agent.sessionId) {
      try {
        const response = await fetch(`/api/sessions/${encodeURIComponent(agent.sessionId)}`, { method: "HEAD", cache: "no-store" });
        if (response.ok) {
          shell.openTarget({ kind: "conversation", sessionId: agent.sessionId });
          return;
        }
      } catch { /* Leave the current pane in place. */ }
    }
    setUnavailable(true);
  };
  return <>
    <button type="button" className="agent-reference" onClick={(event) => {
      event.preventDefault();
      event.stopPropagation();
      void open();
    }}
      onContextMenu={(event) => { if (agent.sessionId) menu.open(event, items()); }}
      onKeyDown={(event) => {
        if (!agent.sessionId || (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))) return;
        event.preventDefault();
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        menu.openAt(rect.left, rect.bottom, items(), event.currentTarget);
      }}
      {...draggableSession(agent.sessionId, agentDisplay(app, agent).alias)}
      onMouseEnter={() => {
        if (!agent.sessionId) return;
        hover.current.timer = window.setTimeout(() => {
          hover.current.undo = showInList(agent.sessionId!, familyOf()) ?? undefined;
        }, 300);
      }}
      onMouseLeave={() => {
        window.clearTimeout(hover.current.timer);
        hover.current.timer = undefined;
        hover.current.undo?.();
        hover.current.undo = undefined;
      }}
    >{agent.label}</button>
    {unavailable && <span role="status">{" · "}{t("Conversation unavailable")}</span>}
    {menu.element}
  </>;
}

const AGENT_LABEL_SLOT = "\uE000";

function linkInAgentLabel(text: string, agent: AgentReference) {
  const [before, after] = text.split(AGENT_LABEL_SLOT);
  return after === undefined ? text : <>{before}<AgentReferenceLink agent={agent} />{after}</>;
}

function toolLabelWithAgents(toolName: string, agents: AgentReference[] | undefined, label: (name?: string) => string) {
  if (!agents?.length) return label();
  if (agents.length === 1 && ["send_to_agent", "check_agent", "interrupt_agent", "message_parent"].includes(toolName)) {
    return linkInAgentLabel(label(AGENT_LABEL_SLOT), agents[0]);
  }
  return <>{label()}{" · "}{agents.map((agent, i) => (
    <Fragment key={agent.sessionId ?? `${agent.label}:${i}`}>
      {i > 0 ? ", " : null}<AgentReferenceLink agent={agent} />
    </Fragment>
  ))}</>;
}

function agentDisplay(app: ReturnType<typeof useApp>, agent: { sessionId?: string; label?: string }) {
  const child = agent.sessionId ? app.sessions.find((session) => session.sessionId === agent.sessionId) : undefined;
  const alias = (agent.sessionId && app.sessionDisplayNames[agent.sessionId]?.alias) || child?.alias || agent.label;
  return { child, alias };
}

function SubagentActionLabel({ agent }: { agent: NonNullable<TranscriptMessage["subagentAction"]> }) {
  const app = useApp();
  const { sessionReady } = useConversationContext();
  const { child } = agentDisplay(app, agent);
  const marker = child && relatedDisplayMarker(child, app.sessions);
  // The name alone; the marker or the ID stands in when there is none.
  const name = (agent.sessionId && app.sessionDisplayNames[agent.sessionId]?.alias) || agent.label || marker || agent.sessionId;
  const active = app.subagentDispatches[agent.sessionId];
  const dispatch = sessionReady && active?.id === agent.dispatchId ? active : undefined;
  const since = dispatch?.startedAt;
  const outcome = (agent.dispatchId && app.subagentOutcomes[agent.dispatchId]) || agent.outcome;
  const label = agent.kind === "spawn" ? t("Created subagent {name}", { name: AGENT_LABEL_SLOT })
    : agent.kind === "resume" ? t("Resumed {name}", { name: AGENT_LABEL_SLOT })
    : t("Sent a message to {name}", { name: AGENT_LABEL_SLOT });
  return (
    <>
      {dispatch ? <RunMark /> : <i className={TOOL_ICON[outcome === "failed" ? "failed" : "finished"]} />}
      {linkInAgentLabel(label, { sessionId: agent.sessionId, label: name })}
      {dispatch ? (
        <>
          {" · "}{since == null ? t("Queued")
            : child?.runStatus === "awaiting-approval" ? t("Waiting for your approval…") : t("Running")}
          {since != null && <>{" "}<RunElapsed since={since} /></>}
        </>
      ) : outcome ? <>{" · "}{t(outcome === "failed" ? "Failed" : outcome === "stopped" ? "Stopped" : "Completed")}</> : null}
    </>
  );
}

function ToolLine({ tool }: { tool: ActiveToolState }) {
  const { discovery } = useApp();
  const preparing = tool.status === "preparing";
  const outcome = toolOutcome({ running: preparing || tool.status === "running", success: tool.success });
  return (
    <SysLine tool toolName={tool.toolName} filePath={toolFilePath(tool.toolName, tool.path)}
      detail={outcome === "running" ? null : tool.detail} tone={TOOL_TONE[outcome]}
      input={tool.input ? { text: tool.input, agent: tool.subagentAction ?? tool.agentRefs?.[0] } : undefined}
      result={tool.result ? { text: tool.result, truncated: false } : undefined}>
      {tool.subagentAction ? <SubagentActionLabel agent={tool.subagentAction} /> : (
        <>
          {outcome === "running" ? <RunMark /> : <i className={TOOL_ICON[outcome]} />}
          {preparing
            ? tool.toolName === "write" ? t("Preparing to write…") : t("Preparing to edit…")
            : toolLabelWithAgents(tool.toolName, tool.agentRefs, (target) => toolLabel(tool.toolName, tool.path, tool.detail, outcome,
              discovery?.skills.find((skill) => skill.name === tool.detail?.skillName)?.displayName, target))}
        </>
      )}
      {tool.progressText ? ` — ${tool.progressText}` : ""}
      <ApprovalMark approval={tool.approval} />
    </SysLine>
  );
}

function CollapseAnywhereDetails({
  className,
  summary,
  summaryProps,
  children,
  defaultOpen = false,
  findSkip = false,
  whenOpen,
}: {
  className?: string;
  summary: ReactNode;
  summaryProps?: Pick<React.HTMLAttributes<HTMLElement>, "onContextMenu" | "onKeyDown">;
  children: ReactNode;
  /** Drawn only while open (content that is not in the DOM otherwise). */
  whenOpen?: () => ReactNode;
  defaultOpen?: boolean;
  /** Keep this block out of Ctrl+F (a thinking stream still growing). */
  findSkip?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const down = useRef<{ x: number; y: number } | null>(null);
  return (
    <details
      className={className}
      data-find-skip={findSkip ? "" : undefined}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      onMouseDown={(event) => {
        down.current = { x: event.clientX, y: event.clientY };
      }}
      onClick={(event) => {
        if (!open) return;
        const target = event.target as HTMLElement | null;
        // Interactive content inside the open block (links, the rendered /
        // source toggle) keeps its own click; collapsing is the click on
        // plain block content.
        if (target?.closest("summary, a, button")) return;
        if (
          !shouldToggleCollapseOnClick({
            selectionCollapsed: window.getSelection()?.isCollapsed !== false,
            down: down.current,
            up: { x: event.clientX, y: event.clientY },
          })
        ) {
          return;
        }
        event.preventDefault();
        setOpen(false);
      }}
    >
      <summary {...summaryProps}>{summary}</summary>
      {children}
      {open && whenOpen ? whenOpen() : null}
    </details>
  );
}

function ThinkingBlock({
  text,
  defaultOpen,
  complete,
  markRow,
}: {
  text: string;
  defaultOpen: boolean;
  complete?: boolean;
  markRow?: string;
}) {
  return (
    <CollapseAnywhereDetails
      className={complete ? "think-block think-done" : "think-block"}
      defaultOpen={defaultOpen}
      findSkip={!complete}
      summary={
        <>
          <i className="ph ph-brain" aria-hidden="true" />{" "}
          {complete ? t("Thinking complete") : t("Thinking in progress")}
        </>
      }
    >
      <MarkdownBody className="think-body" text={text} renderMermaid={false} streaming={!complete} markRow={markRow} />
    </CollapseAnywhereDetails>
  );
}

/**
 * Per-message actions follow the conversation displayed in either pane.
 */
export interface TranscriptActions {
  onEdit: (text: string, entryId: string | null) => boolean;
  onPrepareCompare: (text: string, entryId: string | null) => boolean;
  onRetry: () => boolean;
  isReplacementEdit: (entryId: string | null) => boolean;
}

export function useTranscriptActions(): TranscriptActions {
  const conv = useConversationContext();
  const latest = useRef(conv);
  latest.current = conv;
  const recoveryEntryId = conv.recovery?.userEntryId ?? null;
  return useMemo(() => ({
    onEdit: (text, entryId) => {
      const current = latest.current;
      if (!text.trim() || !current.sessionId) return false;
      return entryId && current.recovery?.userEntryId === entryId
        ? current.reviseLatest(text, entryId)
        : current.branchRevision(text, entryId ?? undefined);
    },
    onPrepareCompare: (text, entryId) => Boolean(text.trim()) &&
      latest.current.prepareBranchRevision(entryId ?? undefined, { text, autoSend: false }),
    onRetry: () => Boolean(latest.current.sessionId) && latest.current.retryLatest(),
    isReplacementEdit: (entryId) => Boolean(entryId && recoveryEntryId === entryId),
  }), [recoveryEntryId]);
}

export function TranscriptEntry({
  message,
  isLatestUser,
  isLatestAssistant = false,
  isDuplicateToolCall = false,
  actions,
}: {
  message: DisplayMessage;
  isLatestUser: boolean;
  isLatestAssistant?: boolean;
  /** Precomputed by SettledMessages: a later row for an already-shown call. */
  isDuplicateToolCall?: boolean;
  isRunning: boolean;
  actions?: TranscriptActions;
}) {
  const shell = useShell();
  const { thinkingExpanded } = shell;
  const { discovery } = useApp();
  // Only rows the server has saved take marks (not a pending or steered one).
  const markRow = message.entryId ? message.rowId : undefined;

  if (message.role === "user") {
    const replacementEdit = actions?.isReplacementEdit(message.entryId ?? null) ?? false;
    return (
      <UserBubble
        rowId={message.rowId}
        text={message.text}
        skill={message.skill}
        pending={Boolean(message.pending)}
        entryId={message.entryId ?? null}
        isLatest={isLatestUser}
        onEdit={actions?.onEdit}
        onPrepareCompare={replacementEdit ? undefined : actions?.onPrepareCompare}
        onRetry={isLatestUser ? actions?.onRetry : undefined}
        replacementEdit={replacementEdit}
      />
    );
  }

  if (message.role === "assistant") {
    // Range rows (aborted/error) get their line from the range wrapper; a
    // length cut is not dropped, so it stays a plain line under the text.
    const stopLine = message.stopReason === "length" ? replyStopLine("length") : null;
    return (
      <>
        {message.thinking ? (
          <ThinkingBlock
            text={message.thinking}
            defaultOpen={thinkingExpanded}
            complete
            markRow={markRow && `${markRow}#thinking`}
          />
        ) : null}
        <AssistantBubble text={message.text} markRow={markRow} latest={isLatestAssistant} />
        {stopLine ? <div className="reply-stop" data-find-skip="">{stopLine}</div> : null}
      </>
    );
  }

  if (message.role === "tool") {
    if (isDuplicateToolCall) return null;
    const outcome = toolOutcome({ success: message.success });
    const approval = message.approval;
    const resultText = toolResultText(message);
    return (
      <SysLine
        tool
        toolName={message.toolName}
        filePath={toolFilePath(message.toolName, message.toolPath)}
        tone={TOOL_TONE[outcome]}
        detail={message.toolDetail}
        input={message.toolInput ? {
          text: message.toolInput, toolCallId: message.toolCallId, entryId: message.entryId,
          agent: message.subagentAction ?? message.agentRefs?.[0],
        } : undefined}
        result={
          resultText
            ? { text: resultText, truncated: Boolean(message.truncated), toolCallId: message.toolCallId, entryId: message.entryId }
            : undefined
        }
      >
        {message.subagentAction ? <SubagentActionLabel agent={message.subagentAction} /> : (
          <>
            {outcome === "running" ? <RunMark /> : <i className={TOOL_ICON[outcome]} />}
            {toolLabelWithAgents(message.toolName ?? "", message.agentRefs, (target) => toolLabel(
              message.toolName || message.text || "tool",
              message.toolPath,
              message.toolDetail,
              outcome,
              discovery?.skills.find((skill) => skill.name === message.toolDetail?.skillName)?.displayName,
              target,
            ))}
          </>
        )}
        <ApprovalMark approval={approval} />
      </SysLine>
    );
  }

  if (message.role === "system") {
    if (message.marker === "imported-context") {
      return (
        <CollapseAnywhereDetails
          className="think-block"
          summary={
            <>
              <i className="ph ph-file-text" aria-hidden="true" /> {t("Imported {role} context", { role: message.sourceRole || "instruction" })}
            </>
          }
        >
          <div className="think-body">{message.text}</div>
        </CollapseAnywhereDetails>
      );
    }
    if (message.marker === "compaction") {
      return (
        <CollapseAnywhereDetails
          className="compact-summary"
          summary={<span>{t("Conversation compressed here")}</span>}
        >
          <div className="compact-summary-body">{message.text}</div>
        </CollapseAnywhereDetails>
      );
    }
    if (message.marker === "agent-team") {
      const mail = message.mail;
      const sender = mail && (mail.sessionId || mail.from !== "user") ? mail : null;
      const suffix = sender && (message.text.startsWith(sender.from) ? message.text.slice(sender.from.length)
        : message.text.slice(message.text.indexOf(":")));
      return (
        <SysLine>
          <i className="ph ph-users-three" />
          {sender ? <><AgentReferenceLink agent={{ sessionId: sender.sessionId, label: sender.from === "lead" ? t("lead") : sender.from }} />{suffix}</>
            : message.text}
        </SysLine>
      );
    }
    return (
      <SysLine>
        <i className="ph ph-info" />
        {message.text}
      </SysLine>
    );
  }

  return <AssistantBubble text={message.text} />;
}

function UserBubble({
  rowId,
  text,
  skill,
  pending,
  entryId,
  isLatest,
  onEdit,
  onPrepareCompare,
  onRetry,
  replacementEdit,
}: {
  rowId?: string;
  text: string;
  skill?: { name: string; content: string };
  /** Sent, not yet confirmed by the server (placeholder mark; design TBD). */
  pending: boolean;
  entryId: string | null;
  isLatest: boolean;
  onEdit?: (text: string, entryId: string | null) => boolean;
  onPrepareCompare?: (text: string, entryId: string | null) => boolean;
  onRetry?: () => boolean;
  replacementEdit: boolean;
}) {
  const trimmed = (text || "").trim();
  const { discovery } = useApp();
  const invocation = trimmed.match(/^\/skill:([^\s]+)(?:\s+([\s\S]*))?$/);
  const body = invocation ? invocation[2] ?? "" : trimmed;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(trimmed);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (editing) {
      autosizeTextarea(textareaRef.current);
      textareaRef.current?.focus();
    }
  }, [draft, editing]);
  if (!trimmed) return null;
  const canEdit = isLatest || Boolean(entryId);
  const adjustLabel = t("Adjust prompt, model, or settings");
  const branchNote = t("(branch from here)");
  return (
    <div className="msg user" data-row={rowId}>
      {/* No "You" over the user's own bubble (owner 2026-11-27); the pending clock keeps its line. */}
      {pending ? <div className="who" data-find-skip=""><PendingMark when /></div> : null}
      <div
        ref={bubbleRef}
        className="bubble"
        style={editing ? { width: "100%", maxWidth: "82%", boxSizing: "border-box" } : undefined}
      >
        {editing ? (
          <textarea
            ref={textareaRef}
            className="inline-edit-textarea"
            rows={1}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        ) : <>
          {invocation ? <CollapseAnywhereDetails className="sys-detail" summary={<><i className="ph ph-cube" /> {discovery?.skills.find((skill) => skill.name === invocation[1])?.displayName ?? invocation[1]}</>}>
            {skill ? <MarkdownBody text={skill.content} /> : null}
          </CollapseAnywhereDetails> : null}
          {body ? <MarkdownBody text={body} markRow={entryId && rowId ? rowId : undefined} /> : null}
        </>}
      </div>
      {editing ? (
        <div className="inline-edit-actions">
          <button className="flat" onClick={() => (setDraft(trimmed), setEditing(false))}>
            {t("Cancel")}
          </button>
          {canEdit && onPrepareCompare ? (
            <button
              className="flat"
              data-tip={adjustLabel}
              data-tip-note={branchNote}
              onClick={() => onPrepareCompare(draft, entryId) && setEditing(false)}
            >
              {t("Adjust model or role…")}
            </button>
          ) : null}
          <button
            className="send"
            disabled={!draft.trim()}
            onClick={() => onEdit?.(draft, entryId) && setEditing(false)}
          >
            {t("Send")}
          </button>
        </div>
      ) : null}
      <div className="msg-actions">
        <button
          data-tip={t("Copy")}
          aria-label={t("Copy message")}
          onClick={() => void navigator.clipboard?.writeText(trimmed)}
        >
          <i className="ph ph-copy" aria-hidden="true" />
        </button>
        {onRetry ? (
          <button
            data-tip={t("Retry latest message")}
            aria-label={t("Retry latest message")}
            onClick={onRetry}
          >
            <i className="ph ph-arrow-clockwise" aria-hidden="true" />
          </button>
        ) : null}
        {canEdit && onEdit ? (
          <button
            data-tip={replacementEdit ? t("Edit and retry") : t("Edit and compare")}
            aria-label={replacementEdit ? t("Edit and retry") : t("Edit and compare")}
            onClick={() => setEditing(true)}
          >
            <i className="ph ph-pencil-simple" aria-hidden="true" />
          </button>
        ) : null}
        {canEdit && onPrepareCompare ? (
          <button
            data-tip={adjustLabel}
            data-tip-note={branchNote}
            aria-label={`${adjustLabel} ${branchNote}`}
            onClick={() => onPrepareCompare(editing ? draft : trimmed, entryId) && setEditing(false)}
          >
            <i className="ph ph-arrows-split" aria-hidden="true" />
          </button>
        ) : null}
        {entryId && rowId ? <BookmarkAction row={rowId} /> : null}
      </div>
    </div>
  );
}

export function AssistantBubble({
  text,
  streaming,
  markRow,
  latest = false,
}: {
  text: string;
  streaming?: boolean;
  markRow?: string;
  /** The latest reply keeps its actions shown; the others show them on hover. */
  latest?: boolean;
}) {
  // v0.5 streams raw text (no trim) so trailing newlines do not thrash layout.
  const raw = text || "";
  const trimmed = raw.trim();
  if (streaming ? !raw : !trimmed) return null;
  const body = streaming ? raw : trimmed;
  return (
    // A reply still streaming is not searchable yet; it counts once settled.
    <div className={`msg assistant${latest ? " latest" : ""}`} data-find-skip={streaming ? "" : undefined}>
      {streaming ? <div className="who" data-find-skip="">{t("Alt · typing…")}</div> : null}
      <div className="bubble">
        <MarkdownBody
          text={body}
          renderMermaid={!streaming}
          streaming={Boolean(streaming)}
          markRow={markRow}
        />
      </div>
      {!streaming ? (
        <div className="msg-actions">
          <button
            data-tip={t("Copy")}
            aria-label={t("Copy message")}
            onClick={() => void navigator.clipboard?.writeText(trimmed)}
          >
            <i className="ph ph-copy" aria-hidden="true" />
          </button>
          {markRow ? <BookmarkAction row={markRow} /> : null}
        </div>
      ) : null}
    </div>
  );
}

// Actionable version of the stale-workspace resume warning (item 4): the
// backend opens the session without a dead cwd; this gives the user the two
// decided choices right in the conversation — re-pick a folder, or dismiss and
// continue without one — instead of a passive notice.
function StaleWorkspaceNotice({ warning }: { warning: string }) {
  const app = useApp();
  const { sessionId } = useConversationContext();
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;

  const choose = () => {
    if (!sessionId) return;
    void pickDirectory(
      t("Full path of the main folder for this conversation:"),
    ).then((path) => {
      if (!path) return;
      void app.repointSession(sessionId, path).catch((error) => {
        window.alert(error instanceof Error ? error.message : String(error));
      });
    });
  };

  return (
    <SysLine tone="danger">
      <i className="ph ph-warning" />
      <span className="sys-text">{warning}</span>
      <button className="link-btn" onClick={choose}>
        {t("Choose folder…")}
      </button>
      <button className="link-btn" onClick={() => setDismissed(true)}>
        {t("Continue without")}
      </button>
    </SysLine>
  );
}

function toolFilePath(toolName: string | null | undefined, path: string | null | undefined) {
  return toolName && ["read", "edit", "write", "imagegen"].includes(toolName) ? path ?? undefined : undefined;
}

type ToolInput = {
  text: string;
  toolCallId?: string;
  entryId?: string | null;
  agent?: { sessionId?: string; label?: string };
};

function SysLine({
  children,
  tone,
  detail,
  input,
  result,
  tool = false,
  toolName,
  filePath,
}: {
  children: React.ReactNode;
  tone?: "danger" | "ok" | "running" | "pending";
  /** When present the line becomes expandable — see ToolDetailBody. */
  detail?: ToolDetail | null;
  input?: ToolInput;
  /** The call's result (B3): shown under the detail once expanded. */
  result?: { text: string; truncated: boolean; toolCallId?: string; entryId?: string | null };
  /** Tool rows are searchable with Ctrl+F; system lines (warnings,
   *  notices) are chrome and stay out (owner 2026-09-24). */
  tool?: boolean;
  toolName?: string;
  filePath?: string;
}) {
  const conv = useConversationContext();
  const shell = useShell();
  const menu = useContextMenu();
  const path = filePath && absoluteOrWorkspacePath(filePath, conv.workspacePrimaryDir ?? conv.manifest?.sessionCwd ?? null);
  const fileActions = path ? fileRowMenu(path, shell, menu) : undefined;
  const className = cn(
    "sys-line",
    tone === "danger" && "sys-danger",
    tone === "ok" && "sys-ok",
    tone === "running" && "sys-running",
    tone === "pending" && "sys-pending",
  );
  const shownDetail = detail && detail.kind !== "skill" ? detail : null;
  const agentTool = toolName && isAgentTool(toolName) ? toolName : undefined;
  const shownInput = agentTool || (!shownDetail && !result) ? input : undefined;
  if (!shownDetail && !result && !shownInput) {
    return <div {...fileActions} tabIndex={path ? 0 : undefined} className={className} data-find-skip={tool ? undefined : ""}>{children}{menu.element}</div>;
  }
  return (
    <>
      <CollapseAnywhereDetails
        className={cn(className, "sys-detail")}
        summary={children}
        summaryProps={fileActions}
        findSkip={!tool}
        whenOpen={() => <>
          {shownInput && <ToolInputBody {...shownInput} agentTool={agentTool} />}
          {result && <ToolResultBody {...result} agentTool={agentTool} />}
        </>}
      >
        {shownDetail ? <ToolDetailBody detail={shownDetail} /> : null}
      </CollapseAnywhereDetails>
      {menu.element}
    </>
  );
}

function ToolInputBody({ text, toolCallId, entryId, agent, agentTool }: ToolInput & { agentTool?: string }) {
  const app = useApp();
  const { sessionId } = useConversationContext();
  const [full, setFull] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!sessionId || !toolCallId || !entryId) return;
    const controller = new AbortController();
    void fetchToolInput(sessionId, toolCallId, entryId, controller.signal).then(
      setFull,
      () => { if (!controller.signal.aborted) setFailed(true); },
    );
    return () => controller.abort();
  }, [sessionId, toolCallId, entryId]);
  const displayedName = agent && agentTool === "spawn_agent" ? agentDisplay(app, agent).alias : undefined;
  const input = agentTool ? describeAgentToolInput(agentTool, full ?? text, displayedName) : null;
  if (input) return (
    <div className="tool-result agent-tool-input">
      {input.message !== undefined && <><strong>{t("Original message")}</strong><div className="agent-tool-message">{input.message}</div></>}
      {input.lines.length > 0 && <div className="tool-result agent-tool-message">
        {input.lines.map((line) => <div key={line}>{line}</div>)}
      </div>}
      {input.fields.length > 0 && <dl className="agent-tool-fields">
        {input.fields.map(([key, value]) => (
          <div key={key}><dt>{t("{label}:", { label: key })}</dt><dd>{value}</dd></div>
        ))}
      </dl>}
    </div>
  );
  return (
    <div className="tool-result">
      {full === null && entryId ? <div>{failed ? t("Could not load the full input") : t("Input preview")}</div> : null}
      <pre className="tool-detail cmd">{full ?? text}</pre>
    </div>
  );
}

/**
 * What the tool returned: the row's bounded head and tail, and the whole
 * text from the history on request (B3, following ZCode / PI-Desktop).
 */
function ToolResultBody({
  text,
  truncated,
  toolCallId,
  entryId,
  agentTool,
}: {
  text: string;
  truncated: boolean;
  toolCallId?: string;
  entryId?: string | null;
  agentTool?: string;
}) {
  const { sessionId } = useConversationContext();
  const [full, setFull] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const receipt = agentTool ? describeAgentToolResult(agentTool, full ?? text) : null;
  const result = <>
    <pre className="tool-detail cmd">{full ?? text}</pre>
    {truncated && full === null && sessionId && toolCallId ? (
      <button className="link-btn" onClick={() => void fetchToolResult(sessionId, toolCallId, entryId).then(setFull, () => setFailed(true))}>
        {failed ? t("Could not load the full result") : t("View full result")}
      </button>
    ) : null}
  </>;
  return (
    <div className="tool-result">
      {receipt ? <>
        <div className="agent-tool-message">{receipt}</div>
        <details><summary>{t("Original tool result")}</summary>{result}</details>
      </> : result}
    </div>
  );
}

/**
 * The expandable half of a tool line, layered by the KIND of change rather
 * than by depth: prose is read as prose, code as a diff, a command as itself.
 * A researcher checking whether a plan document says the right thing should
 * not have to read "+120 −3".
 */
function ToolDetailBody({ detail }: { detail: ToolDetail }) {
  if (detail.kind === "command") {
    return <pre className="tool-detail cmd">{detail.body}</pre>;
  }
  if (detail.kind === "prose") {
    if (detail.passages?.length) {
      return (
        <div className="tool-detail">
          {detail.passages.map((passage, index) => (
            <div className="passage" key={index}>
              <div className="passage-before">{passage.before}</div>
              <div className="passage-after">{passage.after}</div>
            </div>
          ))}
        </div>
      );
    }
    return (
      <MarkdownBody className="tool-detail" text={detail.body} />
    );
  }
  return (
    <div className="tool-detail">
      {detail.body.split("\n").map((line, index) => (
        <div
          key={index}
          className={cn(
            "diffline",
            line.startsWith("+") && "add",
            line.startsWith("-") && "del",
          )}
        >
          {line}
        </div>
      ))}
    </div>
  );
}
