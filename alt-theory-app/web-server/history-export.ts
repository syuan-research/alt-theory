import { conversationLines, type readConversationRows } from "./history-reading.js";
import { historyReference, type HistorySession } from "./local-history-sources.js";

/** Same selected rows as a direct read, with provenance suitable for forwarding. */
export function historyMarkdown(session: HistorySession, view: ReturnType<typeof readConversationRows>, exportedAt = new Date()) {
  const title = session.title.replace(/\s+/g, " ").trim();
  return [
    "# " + title, "",
    "Source: " + session.source,
    "Conversation: " + historyReference(session),
    "Exported: " + exportedAt.toISOString(),
    "Range: " + (view.rows.length ? `${view.start + 1}–${view.start + view.rows.length} of ${view.total} selected rows` : "empty"),
    "",
    ...view.rows.flatMap((row) => {
      const reference = row.rowId && historyReference({ ...session, row: row.rowId });
      const notes = view.marks.filter((note) => note.row === row.rowId && note.note);
      return [
        ...(reference ? ["### " + reference, ""] : []),
        ...conversationLines([row]),
        ...notes.map((note) => "> " + note.kind + " — " + note.note),
        "",
      ];
    }),
  ].join("\n");
}
