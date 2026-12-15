/**
 * Lightweight global trigger for the Bookmark-style "Save as prompt" quick-edit
 * popover. Any surface (user message, composer draft, Bookmarks, Files tree,
 * Steer drawer) can open it without prop-drilling.
 */
export interface PromptQuickSaveRequest {
  name?: string;
  body: string;
  /** True when launched from an active conversation (defaults "Refine" to BTW). */
  fromChat?: boolean;
  /** Default checked state for "Pin to Steer". */
  pinByDefault?: boolean;
}

type Listener = (req: PromptQuickSaveRequest) => void;
const listeners = new Set<Listener>();

export function openPromptQuickSave(req: PromptQuickSaveRequest): void {
  for (const listener of listeners) listener(req);
}

export function subscribePromptQuickSave(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Build the 1-line prefilled refine prompt (cursor lands at the end). */
export function buildRefinePromptText(promptName: string, promptPath: string, isZh: boolean): string {
  if (isZh) {
    return `/skill:at-alt-theory-help 帮我整理一下提示词「${promptName}.md」（路径：${promptPath}）。\n\n用户补充的要求和解释：`;
  }
  return `/skill:at-alt-theory-help Please refine the prompt "${promptName}.md" (path: ${promptPath}).\n\nAdditional notes or requirements: `;
}
