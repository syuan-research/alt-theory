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
    text: localized("Edit a past message to rerun it in a new branch and compare with the original."),
  },
  {
    id: "adjust-model-role",
    category: "conversations",
    title: localized("Compare another model or role"),
    condition: { kind: "general" },
    text: localized("In Edit, “Adjust model or role…” reruns the question side by side."),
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
    text: localized("After /compact, earlier messages stay intact—ask Alt to read them back anytime."),
  },
  {
    id: "import-sessions",
    category: "conversations",
    title: localized("Import conversations"),
    condition: { kind: "general" },
    text: localized("Import existing chats from Claude Code, Codex, Antigravity, or DeepSeek."),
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
    text: localized("When the goal is still forming, use /adaptive-planning to adjust as you go."),
  },
  {
    id: "adaptive-planning-record",
    category: "steer",
    title: localized("Plan records"),
    condition: { kind: "general" },
    text: localized("Use /adaptive-planning to keep one plan record linking files and decisions."),
  },
  {
    id: "knowledge-base",
    category: "steer",
    title: localized("Knowledge base skill"),
    condition: { kind: "general" },
    text: localized("Use /knowledge-base to turn papers into compact notes for one discussion."),
  },

  // --- Files, editing & bookmarks ---
  {
    id: "draft-edit-drag",
    category: "files",
    title: localized("Annotate drafts in the right pane"),
    condition: { kind: "general" },
    text: localized("Edit a draft in the right pane, add notes beside the text, then drag it to chat."),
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
    text: localized("View CSV tables and HTML in the right pane; drag Open Files tabs into chat."),
  },

  // --- Subagents & cross-conversation ---
  {
    id: "subagent-parallel",
    category: "subagents",
    title: localized("Delegate to subagents"),
    condition: { kind: "general" },
    text: localized("Delegate reading or data work to subagents so the main chat stays compact."),
  },
  {
    id: "subagent-tiers",
    category: "subagents",
    title: localized("Subagent model tiers"),
    condition: { kind: "general" },
    text: localized("Assign a lighter model to Low-tier subagents for bulk reading and code."),
  },
  {
    id: "consult-conversation",
    category: "subagents",
    title: localized("Consult another conversation"),
    condition: { kind: "general" },
    text: localized("Drag a specialist conversation into the composer to message and consult it."),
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
    text: localized("In Settings → General, assign lighter models for naming, compaction, and review."),
  },
  {
    id: "working-folders-scope",
    category: "settings",
    title: localized("Companion and global folders"),
    condition: { kind: "general" },
    text: localized("Add companion or global folders in Settings → Projects & folders for default access."),
  },
  {
    id: "custom-asset-dirs",
    category: "settings",
    title: localized("Custom skill and prompt folders"),
    condition: { kind: "general" },
    text: localized("Add your own skill, prompt, role, or KB folders in Settings, or scan locally."),
  },
  {
    id: "help-configure",
    category: "settings",
    title: localized("Let Alt edit your settings"),
    condition: { kind: "general" },
    text: localized("Ask Alt in a help chat to connect models or change settings—it edits configs."),
  },
  {
    id: "help-troubleshoot",
    category: "settings",
    title: localized("Ask about your setup"),
    condition: { kind: "general" },
    text: localized("Use /at-alt-theory-help to troubleshoot issues against your actual setup."),
  },
  {
    id: "help-organize-skills",
    category: "settings",
    title: localized("Organize scattered skills"),
    condition: { kind: "general" },
    text: localized("Ask the help skill to inventory and consolidate skills from other AI tools."),
  },
];

export const TIP_CATEGORY_LABELS: Array<{ key: TipCategory; label: string; intro: string }> = [
  {
    key: "conversations",
    label: localized("Conversations & comparison"),
    intro: localized("Explore multiple directions, switch models mid-thread, and recover earlier context without losing your main line of thought."),
  },
  {
    key: "steer",
    label: localized("Steer, prompts & planning"),
    intro: localized("Keep reusable skills, saved prompts, and living plan records close to the composer so recurring workflows stay consistent."),
  },
  {
    key: "files",
    label: localized("Files, drafts & bookmarks"),
    intro: localized("Work directly on drafts, tables, web previews, and saved excerpts in the right pane and drag them into the conversation."),
  },
  {
    key: "subagents",
    label: localized("Subagents & cross-chat"),
    intro: localized("Split noisy or parallel work into subagents and consult specialist conversations while keeping the main thread compact."),
  },
  {
    key: "settings",
    label: localized("Settings & help"),
    intro: localized("Control default folder scope, permissions, helper models, and ask Alt directly when you want to adjust your setup."),
  },
];

