import { collapseSystemMessages, type Api, type Context, type Model, type Tool, type Usage } from "@earendil-works/pi-ai";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { convertToLlm } from "@earendil-works/pi-coding-agent";
import { commandCodeSessionHeaders } from "../core/command-code-headers.js";
import { applyProactiveGuidance } from "../core/proactive-guidance.js";
import { preservePromptCacheFamily } from "../core/prompt-cache-continuity.js";
import { labelCompactionSummaries, sanitizeOrphanedToolCalls } from "../core/turn-continuity.js";

export interface ComposerSuggestionPreferences {
  critique: boolean;
  explore: boolean;
  features: boolean;
}

export interface ComposerSuggestionUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  costTotal: number;
  model: string;
  provider: string;
}

export interface ComposerSuggestionRequest {
  sourceReplyId?: string | null;
  preferences?: Partial<ComposerSuggestionPreferences>;
  avoid?: string[];
  lang?: string;
}

export interface ComposerSuggestionResponse {
  suggestion: string | null;
  sourceReplyId: string | null;
  usage: ComposerSuggestionUsage | null;
  skippedReason?: string;
}

export interface EphemeralCompleteSimpleResult {
  content: Array<{ type: string; text?: string }>;
  stopReason?: string;
  usage?: Usage;
}

export interface EphemeralModelRuntime {
  completeSimple: (
    model: Model<Api>,
    context: Context,
    options?: Record<string, unknown>,
  ) => Promise<EphemeralCompleteSimpleResult>;
}

