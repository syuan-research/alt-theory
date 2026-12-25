import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { RunElapsed } from "@/components/conversation/RunNotes";
import { useTurnTiming } from "@/lib/turnTiming";
import { isAgentTool, type AgentReference } from "../../../../shared/agent-tool-inspection";
import { describeAgentToolInput, describeAgentToolResult } from "@/lib/agentToolCopy";
import type {
  ActiveToolState,
  StreamPart,
  ToolDetail,
  TranscriptMessage,
} from "@/api/types";
import { useApp, useAppLive } from "@/context/AppProvider";
import { useConversationContext, useTurnParts } from "@/context/ConversationContext";
import { PendingMark } from "@/components/ui/PendingMark";
import { latestMessageIndexes, type DisplayMessage } from "@/lib/conversation";
import { useShell, useShellActions } from "@/context/ShellContext";
import { MarkdownBody } from "@/components/conversation/MarkdownBody";
import { fileName, toolLabel, toolResultText } from "@/lib/tools";
import { ApprovalMark } from "./ApprovalMark";
import { QuestionCards, QuestionSummary } from "./QuestionCard";
import { fetchToolInput, fetchToolResult } from "@/api/sessions";
import { cn } from "@/lib/cn";
import { pickDirectory } from "@/lib/native";
import { shouldToggleCollapseOnClick } from "@/lib/collapseAnywhere";
import { replyStopLine, retryDroppedLine } from "@/lib/replyStop";
import { toolOutcome, type ToolOutcome } from "@/lib/toolOutcome";
import { relatedDisplayMarker } from "@/lib/sessionList";
import { groupProcessTokens, isEligibleProcessGroup, processStats, transcriptTokens, type ProcessStep, type RowPart } from "@/lib/processSteps";
import { useListHover } from "@/lib/listLocate";
import { draggableSession } from "@/lib/sessionDrag";
import { isVisibleSessionWarning } from "@/lib/manifest";
import { copyText } from "@/lib/clipboard";
import { messageTimeLabel, messageTimeRangeLabel } from "@/lib/format";
import { t } from "@/i18n";
import { autosizeTextarea } from "@/lib/autosizeTextarea";
import { useStickToBottom } from "@/hooks/useStickToBottom";
import { useEarlierRows } from "@/hooks/useEarlierRows";
import { useContextMenu } from "@/components/shell/ContextMenu";
import { useSessionActions } from "@/components/shell/sessionActions";
import { fileMenuItems } from "@/lib/fileMenu";
import { useFindTarget } from "@/lib/find";
import { useMarks } from "@/components/conversation/useMarks";
import { BookmarkAction } from "./BookmarkAction";
import { ScrubRail } from "./ScrubRail";

