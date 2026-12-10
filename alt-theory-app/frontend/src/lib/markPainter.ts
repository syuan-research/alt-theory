import { collectText } from "@/lib/find";
import {
  annotationsOf,
  loadAnnotations,
  mutateMarks,
  subscribeSessionAnnotations,
} from "@/lib/annotations";
import {
  anchorAt,
  createMarkId,
  isColorMark,
  lineBoxes,
  locate,
  markGroup,
  withMarkMeta,
  type MarkKind,
  type TextMark,
} from "@/lib/markAnchoring";

/**
 * DOM overlay painter and selection/hit-test helpers for reader marks.
 *
 * - Draws five highlight colors plus underline and strikethrough as positioned
 *   blocks in a zero-height `.mark-layer` over settled transcript rows.
 * - Ignores mutations inside `.mark-layer` and inside the live streaming
 *   region (`.md-stream-tail` / `[data-find-skip]`), so streaming tokens never
 *   trigger per-frame `getClientRects()` layout thrash.
 * - Identifies marks by stable `mark.id` instead of JS object identity.
 */

interface RowText {
  nodes: (Text | null)[];
  texts: string[];
  text: string;
}

function rowText(row: HTMLElement): RowText {
  const { nodes, texts } = collectText(row);
  return { nodes, texts, text: texts.join("") };
}

/** A DOM point as an offset into the row's text. */
function offsetOf(row: RowText, container: Node, offset: number): number {
  const probe = document.createRange();
  probe.setStart(container, offset);
  let pos = 0;
  for (let i = 0; i < row.nodes.length; i++) {
    const node = row.nodes[i];
    if (node === container) return pos + offset;
    if (node && probe.comparePoint(node, 0) > 0) return pos;
    pos += row.texts[i].length;
  }
  return pos;
}

/** Screen boxes of the text in [start, end), one per text node piece; text
 *  only, so a fully covered element's own box never counts. */
function textRects(row: RowText, start: number, end: number): DOMRect[] {
  const out: DOMRect[] = [];
  const range = document.createRange();
  let pos = 0;
  for (let i = 0; i < row.nodes.length; i++) {
    const node = row.nodes[i];
    const len = row.texts[i].length;
    if (node && start < pos + len && pos < end) {
      range.setStart(node, Math.max(0, start - pos));
      range.setEnd(node, Math.min(len, end - pos));
      out.push(...range.getClientRects());
    }
    pos += len;
  }
  return out;
}

function rangeOf(row: RowText, start: number, end: number): Range | null {
  const range = document.createRange();
  let pos = 0;
  let started = false;
  for (let i = 0; i < row.nodes.length; i++) {
    const node = row.nodes[i];
    const len = row.texts[i].length;
    if (node && !started && start < pos + len) {
      range.setStart(node, Math.max(0, start - pos));
      started = true;
    }
    if (node && started && end <= pos + len) {
      range.setEnd(node, Math.max(0, end - pos));
      return range;
    }
    pos += len;
  }
  return null;
}

// ---- hosts + painting -----------------------------------------------------

const hosts = new Set<{ el: HTMLElement; sessionId: string }>();
let frame = 0;

function rowEl(host: HTMLElement, row: string): HTMLElement | null {
  return host.querySelector<HTMLElement>(`[data-mark-row="${CSS.escape(row)}"]`);
}

interface LocatedMark {
  mark: TextMark;
  range: Range;
  span: [number, number];
  row: RowText;
}

/** Locate marks for one session on screen (optionally scoped to a single row id). */
function located(host: HTMLElement, sessionId: string, onlyRow?: string): LocatedMark[] {
  const out: LocatedMark[] = [];
  const rows = new Map<string, RowText | null>();
  for (const mark of annotationsOf(sessionId).marks) {
    if (onlyRow !== undefined && mark.row !== onlyRow) continue;
    if (!rows.has(mark.row)) {
      const el = rowEl(host, mark.row);
      rows.set(mark.row, el ? rowText(el) : null);
    }
    const row = rows.get(mark.row);
    const span = row && locate(row.text, mark);
    const range = span && rangeOf(row, span[0], span[1]);
    if (span && range) out.push({ mark, range, span, row });
  }
  return out;
}

const LAYER = "mark-layer";
const STREAM_SKIP = `.${LAYER}, .md-stream-tail, [data-find-skip]`;
const dotMarks = new WeakMap<Element, TextMark>();

/** The mark a note dot stands for. */
export const markOfNoteDot = (el: Element): TextMark | undefined => dotMarks.get(el);

