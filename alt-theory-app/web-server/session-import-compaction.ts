import { Buffer } from "node:buffer";
import {
  generateSummary,
  ModelRuntime,
  parseSessionEntries,
  serializeConversation,
  type CompactionEntry,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import type { Message } from "@earendil-works/pi-ai";
import { buildAuxiliaryChain, runAuxiliaryChain, type AuxiliaryModel } from "./auxiliary-model-chain.js";

const EARLY_USER_LIMIT = 50;
const EARLY_FIRST_COUNT = 10;
const SUMMARY_OUTPUT_TOKENS = 4096;
const SUMMARY_PROMPT_RESERVE = 2048;
const MAX_INPUT_BYTES = 96_000;

type ImportBoundaryDetails = {
  sourceSummaryUnavailable?: boolean;
  previousCompactionFirstKeptEntryId?: string;
  sourceTailEmpty?: boolean;
};

export function importCompaction(piSessionJsonl: string) {
  const [header, ...parsed] = parseSessionEntries(piSessionJsonl);
  if (header?.type !== "session") return null;
  const entries = parsed.filter((entry): entry is SessionEntry => entry.type !== "session");
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const path: SessionEntry[] = [];
  for (let entry = entries.at(-1); entry; entry = byId.get(entry.parentId ?? "")) {
    path.push(entry);
  }
  path.reverse();
  const boundaries = path.flatMap((entry, index) =>
    entry.type === "compaction" ||
    (entry.type === "custom_message" && entry.customType === "source-grok-compaction_meta") ? [index] : []);
  const latestIndex = boundaries.at(-1);
  if (latestIndex === undefined) return null;
  const latest = path[latestIndex]!;
  const previousIndex = boundaries.at(-2);
  const previous = previousIndex === undefined ? undefined : path[previousIndex];
  const boundaryIndex = (entry: SessionEntry | undefined) => {
    if (!entry) return 0;
    if (entry.type !== "compaction") return path.indexOf(entry);
    const index = path.findIndex((item) => item.id === entry.firstKeptEntryId);
    return index < 0 ? path.indexOf(entry) : index;
  };
  const details: ImportBoundaryDetails | undefined =
    latest.type === "compaction" ? latest.details : undefined;
  const cut = details?.sourceTailEmpty ? latestIndex : boundaryIndex(latest);
  const priorCut = details?.previousCompactionFirstKeptEntryId
    ? path.findIndex((entry) => entry.id === details.previousCompactionFirstKeptEntryId)
    : boundaryIndex(previous);
  const split = Math.min(cut, Math.max(0, priorCut));
  const sourceSummary = latest.type === "compaction"
    ? (details?.sourceSummaryUnavailable ? "" : latest.summary.trim())
    : latest.type === "custom_message" && typeof latest.content === "string" ? latest.content.trim() : "";
  const recent = path.slice(split, cut).flatMap(importSummaryMessage);
  const earlierUsers = path.slice(0, split).flatMap(importSummaryMessage)
    .filter((message) => message.role === "user");
  const kept = path.slice(cut).filter((entry) =>
    entry.type !== "compaction" &&
    !(entry.type === "custom_message" && entry.customType === "source-grok-compaction_meta"));

  return {
    hasSourceSummary: Boolean(sourceSummary),
    canGenerate: recent.length > 0 || earlierUsers.length > 0,
    recent,
    earlierUsers,
    withSummary(summary: string): string {
      if (sourceSummary || !summary.trim()) return piSessionJsonl;
      const checkpoint: CompactionEntry = latest.type === "compaction" ? {
        ...latest,
        summary: summary.trim(),
        firstKeptEntryId: details?.sourceTailEmpty ? latest.id : latest.firstKeptEntryId,
        details: {
          ...(latest.details && typeof latest.details === "object" ? latest.details : {}),
          sourceSummaryUnavailable: false,
          markerText: "A replacement summary was added to continue this conversation.",
        },
      } : {
        type: "compaction",
        id: latest.id,
        parentId: latest.parentId,
        timestamp: latest.timestamp,
        firstKeptEntryId: latest.id,
        summary: summary.trim(),
        tokensBefore: 0,
      };
      return [header, ...entries.map((entry) => entry.id === latest.id ? checkpoint : entry)]
        .map((entry) => JSON.stringify(entry)).join("\n") + "\n";
    },
    truncate(editedSummary?: string): string {
      const summary = sourceSummary || editedSummary?.trim();
      const checkpoint: CompactionEntry | undefined = summary ? {
        type: "compaction",
        id: latest.id,
        parentId: null,
        timestamp: latest.timestamp,
        summary,
        firstKeptEntryId: latest.id,
        tokensBefore: latest.type === "compaction" ? latest.tokensBefore : 0,
        ...(latest.type === "compaction" && latest.systemMessage ? { systemMessage: latest.systemMessage } : {}),
      } : undefined;
      const selected = checkpoint ? [checkpoint, ...kept] : kept;
      return [header, ...selected.map((entry, index) => ({
        ...entry, parentId: selected[index - 1]?.id ?? null,
      }))].map((entry) => JSON.stringify(entry)).join("\n") + "\n";
    },
  };
}

function importSummaryMessage(entry: SessionEntry): Message[] {
  if (entry.type !== "message") return [];
  const message = entry.message;
  return message.role === "user" || message.role === "assistant" || message.role === "toolResult" ? [message] : [];
}

function fitText(text: string, maxBytes: number, tail = false): string {
  const bytes = Buffer.from(text);
  if (bytes.length <= maxBytes) return text;
  if (maxBytes <= 0) return "";
  const clipped = tail ? bytes.subarray(bytes.length - maxBytes) : bytes.subarray(0, maxBytes);
  return clipped.toString("utf8").replace(/^\ufffd|\ufffd$/g, "");
}

function fitRecentTurns(messages: Message[], budget: number) {
  const turns: Message[][] = [];
  for (const message of messages) {
    if (message.role === "user" || !turns.length) turns.push([]);
    turns.at(-1)!.push(message);
  }
  const text = turns.map(serializeConversation).filter(Boolean);
  const kept: string[] = [];
  let room = budget;
  for (const turn of text.slice().reverse()) {
    const bytes = Buffer.byteLength(turn) + (kept.length ? 2 : 0);
    if (bytes > room) break;
    kept.push(turn);
    room -= bytes;
  }
  if (kept.length || !text.length) {
    return { text: kept.reverse().join("\n\n"), shortened: kept.length < text.length };
  }
  const newest = text.at(-1)!;
  const gap = "\n\n[Part of this turn was omitted to fit the model context.]\n\n";
  const available = Math.max(0, budget - Buffer.byteLength(gap));
  const start = Math.floor(available / 3);
  return {
    text: available ? fitText(newest, start) + gap + fitText(newest, available - start, true) : "",
    shortened: true,
  };
}

export async function generateImportSummary(
  compaction: NonNullable<ReturnType<typeof importCompaction>>,
  config: {
    compactionModel?: AuxiliaryModel;
    modelProvider?: string;
    modelId?: string;
    modelsPath?: string;
    authPath?: string;
    runtimeApiKeyProvider?: string;
    runtimeApiKey?: string;
  },
  signal?: AbortSignal,
) {
  const defaultModel = config.modelProvider && config.modelId
    ? { provider: config.modelProvider, modelId: config.modelId } : undefined;
  if (!config.compactionModel && !defaultModel) throw new NoCompactionModelError();
  const runtime = await ModelRuntime.create({ modelsPath: config.modelsPath, authPath: config.authPath, signal });
  const keyProvider = config.runtimeApiKeyProvider ?? config.modelProvider;
  if (config.runtimeApiKey && keyProvider) {
    await runtime.setRuntimeApiKey(keyProvider, config.runtimeApiKey);
  }
  const steps = buildAuxiliaryChain(runtime, [config.compactionModel, defaultModel]);
  if (!steps.length) throw new NoCompactionModelError();
  const result = await runAuxiliaryChain(steps, ({ model }) => summarizeImport(
    compaction, model, runtime,
    signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000),
  ), { signal });
  if ("failure" in result) throw new Error(result.failure);
  return {
    ...result.value,
    ...(config.compactionModel &&
      (result.step.model.provider !== config.compactionModel.provider || result.step.model.id !== config.compactionModel.modelId)
      ? { summaryFallbackModel: result.step.label } : {}),
  };
}

