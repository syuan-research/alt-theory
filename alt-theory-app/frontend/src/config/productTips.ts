import { t } from "@/i18n";

export type TipCondition = { kind: "general" };
export type TipCategory =
  | "conversations"
  | "steer"
  | "files"
  | "subagents"
  | "settings";

export interface ProductTip {
  id: string;
  category: TipCategory;
  title: string;
  condition: TipCondition;
  /** English source; translated through the loaded catalog when shown, so
   *  the other languages' catalogs stay out of the bundle (perf plan WP 1.7). */
  text: string;
}

/** Marks a tip's English source for scripts/i18n-sync.mjs. */
const localized = (en: string): string => en;

const general: ProductTip[] = [
  // --- Conversations, branching & comparison ---
  {
    id: "edit-question",
    category: "conversations",
    title: localized("Edit and compare"),
    condition: { kind: "general" },
    text: localized("Editing a past message reruns it in a new branch while keeping the original—useful for testing another phrasing or seeing what holds."),
  },
  {
    id: "adjust-model-role",
    category: "conversations",
    title: localized("Compare another model or role"),
    condition: { kind: "general" },
    text: localized("In Edit, “Adjust model or role…” asks the same question under another model or role for side-by-side comparison."),
  },
  {
    id: "branch-reading",
    category: "conversations",
    title: localized("Branch from any reply"),
    condition: { kind: "general" },
    text: localized("Branch from any answer to follow a second direction without losing the first."),
  },
  {
    id: "switch-model",
    category: "conversations",
    title: localized("Switch models mid-conversation"),
    condition: { kind: "general" },
    text: localized("Click the model chip next to the composer to switch models mid-conversation."),
  },
  {
    id: "btw",
    category: "conversations",
    title: localized("Side questions with /btw"),
    condition: { kind: "general" },
    text: localized("Type /btw for a side question without cluttering the main conversation."),
  },
  {
    id: "compact-history",
    category: "conversations",
    title: localized("Read back after /compact"),
    condition: { kind: "general" },
    text: localized("Earlier messages remain intact after /compact—ask Alt to read them back whenever exact wording matters."),
  },
  {
    id: "import-sessions",
    category: "conversations",
    title: localized("Import conversations"),
    condition: { kind: "general" },
    text: localized("Import existing conversations from Claude Code, Codex, Antigravity, or DeepSeek."),
  },

  // --- Steer, prompts & planning ---
  {
    id: "steer-bar",
    category: "steer",
    title: localized("Steer bar"),
    condition: { kind: "general" },
    text: localized("Steer above the composer holds skills and your own saved prompts."),
  },
  {
    id: "drop-prompt",
    category: "steer",
    title: localized("Drop files onto Steer"),
    condition: { kind: "general" },
    text: localized("Drop a .md or .txt file onto Steer to add it to your prompts."),
  },
  {
    id: "adaptive-planning-route",
    category: "steer",
    title: localized("Adaptive planning"),
    condition: { kind: "general" },
    text: localized("When the goal is still taking shape, use /adaptive-planning to revise the route as you work instead of locking it in upfront."),
  },
  {
    id: "adaptive-planning-record",
    category: "steer",
    title: localized("Plan records"),
    condition: { kind: "general" },
    text: localized("Use /adaptive-planning to keep a plan record linking your files, decisions, and progress so it is easy to review and continue anytime."),
  },
  {
    id: "knowledge-base",
    category: "steer",
    title: localized("Knowledge base skill"),
    condition: { kind: "general" },
    text: localized("Use /knowledge-base to condense papers into compact notes so more literature fits in one discussion."),
  },

  // --- Files, editing & bookmarks ---
  {
    id: "draft-edit-drag",
    category: "files",
    title: localized("Annotate drafts in the right pane"),
    condition: { kind: "general" },
    text: localized("Open a draft in the right pane, write revision notes beside the text, and drag the file into chat for targeted edits."),
  },
  {
    id: "bookmarks-drag",
    category: "files",
    title: localized("Drag bookmarks into chat"),
    condition: { kind: "general" },
    text: localized("Drag a bookmark or tag group into the composer to include its quote and link."),
  },
  {
    id: "open-files-drag",
    category: "files",
    title: localized("Tables, HTML, and Open Files"),
    condition: { kind: "general" },
    text: localized("View CSV tables and HTML pages in the right pane, and drag any Open Files tab into the composer."),
  },

  // --- Subagents & cross-conversation ---
  {
    id: "subagent-parallel",
    category: "subagents",
    title: localized("Delegate to subagents"),
    condition: { kind: "general" },
    text: localized("Delegate reading, data runs, or style review to subagents in parallel so the main conversation stays compact and lasts longer."),
  },
  {
    id: "subagent-tiers",
    category: "subagents",
    title: localized("Subagent model tiers"),
    condition: { kind: "general" },
    text: localized("Assign a lighter model to Low-tier subagents in Settings for bulk reading and code."),
  },
  {
    id: "consult-conversation",
    category: "subagents",
    title: localized("Consult another conversation"),
    condition: { kind: "general" },
    text: localized("Drag another specialist conversation into the composer so the current session can message it for input or pass points across."),
  },

  // --- Settings, permissions & help ---
  {
    id: "smart-approval",
    category: "settings",
    title: localized("Smart approval and Read-only"),
    condition: { kind: "general" },
    text: localized("Smart approval reviews commands and edits; click the shield to switch to Read-only."),
  },
  {
    id: "helper-models",
    category: "settings",
    title: localized("Dedicated helper models"),
    condition: { kind: "general" },
    text: localized("In Settings → General, you can assign lighter models separately for auto-naming, compaction, and smart-approval review."),
  },
  {
    id: "working-folders-scope",
    category: "settings",
    title: localized("Companion and global folders"),
    condition: { kind: "general" },
    text: localized("Add companion or global folders in Settings → Working folders to expand where Alt can read and edit by default with fewer approvals."),
  },
  {
    id: "custom-asset-dirs",
    category: "settings",
    title: localized("Custom skill and prompt folders"),
    condition: { kind: "general" },
    text: localized("In Settings, add your own skill, prompt, role, or knowledge-base folders, or scan for existing skill folders on this computer."),
  },
  {
    id: "help-configure",
    category: "settings",
    title: localized("Let Alt edit your settings"),
    condition: { kind: "general" },
    text: localized("Ask Alt in a help conversation to connect a provider, set up subagent tiers, or adjust settings—it can edit the config files for you."),
  },
  {
    id: "help-troubleshoot",
    category: "settings",
    title: localized("Ask about your setup"),
    condition: { kind: "general" },
    text: localized("Use /at-alt-theory-help when something breaks or you want to check a feature against your actual setup."),
  },
  {
    id: "help-organize-skills",
    category: "settings",
    title: localized("Organize scattered skills"),
    condition: { kind: "general" },
    text: localized("Ask the help skill to inventory, deduplicate, and consolidate skills scattered across different AI tools into one folder."),
  },
];

export const TIP_CATEGORY_LABELS: Array<{ key: TipCategory; label: string }> = [
  { key: "conversations", label: localized("Conversations & comparison") },
  { key: "steer", label: localized("Steer, prompts & planning") },
  { key: "files", label: localized("Files, drafts & bookmarks") },
  { key: "subagents", label: localized("Subagents & cross-chat") },
  { key: "settings", label: localized("Settings & help") },
];

export const PRODUCT_TIPS: ProductTip[] = [...general];

export const GENERAL_TIPS = PRODUCT_TIPS.filter(
  (tip) => tip.condition.kind === "general",
);

export function productTipText(tip: ProductTip): string {
  return t(tip.text);
}