export function MessageList() {
  const conv = useConversationContext();
  const shell = useShell();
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
  /** A released rail jump to a row not loaded yet: loads down to it, then scrolls. */
  const [jumpTo, setJumpTo] = useState<string | null>(null);

  const { latestUserIndex, latestAssistantIndex } = useMemo(
    () => latestMessageIndexes(messages),
    [messages],
  );
  const turnTiming = useTurnTiming(conv.sessionId, conv.serverRunning);

  // Every user row of the conversation, loaded or not (WP 2.2 ii).
  const userRows = conv.userRows;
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
  // A row asked for from elsewhere (the collection pane), once its conversation is on show.
  const asked = shell.pendingRowJump;
  const { clearRowJump } = shell;
  const hasRows = messages.length > 0;
  useEffect(() => {
    if (!asked || asked.sessionId !== conv.sessionId || !hasRows) return;
    clearRowJump();
    setJumpTo(asked.row);
  }, [asked, conv.sessionId, hasRows, clearRowJump]);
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
        turnDurationMs={!conv.isRunning ? turnTiming.lastMs : null}
      />
      <StreamPartsView parts={streamParts} />
      <QuestionCards />
      <TurnChangesCard />
      {marks.menu}
    </div>
    <ScrubRail
      sessionId={conv.sessionId}
      userRows={userRows}
      containerRef={containerRef}
      stickToBottomRef={stickToBottomRef}
      scrollToRow={scrollToRow}
      onJumpUnloaded={(rowId) => {
        setJumpTo(rowId);
        conv.loadEarlier(rowId);
      }}
    />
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
  turnDurationMs = null,
}: {
  messages: DisplayMessage[];
  latestUserIndex: number;
  latestAssistantIndex: number;
  isRunning: boolean;
  /** Absent in the right pane — bubbles render identically, no branching. */
  actions?: TranscriptActions;
  /** How long the last finished run took (this app run only), if known. */
  turnDurationMs?: number | null;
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
  const rowKey = (index: number, suffix: string) => {
    const message = messages[index];
    return `${message.rowId ?? `${index}-${message.timestamp ?? message.text.slice(0, 12)}`}#${suffix}`;
  };
  const entryAt = (index: number, part: RowPart = "full") => {
    const message = messages[index];
    return (
      <TranscriptEntry
        // The server's stable row id (one entry can make several rows); a
        // pending bubble keys by its request, so the swap to the settled row
        // is one replacement, not a reshuffle.
        key={rowKey(index, part)}
        part={part}
        message={message}
        isLatestUser={index === latestUserIndex}
        isLatestAssistant={index === latestAssistantIndex}
        onContinueOutput={index === latestAssistantIndex && index > latestUserIndex && !isRunning
          ? actions?.onContinueOutput : undefined}
        isDuplicateToolCall={false}
        isRunning={isRunning}
        actions={actions}
      />
    );
  };
  const allTokens = useMemo(
    () => transcriptTokens(
      messages,
      messages.map((_, index) => index).filter((index) => !duplicateToolCall[index]),
    ),
    [messages, duplicateToolCall],
  );
  const lastProcessIndex = useMemo(() => {
    for (let index = allTokens.length - 1; index >= 0; index -= 1) {
      const token = allTokens[index];
      if (token.kind === "process") return token.index;
    }
    return -1;
  }, [allTokens]);
  const liveTail = useMemo(() => {
    if (!isRunning) return null;
    const last = allTokens[allTokens.length - 1];
    return last?.kind === "process" ? `${last.index}:${last.part}` : null;
  }, [isRunning, allTokens]);

  const renderSpans = (indexes: number[]) => {
    const visible = indexes.filter((index) => !duplicateToolCall[index]);
    const pieces = groupProcessTokens(transcriptTokens(messages, visible));
    return pieces.map((piece) => {
      if (piece.kind === "row") return entryAt(piece.index, piece.part);
      const steps: ProcessStep[] = piece.tokens.map((token) => ({
        part: token.part,
        message: messages[token.index],
      }));
      const lastToken = piece.tokens[piece.tokens.length - 1];
      const live = liveTail !== null && `${lastToken.index}:${lastToken.part}` === liveTail;
      const durationMs = !isRunning && piece.tokens.some((token) => token.index === lastProcessIndex)
        ? turnDurationMs
        : null;
      return (
        <ProcessGroup
          key={`proc-${rowKey(piece.tokens[0].index, "process")}`}
          steps={steps}
          live={live}
          durationMs={durationMs}
        >
          {piece.tokens.map((token) => {
            if (token.part === "thinking") {
              return (
                <ProcessThinking
                  key={rowKey(token.index, "thinking")}
                  message={messages[token.index]}
                />
              );
            }
            return entryAt(token.index, "full");
          })}
        </ProcessGroup>
      );
    });
  };

  const nodes: ReactNode[] = [];
  let pending: number[] = [];
  const flushPending = () => {
    if (!pending.length) return;
    nodes.push(...renderSpans(pending));
    pending = [];
  };
  segments.forEach((segment) => {
    if (segment.kind === "solo") {
      pending.push(segment.index);
      return;
    }
    flushPending();
    nodes.push(
      <div
        key={`range-${messages[segment.indexes[0]].rowId ?? segment.indexes[0]}`}
        className={`reply-range ${segment.cause}`}
      >
        {renderSpans(segment.indexes)}
        <div className="reply-range-line" data-find-skip="">{replyStopLine(segment.cause)}</div>
      </div>,
    );
  });
  flushPending();
  return nodes;
});

