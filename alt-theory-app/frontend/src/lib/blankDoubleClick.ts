import { useRef, type MouseEvent } from "react";

/**
 * Interactive elements, list items, popovers, and readable/editable surfaces
 * inside which a double-click selects text or activates a control rather than
 * folding the enclosing pane.
 */
export const BLANK_DOUBLE_CLICK_BLOCKERS = [
  "a",
  "button",
  "input",
  "textarea",
  "select",
  "summary",
  "label",
  "pre",
  "code",
  "table",
  "[role='button']",
  "[role='tab']",
  "[role='menuitem']",
  "[role='option']",
  "[role='checkbox']",
  "[role='switch']",
  "[contenteditable]",
  "[data-no-blank-fold]",
  ".sess",
  ".ws-row",
  ".ws-head",
  ".file-item",
  ".mk-item",
  ".mk-card",
  ".note-card",
  ".ti",
  ".sc-item",
  ".child-tab",
  ".desk-card",
  ".msg",
  ".markdown-body",
  ".preview",
  ".code-view",
  ".diff-view",
  ".change-preview-body",
  ".record-row",
  ".prov-item",
  ".bookmark-popover",
  ".context-menu",
  ".ctx-menu",
  ".slash-palette",
  ".name-form",
].join(", ");

export type BlankDoubleClickOptions = {
  /**
   * When true, blank double-click toggles the pane in both directions (used by
   * the Composer). When false (default), only folds an already-open pane so a
   * double-click on a collapsed strip does not open and immediately shut it.
   */
  toggle?: boolean;
  /** Optional extra CSS selector treated as non-blank for this container. */
  blockSelector?: string;
};

export interface BlankDoubleClickElementLike {
  closest(selector: string): BlankDoubleClickElementLike | null;
}

/**
 * Decide whether a double-click landing on `target` within `currentTarget`
 * hit blank chrome (not an interactive control, content item, readable text
 * surface, or nested fold scope).
 */
export function isBlankDoubleClickTarget(
  target: BlankDoubleClickElementLike | null | undefined,
  currentTarget: BlankDoubleClickElementLike | null | undefined,
  blockSelector?: string,
): boolean {
  if (!target || !currentTarget) return false;
  // A nested container with its own fold handler owns double-clicks inside it.
  const scope = target.closest("[data-blank-fold-scope]");
  if (scope && scope !== currentTarget) return false;
  if (target.closest(BLANK_DOUBLE_CLICK_BLOCKERS)) return false;
  if (blockSelector && target.closest(blockSelector)) return false;
  return true;
}

/**
 * Double-click on a pane's blank chrome folds (or toggles) it (owner 2026-11-27).
 * Uses interactive-boundary detection instead of a fragile container allowlist,
 * so new wrapper divs inside a pane automatically behave consistently.
 */
export function useFoldOnBlankDoubleClick(
  open: boolean,
  onTrigger: () => void,
  options?: BlankDoubleClickOptions,
) {
  const toggle = options?.toggle ?? false;
  const blockSelector = options?.blockSelector;
  const openAtPress = useRef(open);
  return {
    "data-blank-fold-scope": "",
    onMouseDown: (event: MouseEvent) => {
      if (event.detail === 1) openAtPress.current = open;
    },
    onDoubleClick: (event: MouseEvent) => {
      if (!toggle && (!open || !openAtPress.current)) return;
      if (!(event.target instanceof Element)) return;
      if (!isBlankDoubleClickTarget(event.target, event.currentTarget, blockSelector)) return;
      event.stopPropagation();
      // Chrome selects the nearest word on a blank double-click.
      window.getSelection()?.removeAllRanges();
      onTrigger();
    },
  };
}
