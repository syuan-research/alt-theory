import { conversationLines, type readConversationRows } from "./history-reading.js";
import { historyReference, type HistorySession } from "./history-ref.js";

/** Same selected rows as a direct read, with provenance suitable for forwarding. */
export function historyMarkdown(session: HistorySession, view: ReturnType<typeof readConversationRows>, exportedAt = new Date()) {
  const title = session.title.replace(/\s+/g, " ").trim();
  const notes = new Map<string, string[]>();
  for (const note of view.marks) {
    if (!note.note) continue;
    const lines = notes.get(note.row) ?? [];
    lines.push("> " + note.kind + " — " + note.note);
    notes.set(note.row, lines);
  }
  return [
    "# " + title, "",
    "Source: " + session.source,
    "Conversation: " + historyReference(session),
    "Exported: " + exportedAt.toISOString(),
    "Range: " + (view.rows.length ? `${view.start + 1}–${view.start + view.rows.length} of ${view.total} selected rows` : "empty"),
    "",
    ...view.rows.flatMap((row) => {
      const reference = row.rowId && historyReference({ ...session, row: row.rowId });
      return [
        ...(reference ? ["### " + reference, ""] : []),
        ...conversationLines([row]),
        ...(row.rowId ? notes.get(row.rowId) ?? [] : []),
        "",
      ];
    }),
  ].join("\n");
}