/** One quiet run of tool/thinking rows; finished runs of 3+ steps get a summary above. */
function ProcessGroup({
  steps,
  live,
  durationMs,
  children,
}: {
  steps: ProcessStep[];
  live: boolean;
  durationMs: number | null;
  children: ReactNode;
}) {
  const { processExpanded } = useShellActions();
  const stats = useMemo(() => processStats(steps), [steps]);
  const eligible = isEligibleProcessGroup(steps.length, !live);
  const [override, setOverride] = useState<boolean | null>(null);
  const open = eligible ? (override ?? processExpanded) : true;
  const totalMs = eligible && durationMs != null && durationMs > 5000 ? durationMs : null;
  const stamps = steps
    .map((step) => step.message.timestamp)
    .filter((value): value is string => Boolean(value));
  const timeRange = messageTimeRangeLabel(stamps[0], stamps[stamps.length - 1]);
  const durationLabel = durationMs != null
    ? t("Total time {seconds} seconds", { seconds: Math.max(1, Math.round(durationMs / 1000)) })
    : null;
  const timeTip = [timeRange, durationLabel].filter(Boolean).join("\n") || undefined;
  const parts: string[] = [];
  if (stats.thinking) parts.push(t("{count} thinking", { count: stats.thinking }));
  if (stats.read) parts.push(t("{count} reads", { count: stats.read }));
  if (stats.edit) parts.push(t("{count} edits", { count: stats.edit }));
  if (stats.commands) parts.push(t("{count} commands", { count: stats.commands }));
  if (stats.subagents) parts.push(t("{count} subagents", { count: stats.subagents }));
  if (stats.other) parts.push(t("{count} steps", { count: stats.other }));
  if (totalMs != null) parts.push(t("Total time {seconds} seconds", { seconds: Math.round(totalMs / 1000) }));
  if (!parts.length) parts.push(t("{count} steps", { count: steps.length }));
  return (
    <div className={cn("proc-group", eligible && !open && "collapsed")}>
      {eligible ? (
        <button
          type="button"
          className="proc-summary"
          aria-expanded={open}
          data-tip={timeTip}
          onClick={() => setOverride(!open)}
        >
          <i className={open ? "ph ph-caret-down" : "ph ph-caret-right"} aria-hidden="true" />
          <span className="proc-summary-text">
            {parts.map((part, index) => (
              <Fragment key={part}>{index > 0 ? <span className="dot"> · </span> : null}{part}</Fragment>
            ))}
          </span>
        </button>
      ) : null}
      {open ? <div className="proc-rows">{children}</div> : null}
    </div>
  );
}