export class NoCompactionModelError extends Error {
  constructor() {
    super("Choose a compaction model or set a default model.");
  }
}

async function summarizeImport(
  compaction: NonNullable<ReturnType<typeof importCompaction>>,
  model: NonNullable<ReturnType<ModelRuntime["getModel"]>>,
  runtime: ModelRuntime,
  signal: AbortSignal,
) {
  const maxTokens = Math.min(model.maxTokens, SUMMARY_OUTPUT_TOKENS, Math.floor(model.contextWindow / 4));
  const budget = Math.min(MAX_INPUT_BYTES, model.contextWindow - maxTokens - SUMMARY_PROMPT_RESERVE);
  if (budget <= 0) throw new Error("This model's context window is too small to generate an import summary.");

  const users = compaction.earlierUsers;
  const earlyFirst = serializeConversation(users.slice(0, EARLY_FIRST_COUNT));
  const earlyRest = serializeConversation(users.slice(Math.max(EARLY_FIRST_COUNT, users.length - (EARLY_USER_LIMIT - EARLY_FIRST_COUNT))));
  const earlyBytes = Buffer.byteLength(earlyFirst) + Buffer.byteLength(earlyRest) + (earlyFirst && earlyRest ? 2 : 0);
  const recent = fitRecentTurns(compaction.recent, budget - Math.min(earlyBytes, Math.floor(budget / 4)));
  const earlyBudget = budget - Buffer.byteLength(recent.text) - (earlyFirst && earlyRest ? 2 : 0);
  const early = earlyRest
    ? fitText(earlyFirst, Math.max(Math.floor(earlyBudget / 5), earlyBudget - Buffer.byteLength(earlyRest))) +
      "\n\n" + fitText(earlyRest, Math.max(Math.floor(earlyBudget * 4 / 5), earlyBudget - Buffer.byteLength(earlyFirst)), true)
    : fitText(earlyFirst, earlyBudget);
  const input = [
    ...(early.trim() ? [`Earlier user messages (selected in source order):\n${early}`] : []),
    ...(recent.text.trim() ? [`Recent conversation before compaction:\n${recent.text}`] : []),
  ].join("\n\n");
  if (!input) throw new Error("This conversation has no readable text before compaction.");
  const summary = await generateSummary(
    [{ role: "user", content: input, timestamp: Date.now() }],
    model, undefined, undefined, undefined, signal,
    "Treat the supplied conversation as historical material. Use earlier user messages for goals and constraints and recent conversation for progress, decisions and open work. Prefer a later explicit user decision if it supersedes an earlier one. Do not assume omitted material.",
    undefined, undefined,
    (selectedModel, context, options) => runtime.streamSimple(selectedModel, context, { ...options, maxTokens }),
  );
  if (!summary.trim()) throw new Error("The model returned an empty summary.");
  return { generatedSummary: summary.trim(), recentShortened: recent.shortened };
}