export interface EphemeralSamplingSnapshot {
  sessionId: string;
  promptCacheFamilyId: string;
  model: Model<Api> | null;
  modelRuntime: EphemeralModelRuntime;
  systemPrompt: string;
  /** Post-before_agent_start forced system prompt from the active/last run, if any. */
  forcedSystemPrompt?: string;
  messages: AgentMessage[];
  tools: Tool[];
  /** Effective proactive guidance state for this session's current/last turn. */
  proactiveGuidanceEnabled?: boolean;
  isRunning: boolean;
  hasPendingApproval: boolean;
  hasPendingQuestion?: boolean;
  lastAssistantRowId: string | null;
  lastAssistantStopReason: string | null;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_AVOID_ITEMS = 6;
const MAX_SUGGESTION_CHARS = 240;

function providerSessionHeaders(model: Model<Api>, sessionId: string): Record<string, string> | undefined {
  const baseUrl = typeof model.baseUrl === "string" ? model.baseUrl : "";
  if (!baseUrl) return undefined;
  try {
    const parsed = new URL(baseUrl);
    if (parsed.hostname.toLowerCase() === "opencode.ai") {
      return { "x-opencode-session": sessionId };
    }
  } catch {
    /* ignore malformed baseUrl */
  }
  const ccHeaders = commandCodeSessionHeaders(baseUrl, sessionId);
  return ccHeaders && Object.keys(ccHeaders).length > 0 ? ccHeaders : undefined;
}

/**
 * Mirrors the exact pure context pipeline executed for the main turn in
 * alt-theory-core.ts & Pi AgentSession without running side-effectful hooks
 * or mutating session history:
 *   1. applyProactiveGuidance (first user message, when enabled)
 *   2. labelCompactionSummaries + sanitizeOrphanedToolCalls
 *   3. forced system prompt projection (if before_agent_start replaced systemPrompt)
 *   4. convertToLlm
 *   5. collapseSystemMessages
 */
export function buildAlignedPrefixMessages(snapshot: Pick<
  EphemeralSamplingSnapshot,
  "messages" | "proactiveGuidanceEnabled" | "forcedSystemPrompt" | "systemPrompt"
>): Context["messages"] {
  const guided = applyProactiveGuidance(snapshot.messages, snapshot.proactiveGuidanceEnabled === true);
  let prepared = sanitizeOrphanedToolCalls(labelCompactionSummaries(guided));

  // Match Pi AgentSession._installAgentForcedPromptProjection() when a
  // before_agent_start hook (model-reminders, omitIncidentalCwd) forced the prompt.
  const forced = snapshot.forcedSystemPrompt;
  if (forced !== undefined) {
    const systemMsgs = prepared.filter((m) => "role" in m && m.role === "system");
    const lastSys = systemMsgs[systemMsgs.length - 1] as
      | (AgentMessage & { toolsAdded?: unknown; timestamp?: number })
      | undefined;
    if (lastSys) {
      const head = {
        role: "system" as const,
        content: forced,
        ...(lastSys.toolsAdded ? { toolsAdded: lastSys.toolsAdded } : {}),
        timestamp: lastSys.timestamp ?? Date.now(),
      } as AgentMessage;
      prepared = [head, ...prepared.filter((m) => !("role" in m && m.role === "system"))];
    }
  }

  const converted = convertToLlm(prepared);
  return collapseSystemMessages({ messages: converted } as never).messages;
}

export function buildSuggestionInstruction(
  preferences: ComposerSuggestionPreferences,
  avoid: string[],
  lang?: string,
): string {
  const lines: string[] = [
    "[Ephemeral next-turn composer suggestion — do not call any tools, do not explain your reasoning.]",
    "Predict one concise, natural next message the user would likely type into the composer right now, written strictly in the user's voice (as a direct prompt to the assistant, not advice to the user).",
    "Match the language of the conversation" + (lang ? ` (UI locale hint: ${lang})` : "") + ".",
    "Keep it short (one sentence or a tight clause, no quotes, no bullet points, no preamble).",
    "If the conversation just reached a closed ending or no helpful follow-up makes sense, reply with exact token: NONE",
  ];

  const extraDirections: string[] = [];
  if (preferences.critique) {
    extraDirections.push(
      "Critique & verify: you may point out a potential gap, unchecked assumption, edge case, or flaw in the previous answer and ask to verify or correct it.",
    );
  }
  if (preferences.explore) {
    extraDirections.push(
      "Explore further: you may open a useful adjacent angle, deeper comparison, or next conceptual direction.",
    );
  }
  if (preferences.features) {
    extraDirections.push(
      "Suggest helpful workflows: when genuinely fitting, you may phrase the user's next message to use an available Alt Theory workflow (such as branching to compare, opening a side note, or switching role/knowledge base), without claiming any action has already been started.",
    );
  }
  if (extraDirections.length > 0) {
    lines.push("Enabled preference directions (combine naturally, still output only one single-turn user message):");
    for (const dir of extraDirections) lines.push(`- ${dir}`);
  }

  const cleanedAvoid = avoid
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(-MAX_AVOID_ITEMS);
  if (cleanedAvoid.length > 0) {
    lines.push("Do NOT repeat or lightly rephrase these already-shown candidates; propose a clearly different direction:");
    for (const item of cleanedAvoid) lines.push(`- ${item}`);
  }

  return lines.join("\n");
}

export function sanitizeSuggestionText(raw: string, avoid: string[] = []): string | null {
  let text = raw.trim();
  if (!text) return null;

  const fence = /^```(?:\w+)?\s*([\s\S]*?)\s*```$/i.exec(text);
  if (fence) text = fence[1].trim();

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  text = lines[0] ?? "";
  if (!text) return null;

  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'")) ||
    (text.startsWith("“") && text.endsWith("”")) ||
    (text.startsWith("「") && text.endsWith("」"))
  ) {
    text = text.slice(1, -1).trim();
  }

  text = text.replace(/^[-*•]\s+/, "").trim();

  if (!text) return null;
  if (/^(none|null|n\/a|无|暂无|无需建议)[.。!！]?$/i.test(text)) return null;
  if (text.length > MAX_SUGGESTION_CHARS) {
    text = text.slice(0, MAX_SUGGESTION_CHARS).trim();
  }

  const normalized = text.toLowerCase();
  for (const prev of avoid) {
    if (prev.trim().toLowerCase() === normalized) return null;
  }

  return text;
}

export function extractSuggestionUsage(
  usage: Usage | undefined,
  model: Model<Api>,
): ComposerSuggestionUsage | null {
  if (!usage) return null;
  const input = typeof usage.input === "number" ? usage.input : 0;
  const output = typeof usage.output === "number" ? usage.output : 0;
  const cacheRead = typeof usage.cacheRead === "number" ? usage.cacheRead : 0;
  const cacheWrite = typeof usage.cacheWrite === "number" ? usage.cacheWrite : 0;
  const totalTokens =
    typeof usage.totalTokens === "number"
      ? usage.totalTokens
      : input + output + cacheRead + cacheWrite;
  const costTotal = typeof usage.cost?.total === "number" ? usage.cost.total : 0;
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    totalTokens,
    costTotal,
    model: model.id,
    provider: model.provider,
  };
}

