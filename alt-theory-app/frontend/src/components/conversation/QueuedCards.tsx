import { useState } from "react";
import { useConversationContext } from "@/context/ConversationContext";
import { t } from "@/i18n";

/**
 * Pi's queue for the conversation drawn here (card 11): texts waiting for the
 * next API call. Edit and delete both take the message out of the queue; only
 * edit puts it back (text and staged paths) in that conversation's draft,
 * then calls `onEdit`. The card goes when the server's queue says so.
 */
export function QueuedCards({ onEdit }: { onEdit?: () => void }) {
  const conversation = useConversationContext();
  const [retracting, setRetracting] = useState<string | null>(null);
  const { jumping, stopping } = conversation.runState;
  if (conversation.queuedTexts.length === 0) return null;
  const queueBusy = jumping !== null || stopping || retracting !== null;
  const recall = async (text: string, toEditor: boolean) => {
    if (queueBusy) return;
    setRetracting(text);
    try {
      const retracted = await conversation.retractQueued(text, toEditor);
      if (toEditor && retracted !== null) onEdit?.();
    } finally {
      setRetracting(null);
    }
  };
  return (
    <div className="queued-prompts" aria-label={t("Queued messages")}>
      {conversation.queuedTexts.map((text, index) => (
        <div className="queued-prompt" key={`${index}:${text}`}>
          <i className="ph ph-clock" aria-hidden="true" />
          <span className="queued-prompt-text" data-tip={text}>
            {text}
          </span>
          {text === jumping || text === retracting ? (
            <span role="status">
              {text === jumping ? t("Jumping the queue…") : t("Removing from the queue…")}
            </span>
          ) : null}
          <button
            type="button"
            className="queued-prompt-action"
            disabled={queueBusy}
            onClick={() => void recall(text, true)}
          >
            {t("Edit")}
          </button>
          <button
            type="button"
            className="queued-prompt-action"
            disabled={queueBusy}
            onClick={() => conversation.sendQueuedNow(text)}
          >
            {t("Jump the queue")}
          </button>
          <button
            type="button"
            className="queued-prompt-action"
            disabled={queueBusy}
            onClick={() => void recall(text, false)}
            data-tip={t("Delete")}
            aria-label={t("Delete")}
          >
            <i className="ph ph-trash" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