export function StreamPartsView({
  parts,
}: {
  parts: StreamPart[];
}) {
  const shell = useShellActions();
  const nodes: ReactNode[] = [];
  let group: ReactNode[] = [];
  let groupKey = 0;
  const flush = () => {
    if (!group.length) return;
    nodes.push(
      <div key={`live-proc-${groupKey++}`} className="proc-group proc-group-live">
        <div className="proc-rows">{group}</div>
      </div>,
    );
    group = [];
  };
  parts.forEach((part, index) => {
    if (part.kind === "text") {
      flush();
      nodes.push(<AssistantBubble key={`sp-${index}`} text={part.text} streaming />);
      return;
    }
    if (part.kind === "thinking") {
      group.push(
        <ThinkingBlock
          key={`sp-${index}`}
          text={part.text}
          defaultOpen={shell.thinkingExpanded}
        />,
      );
      return;
    }
    if (part.kind === "notice") {
      flush();
      nodes.push(<div key={`sp-${index}`} className="reply-stop" data-find-skip="">{retryDroppedLine()}</div>);
      return;
    }
    group.push(<ToolLine key={part.tool.callId} tool={part.tool} />);
  });
  flush();
  return nodes;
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
  const shell = useShellActions();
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
            // Resolve relative tool paths against the conversation's primary
            // folder so the desktop reader receives a real absolute path and
            // reuses the same open-file identity as Changes and file links.
            if (conv.sessionId) {
              const resolvedPath = absoluteOrWorkspacePath(file.path, conv.workspacePrimaryDir);
              shell.openTarget({ kind: "change", sessionId: conv.sessionId, path: resolvedPath, title: file.path });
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

function fileRowMenu(path: string, shell: ReturnType<typeof useShellActions>, menu: ReturnType<typeof useContextMenu>) {
  return menu.bind(() => fileMenuItems(path, () => shell.revealWorkspacePath(path)));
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

function toolVisual(
  outcome: ToolOutcome,
  shellFailure?: TranscriptMessage["shellFailure"],
): { icon: string; tone: "danger" | "ok" | "running" | "pending" } {
  if (outcome === "failed") {
    if (shellFailure === "aborted") return { icon: "ph ph-minus", tone: "pending" };
    if (shellFailure === "blocked") return { icon: "ph ph-prohibit", tone: "pending" };
  }
  return { icon: TOOL_ICON[outcome], tone: TOOL_TONE[outcome] };
}

/** Tool timing, remembered per call while this app runs; history reloads show none. */
const toolRunStart = new Map<string, number>();
const toolRunDuration = new Map<string, number>();

function formatSeconds(ms: number): string {
  return t("{count} seconds", { count: Math.max(1, Math.round(ms / 1000)) });
}

function AgentReferenceLink({ agent }: { agent: AgentReference }) {
  const shell = useShellActions();
  const app = useApp();
  const menu = useContextMenu();
  const sessionActions = useSessionActions();
  const [unavailable, setUnavailable] = useState(false);
  // Hovering shows where the agent is in the conversation list; leaving puts the list back.
  const listHover = useListHover();
  const listed = agent.sessionId ? app.sessionIndex.byId.get(agent.sessionId) : undefined;
  const familyId = listed ? app.sessionIndex.familyKeyOf(listed) : undefined;
  const tooltip = (() => {
    if (!listed) return undefined;
    const lines: string[] = [];
    if (listed.model) {
      const base = listed.provider ? `${listed.provider} / ${listed.model}` : listed.model;
      lines.push(listed.thinkingLevel ? `${base} · ${listed.thinkingLevel}` : base);
    }
    const usage = listed.contextUsage;
    if (usage) {
      if (usage.percent !== null) {
        const pct = Math.max(0, Math.min(100, Math.round(usage.percent)));
        const tokens = usage.tokens ?? 0;
        lines.push(`Context ${pct}% full — ${tokens.toLocaleString()} of ${usage.contextWindow.toLocaleString()} tokens.`);
      } else {
        lines.push(t("Context usage is unknown until the next reply."));
      }
    }
    return lines.length ? lines.join("\n") : undefined;
  })();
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
    <button type="button" className="agent-reference" data-tip={tooltip} onClick={(event) => {
      event.preventDefault();
      event.stopPropagation();
      void open();
    }}
      {...menu.bind(
        () => (agent.sessionId ? sessionActions.buildMenu(listed ?? agent.sessionId, { surface: "reference" }) : []),
        { stopPropagation: true, enabled: Boolean(agent.sessionId) },
      )}
      {...draggableSession(agent.sessionId, agentDisplay(app, agent).alias)}
      {...listHover(agent.sessionId, familyId)}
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
  const child = agent.sessionId ? app.sessionIndex.byId.get(agent.sessionId) : undefined;
  const alias = (agent.sessionId && app.sessionDisplayNames[agent.sessionId]?.alias) || child?.alias || agent.label;
  return { child, alias };
}

function SubagentActionLabel({ agent }: { agent: NonNullable<TranscriptMessage["subagentAction"]> }) {
  const app = useApp();
  const appLive = useAppLive();
  const { sessionReady } = useConversationContext();
  const { child } = agentDisplay(app, agent);
  const marker = child && relatedDisplayMarker(child, app.sessions);
  // The name alone; the marker or the ID stands in when there is none.
  const name = (agent.sessionId && app.sessionDisplayNames[agent.sessionId]?.alias) || agent.label || marker || agent.sessionId;
  const active = appLive.subagentDispatches[agent.sessionId];
  const dispatch = sessionReady && active?.id === agent.dispatchId ? active : undefined;
  const since = dispatch?.startedAt;
  const outcome = (agent.dispatchId && appLive.subagentOutcomes[agent.dispatchId]) || agent.outcome;
  const durationMs = agent.dispatchId ? appLive.subagentDurations[agent.dispatchId] : undefined;
  const label = agent.kind === "spawn" ? t("Created subagent {name}", { name: AGENT_LABEL_SLOT })
    : agent.kind === "resume" ? t("Resumed {name}", { name: AGENT_LABEL_SLOT })
    : t("Sent a message to {name}", { name: AGENT_LABEL_SLOT });
  return (
    <>
      <i className={dispatch ? TOOL_ICON.running : TOOL_ICON[outcome === "failed" ? "failed" : "finished"]} />
      {linkInAgentLabel(label, { sessionId: agent.sessionId, label: name })}
      {dispatch ? (
        <>
          {" · "}{since == null ? t("Queued")
            : child?.runStatus === "awaiting-approval" ? t("Waiting for your approval…") : t("Running")}
          {since != null && <>{" "}<RunElapsed since={since} /></>}
        </>
      ) : outcome ? (
        <>
          {" · "}{t(outcome === "failed" ? "Failed" : outcome === "stopped" ? "Stopped" : "Completed")}
          {durationMs != null && durationMs >= 1000 ? <span className="tool-elapsed">{" · "}{formatSeconds(durationMs)}</span> : null}
        </>
      ) : null}
    </>
  );
}

function ToolLine({ tool }: { tool: ActiveToolState }) {
  const { discovery } = useApp();
  const preparing = tool.status === "preparing";
  const runningNow = preparing || tool.status === "running";
  const outcome = toolOutcome({ running: runningNow, success: tool.success });
  const visual = toolVisual(outcome, tool.shellFailure);
  const [now, setNow] = useState(() => Date.now());
  const [startedAt, setStartedAt] = useState<number | null>(() => toolRunStart.get(tool.callId) ?? null);
  const [recordedDuration, setRecordedDuration] = useState<number | null>(() => toolRunDuration.get(tool.callId) ?? null);
  useEffect(() => {
    if (runningNow) {
      let start = toolRunStart.get(tool.callId);
      if (start == null) {
        start = Date.now();
        toolRunStart.set(tool.callId, start);
        toolRunDuration.delete(tool.callId);
      }
      setStartedAt(start);
      setNow(Date.now());
      return;
    }
    const start = toolRunStart.get(tool.callId);
    if (start != null) {
      const duration = Date.now() - start;
      toolRunStart.delete(tool.callId);
      toolRunDuration.set(tool.callId, duration);
      setRecordedDuration(duration);
    } else {
      setRecordedDuration(toolRunDuration.get(tool.callId) ?? null);
    }
  }, [tool.callId, runningNow]);
  useEffect(() => {
    if (!runningNow) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [runningNow]);
  const elapsed = runningNow
    ? (startedAt != null ? Math.max(0, now - startedAt) : 0)
    : (recordedDuration ?? 0);
  const showElapsed = runningNow ? elapsed >= 2000 : elapsed >= 3000;
  if (tool.question) return <QuestionSummary question={tool.question} />;
  return (
    <SysLine tool toolName={tool.toolName} filePath={toolFilePath(tool.toolName, tool.path)}
      detail={outcome === "running" ? null : tool.detail} tone={visual.tone}
      nestedCalls={tool.nestedCalls}
      input={tool.input ? { text: tool.input, agent: tool.subagentAction ?? tool.agentRefs?.[0] } : undefined}
      result={tool.result ? { text: tool.result, truncated: false } : undefined}>
      {tool.subagentAction ? <SubagentActionLabel agent={tool.subagentAction} /> : (
        <>
          <i className={visual.icon} />
          {preparing
            ? tool.toolName === "write" ? t("Preparing to write…") : t("Preparing to edit…")
            : toolLabelWithAgents(tool.toolName, tool.agentRefs, (target) => toolLabel(tool.toolName, tool.path, tool.detail, outcome,
              discovery?.skills.find((skill) => skill.name === tool.detail?.skillName)?.displayName, target, tool.shellFailure))}
        </>
      )}
      <NestedCallsBadge calls={tool.nestedCalls} />
      <BackgroundCommandInline commandId={tool.backgroundCommandId} />
      {tool.progressText ? ` — ${tool.progressText}` : ""}
      {showElapsed ? <span className="tool-elapsed">{" · "}{formatSeconds(elapsed)}</span> : null}
      <ApprovalMark approval={tool.approval} />
    </SysLine>
  );
}

function CollapseAnywhereDetails({
  className,
  summary,
  summaryProps,
  summaryTip,
  children,
  defaultOpen = false,
  findSkip = false,
  whenOpen,
}: {
  className?: string;
  summary: ReactNode;
  summaryProps?: Pick<React.HTMLAttributes<HTMLElement>, "onContextMenu" | "onKeyDown">;
  /** Hover time (or other note) on the summary line. */
  summaryTip?: string;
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
      <summary {...summaryProps} data-tip={summaryTip}>{summary}</summary>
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
  timestamp,
}: {
  text: string;
  defaultOpen: boolean;
  complete?: boolean;
  markRow?: string;
  timestamp?: string | null;
}) {
  return (
    <CollapseAnywhereDetails
      className={complete ? "think-block think-done" : "think-block"}
      defaultOpen={defaultOpen}
      findSkip={!complete}
      summaryTip={messageTimeLabel(timestamp) ?? undefined}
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

/** A settled thinking step inside a process run (always complete). */
function ProcessThinking({ message }: { message: DisplayMessage }) {
  const { thinkingExpanded } = useShellActions();
  const markRow = message.entryId ? message.rowId : undefined;
  return (
    <ThinkingBlock
      text={message.thinking ?? ""}
      defaultOpen={thinkingExpanded}
      complete
      markRow={markRow && `${markRow}#thinking`}
      timestamp={message.timestamp}
    />
  );
}

/**
 * Per-message actions follow the conversation displayed in either pane.
 */
export interface TranscriptActions {
  onEdit: (text: string, entryId: string | null) => boolean;
  onPrepareCompare: (text: string, entryId: string | null) => boolean;
  onRetry: () => boolean;
  onContinueOutput: () => boolean;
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
    onContinueOutput: () => Boolean(latest.current.sessionId) && latest.current.prompt(t("Continue output")),
    isReplacementEdit: (entryId) => Boolean(entryId && recoveryEntryId === entryId),
  }), [recoveryEntryId]);
}

export function TranscriptEntry({
  message,
  part = "full",
  isLatestUser,
  isLatestAssistant = false,
  onContinueOutput,
  isDuplicateToolCall = false,
  isRunning = false,
  actions,
}: {
  message: DisplayMessage;
  /** "reply" renders only the answer of a row whose thinking is in the process run. */
  part?: RowPart;
  isLatestUser: boolean;
  isLatestAssistant?: boolean;
  onContinueOutput?: () => boolean;
  /** Precomputed by SettledMessages: a later row for an already-shown call. */
  isDuplicateToolCall?: boolean;
  isRunning: boolean;
  actions?: TranscriptActions;
}) {
  const { thinkingExpanded } = useShellActions();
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
        timestamp={message.timestamp}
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
    const emptyCut = message.stopReason === "length" && !message.text.trim();
    const stopLine = emptyCut ? t("Output limit reached before the reply began.")
      : message.stopReason === "length" ? replyStopLine("length") : null;
    return (
      <>
        {part === "full" && message.thinking ? (
          <ThinkingBlock
            text={message.thinking}
            defaultOpen={thinkingExpanded}
            complete
            markRow={markRow && `${markRow}#thinking`}
            timestamp={message.timestamp}
          />
        ) : null}
        <AssistantBubble text={message.text} markRow={markRow} latest={isLatestAssistant} timestamp={message.timestamp} />
        {stopLine ? (
          <div className="reply-stop" data-find-skip="">
            {stopLine}
            {emptyCut && onContinueOutput ? (
              <button type="button" className="link-btn" onClick={onContinueOutput}>{t("Continue output")}</button>
            ) : null}
          </div>
        ) : null}
      </>
    );
  }

  if (message.role === "tool") {
    if (isDuplicateToolCall) return null;
    if (message.question) {
      return <QuestionSummary question={message.question} isRunning={isRunning} />;
    }
    const outcome = toolOutcome({ success: message.success });
    const visual = toolVisual(outcome, message.shellFailure);
    const approval = message.approval;
    const resultText = toolResultText(message);
    const recordedDuration = message.toolCallId ? toolRunDuration.get(message.toolCallId) : undefined;
    return (
      <SysLine
        tool
        toolName={message.toolName}
        timestamp={message.timestamp}
        filePath={toolFilePath(message.toolName, message.toolPath)}
        tone={visual.tone}
        detail={message.toolDetail}
        nestedCalls={message.nestedCalls}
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
            <i className={visual.icon} />
            {toolLabelWithAgents(message.toolName ?? "", message.agentRefs, (target) => toolLabel(
              message.toolName || message.text || "tool",
              message.toolPath,
              message.toolDetail,
              outcome,
              discovery?.skills.find((skill) => skill.name === message.toolDetail?.skillName)?.displayName,
              target,
              message.shellFailure,
            ))}
          </>
        )}
        <NestedCallsBadge calls={message.nestedCalls} />
        <BackgroundCommandInline commandId={message.backgroundCommandId} />
        <ApprovalMark approval={approval} />
        {recordedDuration != null && recordedDuration >= 3000 ? (
          <span className="tool-elapsed">{" · "}{formatSeconds(recordedDuration)}</span>
        ) : null}
      </SysLine>
    );
  }

  if (message.role === "system") {
    if (message.marker === "imported-context") {
      return (
        <CollapseAnywhereDetails
          className="think-block"
          summaryTip={messageTimeLabel(message.timestamp) ?? undefined}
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
          summaryTip={messageTimeLabel(message.timestamp) ?? undefined}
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
        <SysLine timestamp={message.timestamp}>
          <i className="ph ph-users-three" />
          {sender ? <><AgentReferenceLink agent={{ sessionId: sender.sessionId, label: sender.from === "lead" ? t("lead") : sender.from }} />{suffix}</>
            : message.text}
        </SysLine>
      );
    }
    return (
      <SysLine timestamp={message.timestamp}>
        <i className="ph ph-info" />
        {message.text}
      </SysLine>
    );
  }

  return <AssistantBubble text={message.text} timestamp={message.timestamp} />;
}