function drawMarks(host: HTMLElement, items: LocatedMark[]): void {
  let layer = host.querySelector<HTMLElement>(`:scope > .${LAYER}`);
  if (!items.length) {
    layer?.remove();
    return;
  }
  if (!layer) {
    layer = document.createElement("div");
    layer.className = LAYER;
    host.prepend(layer);
  }
  const base = layer.getBoundingClientRect();
  const order = (kind: MarkKind) => (kind === "strike" ? 0 : kind === "under" ? 1 : 2);
  const blocks: { kind: MarkKind; x: number; y: number; w: number; h: number }[] = [];
  const dots: { mark: TextMark; x: number; y: number }[] = [];
  for (const { mark, span, row } of [...items].sort((a, b) => order(a.mark.kind) - order(b.mark.kind))) {
    const lines = lineBoxes(textRects(row, span[0], span[1]));
    for (const l of lines) {
      blocks.push({
        kind: mark.kind,
        x: Math.round(l.left - base.left),
        y: Math.round(l.top - base.top),
        w: Math.round(l.right - l.left),
        h: Math.round(l.bottom - l.top),
      });
    }
    const end = lines[lines.length - 1];
    if ((mark.note || mark.tags?.length || mark.flagged) && end) {
      dots.push({ mark, x: Math.round(end.right - base.left), y: Math.round(end.top - base.top) });
    }
  }
  const key =
    blocks.map((b) => `${b.kind},${b.x},${b.y},${b.w},${b.h}`).join("|") +
    "#" +
    dots.map(({ mark, x, y }) => `${mark.id},${x},${y},${mark.kind},${mark.note ?? ""},${mark.tags?.join(",") ?? ""},${mark.flagged ? 1 : 0}`).join("|");
  if (layer.dataset.key === key) return;
  layer.dataset.key = key;
  layer.replaceChildren(
    ...blocks.map(({ kind, x, y, w, h }) => {
      const block = document.createElement("div");
      block.className = `mark-block mark-${kind}`;
      block.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
      return block;
    }),
    ...dots.map(({ mark, x, y }) => {
      const dot = document.createElement("button");
      dot.type = "button";
      dot.className = `mark-note-dot${mark.flagged ? " is-flagged" : ""}`;
      dot.style.left = `${x}px`;
      dot.style.top = `${y}px`;
      dot.style.setProperty("--c", mark.flagged ? "var(--blue-500)" : isColorMark(mark.kind) ? `var(--${mark.kind})` : "var(--text-3)");
      const summary = [
        mark.flagged ? "⚑" : "",
        mark.tags?.length ? mark.tags.map((tag) => `#${tag}`).join(" ") : "",
        mark.note ?? "",
      ].filter(Boolean).join(" · ");
      dot.dataset.tip = summary.length > 240 ? `${summary.slice(0, 240)}…` : summary;
      dot.setAttribute("aria-label", summary);
      dotMarks.set(dot, mark);
      return dot;
    }),
  );
}

function paint(): void {
  frame = 0;
  for (const { el, sessionId } of hosts) {
    if (el.isConnected) drawMarks(el, located(el, sessionId));
  }
}

function schedulePaint(): void {
  if (!frame && typeof requestAnimationFrame !== "undefined") frame = requestAnimationFrame(paint);
}

function shouldRepaintForMutation(record: MutationRecord): boolean {
  const el = record.target instanceof Element ? record.target : record.target.parentElement;
  if (!el) return false;
  if (el.closest(STREAM_SKIP)) return false;
  // When a streaming bubble itself is inserted/updated under `.msgs`, skip if
  // every added/removed node is inside a streaming/skipped element.
  if (record.type === "childList" && record.addedNodes.length > 0 && record.removedNodes.length === 0) {
    const allSkipped = [...record.addedNodes].every((node) => {
      const nodeEl = node instanceof Element ? node : node.parentElement;
      return Boolean(nodeEl?.closest(STREAM_SKIP));
    });
    if (allSkipped) return false;
  }
  return true;
}

/** Paint this pane's marks and keep them painted as settled rows change or resize. */
export function registerMarksHost(el: HTMLElement, sessionId: string): () => void {
  const host = { el, sessionId };
  hosts.add(host);
  void loadAnnotations(sessionId).catch(() => undefined);
  const unsubStore = subscribeSessionAnnotations(sessionId, schedulePaint);
  const observer = new MutationObserver((records) => {
    if (annotationsOf(sessionId).marks.length === 0) return;
    if (records.some(shouldRepaintForMutation)) schedulePaint();
  });
  // `open`: a fold above a mark moves the text without changing children.
  observer.observe(el, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["open"],
  });
  const resize = new ResizeObserver(() => {
    if (document.body.classList.contains("resizing-pane")) return;
    if (annotationsOf(sessionId).marks.length > 0) schedulePaint();
  });
  const onResizeEnd = () => {
    if (annotationsOf(sessionId).marks.length > 0) schedulePaint();
  };
  resize.observe(el);
  window.addEventListener("alt-pane-resize-end", onResizeEnd);
  el.addEventListener("contentvisibilityautostatechange", schedulePaint, true);
  el.addEventListener("load", schedulePaint, true);
  schedulePaint();
  return () => {
    unsubStore();
    observer.disconnect();
    resize.disconnect();
    window.removeEventListener("alt-pane-resize-end", onResizeEnd);
    el.removeEventListener("contentvisibilityautostatechange", schedulePaint, true);
    el.removeEventListener("load", schedulePaint, true);
    el.querySelector(`:scope > .${LAYER}`)?.remove();
    hosts.delete(host);
    schedulePaint();
  };
}

