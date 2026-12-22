/**
 * Thinking-level resolver (v1.5 round 1, review card 3).
 *
 * The one rule for "which thinking level does this session run at": a level
 * the user chose is kept, or reported as clamped when the model cannot run
 * it; with no choice the model's midpoint level is used. Every model change
 * (open, switch, both fallback chains, subagent spawn) and the chip render
 * the answer of this function; nothing else computes a level.
 */
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";

export type ThinkingSource = "user" | "model-default" | "clamped";

export interface ResolvedThinking {
  /** Level the session runs at. */
  level: ThinkingLevel;
  source: ThinkingSource;
  /** The user's choice when it differs from `level` (source = clamped) or equals it (source = user). */
  chosen?: ThinkingLevel;
}

/** Pi's ordering (pi-ai EXTENDED_THINKING_LEVELS). */
export const THINKING_LEVEL_ORDER: readonly ThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

/** True for GPT-family model IDs (e.g. `gpt-5`, `gpt-5.2-codex`, `openai/gpt-4.1`, `chatgpt-4o-latest`). */
export function isGptModelId(modelId?: string): boolean {
  if (!modelId) return false;
  return /(?:^|[\/._-])(?:chat)?gpt(?:\d|[._-]|$)/i.test(modelId.trim());
}

/**
 * Default thinking level when the user has not chosen one explicitly:
 * GPT models default to "medium"; all other models default to "low".
 * If the preferred level is not supported by the model, clamp to the nearest
 * supported non-off level.
 */
export function defaultThinkingLevel(
  available: readonly ThinkingLevel[],
  modelId?: string,
): ThinkingLevel {
  const preferred: ThinkingLevel = isGptModelId(modelId) ? "medium" : "low";
  const enabled = available.filter((level) => level !== "off");
  if (enabled.length === 0) return preferred;
  if (enabled.includes(preferred)) return preferred;
  return clampThinkingLevel(enabled, preferred);
}

/**
 * Same rule as pi-ai `clampThinkingLevel`: the level itself when supported,
 * else the nearest higher supported level, else the nearest lower one.
 */
export function clampThinkingLevel(
  available: readonly ThinkingLevel[],
  level: ThinkingLevel,
): ThinkingLevel {
  if (available.includes(level)) return level;
  const from = THINKING_LEVEL_ORDER.indexOf(level);
  const supported = (candidate: ThinkingLevel) => available.includes(candidate);
  return (
    THINKING_LEVEL_ORDER.slice(from + 1).find(supported) ??
    THINKING_LEVEL_ORDER.slice(0, Math.max(from, 0)).reverse().find(supported) ??
    available[0] ??
    "off"
  );
}

/**
 * `chosen` present = the user (UI, preset, or deployment config) picked it.
 * An empty `available` list means the model's levels are unknown; the choice
 * is then kept as is and Pi's own clamp reports later via thinking_level_changed.
 */
export function resolveThinkingLevel(
  available: readonly ThinkingLevel[],
  chosen?: ThinkingLevel,
  modelId?: string,
): ResolvedThinking {
  if (chosen === undefined) {
    return { level: defaultThinkingLevel(available, modelId), source: "model-default" };
  }
  if (available.length === 0 || available.includes(chosen)) {
    return { level: chosen, source: "user", chosen };
  }
  return { level: clampThinkingLevel(available, chosen), source: "clamped", chosen };
}