export interface BundledSkillGuide {
  name: string;
  label: string;
  trigger: string;
  summary: string;
}

/** Concise user-facing summaries for built-in skills (half the length of raw LLM frontmatter). */
export const BUNDLED_SKILL_GUIDES: BundledSkillGuide[] = [
  {
    name: "at-adaptive-aligning",
    label: localized("Adaptive aligning"),
    trigger: "/at-adaptive-aligning",
    summary: localized("Clarify goals, boundaries, and assumptions over a few short rounds before starting large or ambiguous work."),
  },
  {
    name: "at-adaptive-planning",
    label: localized("Adaptive planning"),
    trigger: "/at-adaptive-planning",
    summary: localized("Maintain a living plan record that links files and decisions and updates as the work evolves."),
  },
  {
    name: "at-show-working-understanding",
    label: localized("Show working understanding"),
    trigger: "/at-show-working-understanding",
    summary: localized("Have Alt state its current understanding and missing pieces before moving forward."),
  },
  {
    name: "at-clear-misunderstanding",
    label: localized("Clear misunderstanding"),
    trigger: "/at-clear-misunderstanding",
    summary: localized("Pause to locate where you and Alt diverged and realign before continuing."),
  },
  {
    name: "at-guided-next-steps",
    label: localized("Guided next steps"),
    trigger: "/at-guided-next-steps",
    summary: localized("Lay out concrete next options after finishing a stage of work."),
  },
  {
    name: "at-readable-prose",
    label: localized("Readable prose"),
    trigger: "/at-readable-prose",
    summary: localized("Write, structure, revise, and review human-readable work documents so they stay clear and free of AI slop."),
  },
  {
    name: "at-academic-writing",
    label: localized("Academic writing"),
    trigger: "/at-academic-writing",
    summary: localized("Edit near-final academic prose, restructure rough manuscript drafts, and run language or flow reviews."),
  },
  {
    name: "at-prompt-and-skill-writing",
    label: localized("Prompt and skill writing"),
    trigger: "/at-prompt-and-skill-writing",
    summary: localized("Write, diagnose, and refine prompts, skills, roles, and project instructions for agents."),
  },
  {
    name: "at-knowledge-base",
    label: localized("Knowledge base"),
    trigger: "/at-knowledge-base",
    summary: localized("Condense long papers into compact structured notes so more literature fits in one discussion."),
  },
  {
    name: "at-conversation-summary",
    label: localized("Conversation summary"),
    trigger: "/at-conversation-summary",
    summary: localized("Write the thread's arc, decisions, and open questions into a shareable Markdown file."),
  },
  {
    name: "at-doc-convert",
    label: localized("Document conversion"),
    trigger: "/at-doc-convert",
    summary: localized("Convert Word, PowerPoint, Excel, or PDF files to Markdown, or export drafts back to document formats."),
  },
  {
    name: "at-web-search",
    label: localized("Web search"),
    trigger: "/at-web-search",
    summary: localized("Look up current or external information online when local materials are not enough."),
  },
  {
    name: "at-page-fetch",
    label: localized("Page fetch"),
    trigger: "/at-page-fetch",
    summary: localized("Extract the readable main text from a web page or online article URL."),
  },
  {
    name: "at-alt-theory-help",
    label: localized("Alt Theory help"),
    trigger: "/at-alt-theory-help",
    summary: localized("Answer feature questions, troubleshoot issues, edit config files, or organize skills."),
  },
];

export const PRODUCT_TIPS: ProductTip[] = [...general];

export const GENERAL_TIPS = PRODUCT_TIPS.filter(
  (tip) => tip.condition.kind === "general",
);

export function productTipText(tip: ProductTip): string {
  return t(tip.text);
}