function UserBubble({
  rowId,
  text,
  skill,
  timestamp,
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
  timestamp?: string | null;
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
  const timeLabel = messageTimeLabel(timestamp);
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
          onClick={() => void copyText(trimmed)}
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
        {timeLabel ? <span className="msg-time" data-tip={timeLabel}>{timeLabel}</span> : null}
      </div>
    </div>
  );
}

export function AssistantBubble({
  text,
  streaming,
  markRow,
  latest = false,
  timestamp,
}: {
  text: string;
  streaming?: boolean;
  markRow?: string;
  /** The latest reply keeps its actions shown; the others show them on hover. */
  latest?: boolean;
  timestamp?: string | null;
}) {
  // v0.5 streams raw text (no trim) so trailing newlines do not thrash layout.
  const raw = text || "";
  const trimmed = raw.trim();
  if (streaming ? !raw : !trimmed) return null;
  const body = streaming ? raw : trimmed;
  const timeLabel = messageTimeLabel(timestamp);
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
            onClick={() => void copyText(trimmed)}
          >
            <i className="ph ph-copy" aria-hidden="true" />
          </button>
          {markRow ? <BookmarkAction row={markRow} /> : null}
          {timeLabel ? <span className="msg-time" data-tip={timeLabel}>{timeLabel}</span> : null}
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

function BackgroundCommandInline({ commandId, toolCallId }: { commandId?: string; toolCallId?: string }) {
  const conv = useConversationContext();
  const [showOutput, setShowOutput] = useState(false);
  const [outputText, setOutputText] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const cmd = (commandId || toolCallId)
    ? conv.backgroundCommands.find(
        (item) =>
          (commandId && item.id === commandId) ||
          (toolCallId && item.toolCallId === toolCallId),
      )
    : undefined;
  const running = cmd?.status === "running";

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  if (!cmd || !cmd.yielded) return null;

  const elapsedMs = Math.max(0, (cmd.endedAt ?? now) - cmd.startedAt);
  const statusLabel =
    cmd.status === "running"
      ? t("Running in background")
      : cmd.status === "completed"
        ? t("Completed")
        : cmd.status === "stopped"
          ? t("Stopped")
          : t("Failed");

  const toggleOutput = async (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (showOutput) {
      setShowOutput(false);
      return;
    }
    setShowOutput(true);
    try {
      const res = await fetch(`/api/commands/${encodeURIComponent(cmd.id)}/output?offset=0`, { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as { output?: string };
        setOutputText(data.output ?? cmd.tailPreview ?? "");
      } else {
        setOutputText(cmd.tailPreview ?? "");
      }
    } catch {
      setOutputText(cmd.tailPreview ?? "");
    }
  };

  const stopCommand = async (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (stopping) return;
    setStopping(true);
    try {
      await fetch(`/api/commands/${encodeURIComponent(cmd.id)}/stop`, { method: "POST" });
    } finally {
      setStopping(false);
    }
  };

  return (
    <span className="bg-cmd-inline">
      <span className={cn("bg-cmd-badge", `bg-cmd-${cmd.status}`)}>
        {" · "}{statusLabel}
        {cmd.exitCode != null && cmd.status !== "running" ? ` (${cmd.exitCode})` : ""}
        {` · ${formatSeconds(elapsedMs)}`}
      </span>
      {running && cmd.lastLine ? <span className="bg-cmd-last-line"> — {cmd.lastLine}</span> : null}
      <button type="button" className="bg-cmd-action" onClick={(e) => { void toggleOutput(e); }}>
        {showOutput ? t("Hide output") : t("View output")}
      </button>
      {running ? (
        <button type="button" className="bg-cmd-action danger" disabled={stopping} onClick={(e) => { void stopCommand(e); }}>
          {stopping ? t("Stopping…") : t("Stop")}
        </button>
      ) : null}
      {showOutput ? (
        <pre className="bg-cmd-output" onClick={(e) => e.stopPropagation()}>
          {outputText !== null ? (outputText || t("(no output)")) : (cmd.tailPreview || t("Loading…"))}
        </pre>
      ) : null}
    </span>
  );
}

function NestedCallsBadge({ calls }: { calls?: TranscriptMessage["nestedCalls"] }) {
  if (!calls?.length) return null;
  const failed = calls.filter((c) => c.status === "failed").length;
  const label = calls.length === 1
    ? failed > 0 ? t("1 call (1 failed)") : t("1 call")
    : failed > 0
      ? t("{count} calls ({failed} failed)", { count: calls.length, failed })
      : t("{count} calls", { count: calls.length });
  return <span className={cn("nested-calls-count", failed > 0 && "danger")}>{" · "}{label}</span>;
}

function NestedCallsList({ calls }: { calls: NonNullable<TranscriptMessage["nestedCalls"]> }) {
  return (
    <div className="nested-calls">
      {calls.map((call, idx) => {
        const icon = call.status === "finished" ? TOOL_ICON.finished
          : call.status === "failed" ? TOOL_ICON.failed
          : call.status === "cancelled" ? TOOL_ICON.pending
          : TOOL_ICON.running;
        const tone = call.status === "finished" ? "ok"
          : call.status === "failed" ? "danger"
          : call.status === "cancelled" ? "pending"
          : "running";
        const outcome: ToolOutcome = call.status === "finished" ? "finished"
          : call.status === "failed" ? "failed"
          : call.status === "cancelled" ? "pending"
          : "running";
        const label = toolLabel(call.toolName, call.path, null, outcome);
        return (
          <div key={`${call.callId}-${idx}`} className={cn("nested-call-row", `nested-call-${tone}`)}>
            <i className={icon} aria-hidden="true" />
            <span className="nested-call-main">
              <span className="nested-call-label">{label}</span>
              {call.args && !call.path ? <code className="nested-call-args">{call.args}</code> : null}
              {call.progressText ? <span className="nested-call-progress"> — {call.progressText}</span> : null}
              {call.durationMs != null && call.durationMs >= 1000 ? (
                <span className="tool-elapsed">{" · "}{formatSeconds(call.durationMs)}</span>
              ) : null}
              <BackgroundCommandInline commandId={call.backgroundCommandId} toolCallId={call.callId} />
              {call.error ? <div className="nested-call-error">{call.error}</div> : null}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function SysLine({
  children,
  tone,
  detail,
  nestedCalls,
  input,
  result,
  tool = false,
  toolName,
  filePath,
  timestamp,
}: {
  children: React.ReactNode;
  tone?: "danger" | "ok" | "running" | "pending";
  /** When present the line becomes expandable — see ToolDetailBody. */
  detail?: ToolDetail | null;
  nestedCalls?: TranscriptMessage["nestedCalls"];
  input?: ToolInput;
  /** The call's result (B3): shown under the detail once expanded. */
  result?: { text: string; truncated: boolean; toolCallId?: string; entryId?: string | null };
  /** Tool rows are searchable with Ctrl+F; system lines (warnings,
   *  notices) are chrome and stay out (owner 2026-09-24). */
  tool?: boolean;
  toolName?: string;
  filePath?: string;
  timestamp?: string | null;
}) {
  const conv = useConversationContext();
  const shell = useShellActions();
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
  const shownInput = agentTool || (!shownDetail && !result && !nestedCalls?.length) ? input : undefined;
  const timeTip = messageTimeLabel(timestamp) ?? undefined;
  if (!shownDetail && !result && !shownInput && !nestedCalls?.length) {
    return <div {...fileActions} tabIndex={path ? 0 : undefined} className={className} data-tip={timeTip} data-find-skip={tool ? undefined : ""}>{children}{menu.element}</div>;
  }
  return (
    <>
      <CollapseAnywhereDetails
        className={cn(className, "sys-detail")}
        summary={children}
        summaryProps={fileActions}
        summaryTip={timeTip}
        findSkip={!tool}
        whenOpen={() => <>
          {nestedCalls?.length ? <NestedCallsList calls={nestedCalls} /> : null}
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
