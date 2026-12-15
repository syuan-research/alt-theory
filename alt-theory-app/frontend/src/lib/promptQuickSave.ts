import { NEW_DRAFT, readDraft, updateDraft } from "@/lib/draft";
import { t } from "@/i18n";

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

/** Build a prefilled helper prompt to customize Process & Plan Record matching rules. */
export function buildRecordRulesHelpPromptText(
  keywords: string[],
  regexes: string[],
  isZh: boolean,
): string {
  const kwSummary = keywords.slice(0, 12).join(", ") + (keywords.length > 12 ? "…" : "");
  const rxSummary = regexes.length ? regexes.join(" | ") : (isZh ? "（暂无）" : "(none)");
  if (isZh) {
    return `/skill:at-alt-theory-help 帮我调整「产物中心 → 计划与过程记录」的文件名匹配规则（关键词和正则表达式，配置文件位于 ~/.alt-theory/data/record-index.json）。\n当前关键词：${kwSummary}\n当前正则：${rxSummary}\n\n我想纳入或排除的文件特征：`;
  }
  return `/skill:at-alt-theory-help Help me tune the filename matching rules (keywords and regular expressions in ~/.alt-theory/data/record-index.json) for Assets → Process & plan records.\nCurrent keywords: ${kwSummary}\nCurrent regexes: ${rxSummary}\n\nFiles I want to match or exclude: `;
}

/**
 * Safely open an independent conversation prefilled with helper text.
 * If the shared `NEW_DRAFT` already holds unsent text or attachments, asks
 * before replacing so existing work is never silently clobbered.
 */
export function prefillIndependentChat(
  deps: {
    openApp: () => void;
    startNewSession: (primaryDir?: string | null) => void;
    requestConfirm: (req: {
      message: string;
      details?: string[];
      confirmLabel?: string;
      cancelLabel?: string;
      onConfirm: () => void;
    }) => void;
  },
  text: string,
): void {
  const apply = () => {
    deps.openApp();
    deps.startNewSession(null);
    updateDraft(NEW_DRAFT, (draft) => ({
      ...draft,
      text,
      attachments: [],
      sessions: [],
    }));
  };
  const current = readDraft(NEW_DRAFT);
  const hasWork =
    current.text.trim().length > 0 ||
    current.attachments.length > 0 ||
    current.sessions.length > 0;
  if (!hasWork) {
    apply();
    return;
  }
  deps.requestConfirm({
    message: t("Replace your unsent draft in the new conversation?"),
    details: [t("Starting this helper prompt will replace the draft text and clear its staged attachments.")],
    confirmLabel: t("Replace draft"),
    cancelLabel: t("Cancel"),
    onConfirm: apply,
  });
}