export async function sampleComposerSuggestion(
  snapshot: EphemeralSamplingSnapshot,
  request: ComposerSuggestionRequest = {},
  options: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<ComposerSuggestionResponse> {
  if (snapshot.isRunning) {
    return { suggestion: null, sourceReplyId: snapshot.lastAssistantRowId, usage: null, skippedReason: "running" };
  }
  if (snapshot.hasPendingApproval) {
    return { suggestion: null, sourceReplyId: snapshot.lastAssistantRowId, usage: null, skippedReason: "pending_approval" };
  }
  if (snapshot.hasPendingQuestion) {
    return { suggestion: null, sourceReplyId: snapshot.lastAssistantRowId, usage: null, skippedReason: "pending_question" };
  }
  if (!snapshot.model) {
    return { suggestion: null, sourceReplyId: snapshot.lastAssistantRowId, usage: null, skippedReason: "no_model" };
  }
  if (!snapshot.lastAssistantRowId) {
    return { suggestion: null, sourceReplyId: null, usage: null, skippedReason: "no_assistant_reply" };
  }
  if (snapshot.lastAssistantStopReason === "aborted" || snapshot.lastAssistantStopReason === "error") {
    return { suggestion: null, sourceReplyId: snapshot.lastAssistantRowId, usage: null, skippedReason: "incomplete_reply" };
  }
  if (request.sourceReplyId && request.sourceReplyId !== snapshot.lastAssistantRowId) {
    return { suggestion: null, sourceReplyId: snapshot.lastAssistantRowId, usage: null, skippedReason: "stale_reply" };
  }

  const preferences: ComposerSuggestionPreferences = {
    critique: request.preferences?.critique === true,
    explore: request.preferences?.explore === true,
    features: request.preferences?.features === true,
  };
  const avoid = (request.avoid ?? []).filter((item) => typeof item === "string" && item.trim().length > 0);

  const baseLlmMessages = buildAlignedPrefixMessages(snapshot);
  const hasLeadingSystem = baseLlmMessages[0]?.role === "system";
  const instruction = buildSuggestionInstruction(preferences, avoid, request.lang);
  const context: Context = {
    // When agent.state.messages already carries the leading role:"system" message
    // (including content, sections, and toolsAdded), passing systemPrompt/tools at
    // the Context top level would cause pi-ai normalizeContext() to prepend a second
    // system message and double the system prompt, breaking prompt-cache prefix reuse.
    ...(hasLeadingSystem
      ? {}
      : {
          systemPrompt: snapshot.systemPrompt,
          tools: snapshot.tools.length > 0 ? snapshot.tools : undefined,
        }),
    messages: [
      ...baseLlmMessages,
      {
        role: "user",
        content: instruction,
        timestamp: Date.now(),
      },
    ],
  };

  const headers = providerSessionHeaders(snapshot.model, snapshot.sessionId);
  const response = await snapshot.modelRuntime.completeSimple(snapshot.model, context, {
    toolChoice: "none",
    disableContinuation: true,
    maxTokens: 160,
    maxRetries: 0,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    sessionId: snapshot.promptCacheFamilyId,
    ...(headers ? { headers } : {}),
    onPayload: (payload: unknown) => preservePromptCacheFamily(payload, snapshot.promptCacheFamilyId),
    signal: options.signal,
  });

  const usage = extractSuggestionUsage(response.usage, snapshot.model);
  if (response.stopReason === "aborted" || response.stopReason === "error") {
    return {
      suggestion: null,
      sourceReplyId: snapshot.lastAssistantRowId,
      usage,
      skippedReason: response.stopReason,
    };
  }

  const rawText = (response.content ?? [])
    .filter((block): block is { type: "text"; text: string } => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n");

  const suggestion = sanitizeSuggestionText(rawText, avoid);
  return {
    suggestion,
    sourceReplyId: snapshot.lastAssistantRowId,
    usage,
    ...(suggestion ? {} : { skippedReason: "empty" }),
  };
}
