import type { DragEvent } from "react";
import { t } from "@/i18n";

export function promptWithSessionReferences(text: string, sessions: string[]): string {
  const references = sessions.map((id) => t("Session ID: {id}", { id })).join("\n");
  return [text, references].filter(Boolean).join("\n\n");
}

/** A dragged conversation carries its session ID under this type. */
export const SESSION_MIME = "text/alt-theory-session";

/** Whether a drag event carries a conversation (safe to check during `onDragOver`). */
export function hasDraggedSession(event: DragEvent): boolean {
  return event.dataTransfer.types.includes(SESSION_MIME);
}

/** The conversation being dropped, if any. */
export function draggedSession(event: DragEvent): string | null {
  if (!hasDraggedSession(event)) return null;
  return event.dataTransfer.getData(SESSION_MIME) || null;
}

/** Canonical address for a conversation or a specific transcript row. */
export function conversationAddress(sessionId: string, row?: string): string {
  return `conversation:${sessionId}${row ? `#${row}` : ""}`;
}

/** The text a dragged conversation leaves where text goes (a note, another app):
 *  a Markdown link with its name and Session ID, the link the notes already use. */
export function sessionLinkText(sessionId: string, name?: string, row?: string): string {
  const label = (name ?? "").replace(/[\[\]\n]/g, " ").trim();
  const address = conversationAddress(sessionId, row);
  return label ? `[${label}](${address})` : address;
}

export function writeSessionDrag(data: DataTransfer, sessionId: string, text: string) {
  data.setData(SESSION_MIME, sessionId);
  data.setData("text/plain", text);
  data.effectAllowed = "copyMove";
}

/** What makes a conversation draggable wherever it is shown: a list row, a tab, a name in a conversation. */
export function draggableSession(sessionId: string | undefined, name?: string) {
  return sessionId ? {
    draggable: true,
    onDragStart: (event: DragEvent<HTMLElement>) => {
      writeSessionDrag(event.dataTransfer, sessionId, sessionLinkText(sessionId, name));
    },
  } : { draggable: false };
}
