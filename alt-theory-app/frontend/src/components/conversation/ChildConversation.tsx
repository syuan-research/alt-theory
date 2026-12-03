import { useEffect, useMemo, useRef } from "react";
import type { ServerMessage } from "@/api/types";
import { useApp } from "@/context/AppProvider";
import { useShell } from "@/context/ShellContext";
import { ConversationScope, useConversationContext, useTurnParts } from "@/context/ConversationContext";
import { useMainView } from "@/context/MainView";
import { useConversation } from "@/hooks/useConversation";
import { useStickToBottom } from "@/hooks/useStickToBottom";
import { useEarlierRows } from "@/hooks/useEarlierRows";
import { useFindTarget } from "@/lib/find";
import { useMarks } from "@/components/conversation/useMarks";
import { SettledMessages, StreamPartsView, useTranscriptActions } from "@/components/conversation/MessageList";
import { updateDraft } from "@/lib/draft";
import { Composer } from "./Composer";

/**
 * A conversation other than the one in the center: a branch shown beside it for
 * comparison, a BTW side chat, or a subagent. Same conversation module,
 * same bubbles and shared composer pieces as the main conversation — only the
 * width and the header line differ. Message actions use this pane's conversation.
 */
export function ChildConversation({ sessionId }: { sessionId: string }) {
  const app = useApp();
  const shell = useShell();
  const main = useMainView();
  const { conversation, parts } = useConversation({
    sessionId,
    enabled: true,
    onMessage: (message: ServerMessage) => {
      switch (message.type) {
        case "branch_created":
          {
            const seed = conversation.requests.find((request) => request.status === "sent" && request.seed)?.seed;
            if (seed) updateDraft(message.payload.sessionId, (draft) => ({ ...draft, text: seed.text }));
          }
          shell.openTarget({ kind: "conversation", sessionId: message.payload.sessionId });
          void app.refreshSessions();
          break;
        case "related_session_created":
          // A subagent spawned from this pane never opens the rail; its
          // Related row is the feedback. btw/helper keep taking over.
          if (message.payload.purpose !== "subagent") {
            const seed = conversation.requests.find((request) =>
              request.status === "sent" && request.seed && request.message.type === "create_related_session")?.seed;
            if (seed) main.seedChild({ sessionId: message.payload.sessionId, ...seed });
            shell.openTarget({ kind: "conversation", sessionId: message.payload.sessionId });
          }
          void app.refreshSessions();
          break;
        default:
          break;
      }
    },
  });
  return (
    <ConversationScope conversation={conversation} parts={parts}>
      <ChildPane sessionId={sessionId} />
    </ConversationScope>
  );
}

function ChildPane({ sessionId }: { sessionId: string }) {
  const main = useMainView();
  const conversation = useConversationContext();
  const actions = useTranscriptActions();
  const parts = useTurnParts();
  const { messages, isRunning: running } = conversation;
  const { containerRef: messagesRef, onScroll } = useStickToBottom([messages, parts]);
  const earlier = useEarlierRows(messagesRef, messages, conversation);
  useFindTarget(messagesRef, earlier.findSpec);
  const marks = useMarks(messagesRef, sessionId, (reason) => reportError(reason));

  const reportError = (reason: unknown) =>
    conversation.notify({
      kind: "text",
      text: reason instanceof Error ? reason.message : String(reason),
      icon: "warning",
      warn: true,
    });

  // A BTW opened with a question already typed asks it straight away
  // instead of greeting the user with "what can I help with?".
  const seed = main.childSeed;
  const seedSentRef = useRef(false);
  useEffect(() => {
    if (!seed || seed.sessionId !== sessionId || seedSentRef.current) return;
    if (!conversation.sessionReady) return;
    seedSentRef.current = true;
    main.clearChildSeed();
    if (seed.autoSend) conversation.prompt(seed.text);
    else conversation.setDraftText(seed.text);
  }, [conversation, main, seed, sessionId]);

  const latestUserIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === "user") return i;
    }
    return -1;
  }, [messages]);
  const latestAssistantIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === "assistant") return i;
    }
    return -1;
  }, [messages]);

  return (
    <div className="child-conv panel">

      <div
        className="msgs child-msgs"
        ref={messagesRef}
        onScroll={(event) => {
          onScroll(event);
          earlier.onScroll();
        }}
        onContextMenu={marks.onContextMenu}
        onClick={marks.onClick}
        onMouseUp={marks.onMouseUp}
      >
        <SettledMessages
          messages={messages}
          latestUserIndex={latestUserIndex}
          latestAssistantIndex={latestAssistantIndex}
          isRunning={running}
          actions={actions}
        />
        <StreamPartsView parts={parts} />
        {marks.menu}
      </div>

      <Composer variant="live" placement="right" />
    </div>
  );
}
