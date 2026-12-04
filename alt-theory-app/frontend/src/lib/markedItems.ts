import type { MarkedItem } from "@/api/sessions";

export type MarkedArrangement = "time" | "source" | "tag";

/**
 * A run of the collection:
 * - by source: `sessionId` set, `tag` undefined
 * - by time: `sessionId` null, `tag` undefined
 * - by tag: `sessionId` null, `tag` string (or `null` for untagged bucket)
 */
export interface MarkedGroup {
  sessionId: string | null;
  tag?: string | null;
  items: MarkedItem[];
}

export interface MarkedFilters {
  onlyFlagged?: boolean;
  tags?: ReadonlySet<string>;
}

const inOrder = (a: MarkedItem, b: MarkedItem) =>
  (a.order < 0 ? 1 : 0) - (b.order < 0 ? 1 : 0) || a.order - b.order;

/**
 * Collapse consecutive blank/whitespace-only lines when rendering or exporting
 * marked quotes (raw DOM `collectText` inserts newlines around block tags and
 * HTML whitespace, leaving multi-line blank voids under `pre-wrap`).
 * Stored `mark.quote` is untouched so live DOM anchoring stays exact.
 */
export function formatMarkedText(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/[ \t]*\n(?:[ \t]*\n)+/g, "\n").trim();
}

/** Count tags across items; selected tags float first, then by frequency desc. */
export function tagCountsOf(
  items: readonly MarkedItem[],
  selected?: ReadonlySet<string>,
): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const item of items) {
    for (const tag of item.tags ?? []) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => {
    const aSel = selected?.has(a[0]) ? 1 : 0;
    const bSel = selected?.has(b[0]) ? 1 : 0;
    if (aSel !== bSel) return bSel - aSel;
    return b[1] - a[1] || a[0].localeCompare(b[0]);
  });
}

/**
 * By time: one stream in message time (conversation order within one
 * conversation). By source: a group per conversation, this one first, then
 * the most recently active; items in conversation order. By tag: one group
 * per tag ordered by count desc, with untagged items last.
 */
export function arrangeMarked(
  items: readonly MarkedItem[],
  arrangement: MarkedArrangement,
  currentId: string,
  query: string,
  activityOf: (sessionId: string) => string,
  filters?: MarkedFilters,
): MarkedGroup[] {
  const terms = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const onlyFlagged = Boolean(filters?.onlyFlagged);
  const selectedTags = filters?.tags && filters.tags.size > 0 ? filters.tags : null;

  const shown = items.filter((item) => {
    if (onlyFlagged && !item.flagged) return false;
    if (selectedTags) {
      const itemTags = item.tags ?? [];
      for (const tag of selectedTags) {
        if (!itemTags.includes(tag)) return false;
      }
    }
    if (terms.length) {
      const tagText = (item.tags ?? []).map((tag) => `#${tag}`).join(" ");
      const haystack = `${item.text}\n${item.note ?? ""}\n${tagText}`.toLocaleLowerCase();
      if (!terms.every((term) => haystack.includes(term))) return false;
    }
    return true;
  });

  if (arrangement === "time") {
    shown.sort((a, b) =>
      a.sessionId === b.sessionId
        ? inOrder(a, b)
        : (a.timestamp ?? "\ufffd").localeCompare(b.timestamp ?? "\ufffd"));
    return shown.length ? [{ sessionId: null, items: shown }] : [];
  }

  if (arrangement === "tag") {
    const byTag = new Map<string, MarkedItem[]>();
    const untagged: MarkedItem[] = [];
    for (const item of shown) {
      if (!item.tags?.length) {
        untagged.push(item);
      } else {
        for (const tag of item.tags) {
          let bucket = byTag.get(tag);
          if (!bucket) { bucket = []; byTag.set(tag, bucket); }
          bucket.push(item);
        }
      }
    }
    const groups: MarkedGroup[] = [...byTag.entries()]
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(([tag, group]) => ({
        sessionId: null,
        tag,
        items: group.sort((a, b) =>
          a.sessionId === b.sessionId
            ? inOrder(a, b)
            : activityOf(b.sessionId).localeCompare(activityOf(a.sessionId))),
      }));
    if (untagged.length) {
      groups.push({
        sessionId: null,
        tag: null,
        items: untagged.sort((a, b) =>
          a.sessionId === b.sessionId
            ? inOrder(a, b)
            : activityOf(b.sessionId).localeCompare(activityOf(a.sessionId))),
      });
    }
    return groups;
  }

  const bySession = new Map<string, MarkedItem[]>();
  for (const item of shown) {
    let bucket = bySession.get(item.sessionId);
    if (!bucket) { bucket = []; bySession.set(item.sessionId, bucket); }
    bucket.push(item);
  }
  return [...bySession.entries()]
    .sort(([a], [b]) => (a === currentId ? -1 : b === currentId ? 1 : activityOf(b).localeCompare(activityOf(a))))
    .map(([sessionId, group]) => ({ sessionId, items: group.sort(inOrder) }));
}