// ---- actions --------------------------------------------------------------

const intersects = (a: [number, number], b: [number, number]) => a[0] < b[1] && b[0] < a[1];

/** The markable rows a selection touches. */
export function rowsInRange(host: HTMLElement, range: Range): HTMLElement[] {
  return [...host.querySelectorAll<HTMLElement>("[data-mark-row]")].filter((el) => range.intersectsNode(el));
}

export async function addMark(host: HTMLElement, sessionId: string, range: Range, kind: MarkKind): Promise<void> {
  const additions: { mark: TextMark; span: [number, number] }[] = [];
  for (const el of rowsInRange(host, range)) {
    const row = rowText(el);
    const start = el.contains(range.startContainer) ? offsetOf(row, range.startContainer, range.startOffset) : 0;
    const end = el.contains(range.endContainer) ? offsetOf(row, range.endContainer, range.endOffset) : row.text.length;
    const anchor = anchorAt(row.text, start, end);
    if (!anchor) continue;
    const span = locate(row.text, anchor)!;
    additions.push({ mark: { id: createMarkId(), row: el.dataset.markRow!, kind, ...anchor }, span });
  }
  if (!additions.length) return;
  await loadAnnotations(sessionId);
  const onScreen = located(host, sessionId);
  // ponytail: an overlapping mark of the same group is replaced whole, not split.
  const replaced = onScreen
    .filter(({ mark, span }) =>
      additions.some(
        (a) => a.mark.row === mark.row && markGroup(a.mark.kind) === markGroup(mark.kind) && intersects(a.span, span),
      ),
    )
    .map(({ mark }) => mark);
  // Carry over note/tags/flag from any replaced mark so editing color/span never drops metadata.
  const donor = replaced.find((mark) => mark.note || mark.tags?.length || mark.flagged);
  if (donor) {
    if (donor.note) additions[0].mark.note = donor.note;
    if (donor.tags?.length) additions[0].mark.tags = donor.tags;
    if (donor.flagged) additions[0].mark.flagged = true;
  }
  await mutateMarks(sessionId, {
    upsert: additions.map((a) => a.mark),
    removeIds: replaced.map((mark) => mark.id),
  });
}

/** Marks under a viewport point (right-click or plain click with no selection).
 *  Scoped to the clicked row before locating ranges. */
export function marksAt(host: HTMLElement, sessionId: string, x: number, y: number): TextMark[] {
  const caret = document.caretRangeFromPoint?.(x, y);
  const node = caret?.startContainer;
  const el = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>("[data-mark-row]");
  if (!caret || !el || !host.contains(el) || !el.dataset.markRow) return [];
  const pos = offsetOf(rowText(el), caret.startContainer, caret.startOffset);
  return located(host, sessionId, el.dataset.markRow)
    .filter(({ span }) => span[0] <= pos && pos < span[1])
    .map(({ mark }) => mark);
}

export async function removeMarks(sessionId: string, gone: TextMark[]): Promise<void> {
  if (!gone.length) return;
  await mutateMarks(sessionId, { removeIds: gone.map((mark) => mark.id) });
}

export async function recolorMark(sessionId: string, target: TextMark, kind: MarkKind): Promise<void> {
  await replaceMark(sessionId, { ...target, kind });
}

/** Update one mark by its stable `id` (recolor, note, future tags/flag). */
export async function replaceMark(sessionId: string, next: TextMark): Promise<void> {
  await mutateMarks(sessionId, { upsert: [next] });
}

export async function updateMarkMeta(
  sessionId: string,
  targetId: string,
  patch: { note?: string; tags?: string[]; flagged?: boolean },
): Promise<void> {
  const current = (await loadAnnotations(sessionId)).marks.find((mark) => mark.id === targetId);
  if (!current) return;
  await replaceMark(sessionId, withMarkMeta(current, patch));
}

export async function setMarkNote(sessionId: string, targetId: string, note: string): Promise<void> {
  await updateMarkMeta(sessionId, targetId, { note });
}

/** Where a mark ends on screen, for opening its note card there. */
export function markEndRect(host: HTMLElement, sessionId: string, targetId: string): DOMRect | null {
  const hit = located(host, sessionId).find(({ mark }) => mark.id === targetId);
  const rects = hit?.range.getClientRects();
  return rects?.length ? rects[rects.length - 1] : null;
}
