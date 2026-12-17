import type { MarkedItem } from "@/api/sessions";
import { formatMarkedText } from "@/lib/markedItems";
import { conversationAddress } from "@/lib/sessionDrag";

/** Clipboard text for one marked item, split by destination (owner 2026-12-17). */

/** The pointer the Agent reads: drag or "Insert to composer". */
export function markAgentPointer(item: MarkedItem): string {
  const reference = conversationAddress(item.sessionId, item.row);
  const text = formatMarkedText(item.text);
  const tags = item.tags?.length ? item.tags.map((tag) => `#${tag}`).join(" ") : "";
  const header = [reference, item.flagged ? "[Important]" : "", tags].filter(Boolean).join(" ");
  return [
    header,
    item.kind === "bookmark" ? "" : `> ${text.replace(/\n/g, "\n> ")}`,
    item.note?.trim() ?? "",
  ].filter(Boolean).join("\n");
}

/** The quoted original text, without the reference header. */
export function markQuoteText(item: MarkedItem): string {
  return formatMarkedText(item.text);
}

/** A YYYY-MM-DD date for the human quote byline; empty when unknown. */
export function markDateLabel(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The readable quote for people: quoted text, then conversation name and date. */
export function markHumanReference(
  item: MarkedItem,
  context: { title: string; date?: string | null },
): string {
  const text = markQuoteText(item);
  const quoted = text ? text.split("\n").map((line) => `> ${line}`).join("\n") : "";
  const byline = `— ${[context.title, context.date].filter(Boolean).join(" · ")}`;
  return quoted ? `${quoted}\n\n${byline}` : byline;
}

/** The advanced-user source: conversation ID and row. */
export function markSourceId(item: MarkedItem): string {
  return conversationAddress(item.sessionId, item.row);
}
