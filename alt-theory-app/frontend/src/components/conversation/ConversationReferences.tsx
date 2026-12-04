import { useConversationContext } from "@/context/ConversationContext";
import { useApp } from "@/context/AppProvider";
import { useDraft } from "@/lib/draft";
import { sessionTitle } from "@/lib/sessionList";
import { t } from "@/i18n";

export function ConversationReferences() {
  const { draftKey, unstageSessions } = useConversationContext();
  const { draft } = useDraft(draftKey);
  const stagedSessions = draft.sessions;
  const { sessions, sessionIndex, sessionDisplayNames } = useApp();
  if (!stagedSessions.length) return null;

  return (
    <div className="staged-attachments" aria-label={t("Referenced conversations")}>
      {stagedSessions.map((id) => {
        const session = sessionIndex.byId.get(id);
        const name = session ? sessionTitle(session, sessionDisplayNames, sessions) : id;
        return (
          <span className="attachment-chip" key={id} data-tip={id}>
            <i className="ph ph-chats" aria-hidden="true" />
            <span>{name}</span>
            <button
              type="button"
              onClick={() => unstageSessions([id])}
              data-tip={t("Remove referenced conversation")}
              aria-label={t("Remove referenced conversation")}
            >
              <i className="ph ph-x" aria-hidden="true" />
            </button>
          </span>
        );
      })}
    </div>
  );
}
