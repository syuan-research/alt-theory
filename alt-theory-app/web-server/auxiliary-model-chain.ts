import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { Model } from "@earendil-works/pi-ai";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import { isNoModelPlaceholder } from "../core/alt-theory-core.js";

export interface AuxiliaryModel {
  provider: string;
  modelId: string;
  thinkingLevel?: ThinkingLevel;
}

export interface AuxiliaryStep {
  model: Model<any>;
  thinkingLevel?: ThinkingLevel;
  label: string;
}

export function buildAuxiliaryChain(
  runtime: ModelRuntime,
  candidates: readonly (AuxiliaryModel | null | undefined)[],
): AuxiliaryStep[] {
  const steps: AuxiliaryStep[] = [];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const { provider, modelId, thinkingLevel } = candidate;
    const model = runtime.getModel(provider, modelId);
    if (!model || isNoModelPlaceholder(model) ||
      steps.some((step) => step.model === model && step.thinkingLevel === thinkingLevel)) continue;
    steps.push({
      model, thinkingLevel,
      label: `${provider}/${modelId}${thinkingLevel ? ` · ${thinkingLevel}` : ""}`,
    });
  }
  return steps;
}

export async function runAuxiliaryChain<T>(
  steps: readonly AuxiliaryStep[],
  run: (step: AuxiliaryStep) => Promise<T>,
  options: {
    signal?: AbortSignal;
    onFallback?: (failed: string, next: string, reason: string) => void;
  } = {},
): Promise<{ value: T; step: AuxiliaryStep } | { failure: string }> {
  let failure = "no model is available";
  for (const [index, step] of steps.entries()) {
    if (options.signal?.aborted) return { failure: "the run was stopped" };
    if (index > 0) options.onFallback?.(steps[index - 1]!.label, step.label, failure);
    try {
      return { value: await run(step), step };
    } catch (error) {
      if (options.signal?.aborted) return { failure: "the run was stopped" };
      failure = error instanceof Error ? error.message.split("\n")[0].slice(0, 160) : String(error);
    }
  }
  return { failure };
}
