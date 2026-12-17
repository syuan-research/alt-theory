import { Fragment, useMemo, useRef, useState, type MutableRefObject, type RefObject } from "react";
import type { TranscriptUserRow } from "@/api/types";
import { useSessionAnnotations } from "@/lib/annotations";
import { railMarksOf } from "@/lib/markAnchoring";
import { cn } from "@/lib/cn";

/**
 * Right-edge turn scrubber for long conversations: shows one tick per user
 * message (annotated with bookmark dots and reader-mark colors), previews on
 * hover/drag, scrolls loaded rows live, and requests earlier rows on release.
 */
export function ScrubRail({
  sessionId,
  userRows,
  containerRef,
  stickToBottomRef,
  scrollToRow,
  onJumpUnloaded,
}: {
  sessionId: string | null;
  userRows: TranscriptUserRow[];
  containerRef: RefObject<HTMLDivElement | null>;
  stickToBottomRef: MutableRefObject<boolean>;
  scrollToRow: (rowId: string) => boolean;
  onJumpUnloaded: (rowId: string) => void;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const [scrubbing, setScrubbing] = useState(false);
  /** The user row under the pointer while dragging the rail: its preview shows at `y`. */
  const [scrubTip, setScrubTip] = useState<{ rowId: string; preview: string; y: number } | null>(null);
  /** The tick under the pointer (owner 2026-11-26): it darkens and shows its preview. */
  const [hoverTick, setHoverTick] = useState(-1);

  const { bookmarks, marks: textMarks } = useSessionAnnotations(sessionId);
  const railMarks = useMemo(
    () => railMarksOf(userRows, bookmarks.map((bookmark) => bookmark.row), textMarks),
    [userRows, bookmarks, textMarks],
  );

  // The tick nearest the pointer; -1 below the last one (= the latest).
  // Few ticks sit together mid-rail, many spread to its ends (owner 2026-11-25).
  const tickAt = (clientY: number): number => {
    const slots = railRef.current?.querySelectorAll<HTMLElement>(".tick-slot") ?? [];
    let best = -1;
    let distance = Infinity;
    slots.forEach((slot, index) => {
      const rect = slot.getBoundingClientRect();
      const gap = Math.abs(rect.top + rect.height / 2 - clientY);
      if (gap < distance) { distance = gap; best = index; }
    });
    const last = slots[slots.length - 1]?.getBoundingClientRect();
    return last && clientY > last.bottom + 8 ? -1 : best;
  };

  const tipAt = (index: number, clientY: number) => {
    const rail = railRef.current;
    const row = userRows[index];
    return rail && row ? { ...row, y: clientY - rail.getBoundingClientRect().top + rail.offsetTop } : null;
  };

  // Map a pointer position on the rail to a user message: a loaded one
  // scrolls into view while dragging; one not loaded yet shows only its
  // preview, and loads (everything down to it) on release.
  const scrubTo = (clientY: number, release = false) => {
    const container = containerRef.current;
    if (!container || userRows.length === 0) return;
    const index = tickAt(clientY);
    setHoverTick(index);
    if (index < 0) {
      setScrubTip(null);
      stickToBottomRef.current = true;
      container.scrollTop = container.scrollHeight;
      return;
    }
    const row = userRows[index];
    setScrubTip(release ? null : tipAt(index, clientY));
    if (scrollToRow(row.rowId)) return;
    if (release) onJumpUnloaded(row.rowId);
  };

  if (userRows.length <= 1) return null;

  return (
    <>
      <div
        className={cn("scrub-rail", scrubbing && "dragging")}
        ref={railRef}
        onPointerDown={(event) => {
          event.preventDefault();
          event.currentTarget.setPointerCapture?.(event.pointerId);
          setScrubbing(true);
          scrubTo(event.clientY);
        }}
        onPointerMove={(event) => {
          if (scrubbing) { scrubTo(event.clientY); return; }
          const index = tickAt(event.clientY);
          setHoverTick(index);
          setScrubTip(index < 0 ? null : tipAt(index, event.clientY));
        }}
        onPointerLeave={() => {
          if (scrubbing) return;
          setHoverTick(-1);
          setScrubTip(null);
        }}
        onPointerUp={(event) => {
          setScrubbing(false);
          scrubTo(event.clientY, true);
        }}
        onPointerCancel={() => {
          setScrubbing(false);
          setScrubTip(null);
          setHoverTick(-1);
        }}
      >
        {userRows.map((row, index) => {
          const mark = railMarks.get(row.rowId);
          const colors = mark?.colors ?? [];
          const compactions = row.compactedAfter ?? 0;
          return (
            <Fragment key={row.rowId}>
              <span className={cn("tick-slot", index === hoverTick && "hover")}>
                {mark?.bookmark ? <span className="tick-dot" /> : null}
                <span
                  className={cn("tick", colors.length > 0 && "marked")}
                  style={colors.length ? { background: colors.length === 1 ? colors[0] : `linear-gradient(90deg, ${colors.map((color, i) => `${color} ${(i * 100) / colors.length}% ${((i + 1) * 100) / colors.length}%`).join(", ")})` } : undefined}
                />
              </span>
              {compactions > 0
                ? Array.from({ length: compactions }, (_, cIndex) => (
                    <span key={`${row.rowId}-compact-${cIndex}`} className="tick-compact" aria-hidden="true" />
                  ))
                : null}
            </Fragment>
          );
        })}
      </div>
      {scrubTip?.preview ? (
        <div className="scrub-tip" style={{ top: scrubTip.y }}>
          {scrubTip.preview}
        </div>
      ) : null}
    </>
  );
}
