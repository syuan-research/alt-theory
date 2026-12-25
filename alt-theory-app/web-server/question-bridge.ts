/**
 * Question bridge for the lead agent's structured questions (conversation
 * guidance, 2026-12).
 *
 * One pending question card per conversation. The ask_questions tool waits on
 * the promise; the web UI renders the request, lets the user select, edit, add
 * notes and submit several answers at once, skip, or simply reply in ordinary
 * chat. Stopping the run or disposing the session cancels the wait, so nothing
 * lingers after the user acted or left.
 */

import { randomUUID } from "crypto";
import type {
  QuestionAnswer,
  QuestionOption,
  QuestionRequestInput,
  QuestionRequestItem,
  QuestionRequestPayload,
  RespondQuestionPayload,
} from "../frontend/src/api/types.js";

export type QuestionResolution = "answered" | "skipped" | "chat" | "cancelled";

export type QuestionOutcome =
  | { questionId: string; status: "answered"; answers: QuestionAnswer[]; note?: string }
  | { questionId: string; status: "skipped" }
  | { questionId: string; status: "chat"; text: string }
  | { questionId: string; status: "cancelled" }
  | { questionId: string; status: "deferred" }
  | { questionId: string; status: "busy" }
  | { questionId: string; status: "unavailable" };

export interface QuestionBridgeEvents {
  onRequest?: (request: QuestionRequestPayload) => void;
  onResolve?: (questionId: string, resolution: QuestionResolution) => void;
}

interface PendingQuestion {
  request: QuestionRequestPayload;
  finish: (outcome: QuestionOutcome, resolution: QuestionResolution) => void;
}

const MAX_QUESTIONS = 5;
const MAX_OPTIONS = 6;

function trimmed(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Normalize a tool request into the card's shape; invalid input throws. */
export function normalizeQuestionInput(input: unknown): QuestionRequestInput {
  if (!input || typeof input !== "object") {
    throw new Error("Provide 1–5 questions.");
  }
  const raw = input as Record<string, unknown>;
  const rawQuestions = Array.isArray(raw.questions) ? raw.questions : [];
  if (rawQuestions.length === 0) throw new Error("Provide at least one question.");
  if (rawQuestions.length > MAX_QUESTIONS) {
    throw new Error(`Ask at most ${MAX_QUESTIONS} questions at a time.`);
  }
  const questions: QuestionRequestInput["questions"] = [];
  for (let index = 0; index < rawQuestions.length; index++) {
    const item = rawQuestions[index];
    if (!item || typeof item !== "object") {
      throw new Error(`Question ${index + 1} is missing its text.`);
    }
    const entry = item as Record<string, unknown>;
    const question = trimmed(entry.question, 500);
    if (!question) throw new Error(`Question ${index + 1} is missing its text.`);
    const options: QuestionOption[] = [];
    const seen = new Set<string>();
    const rawOptions = Array.isArray(entry.options) ? entry.options : [];
    for (const rawOption of rawOptions) {
      if (options.length >= MAX_OPTIONS) break;
      const option = rawOption && typeof rawOption === "object"
        ? (rawOption as Record<string, unknown>)
        : null;
      const label = trimmed(option?.label, 120);
      if (!label || seen.has(label)) continue;
      seen.add(label);
      const description = trimmed(option?.description, 300);
      options.push({ label, ...(description ? { description } : {}) });
    }
    const why = trimmed(entry.why, 300);
    questions.push({
      question,
      ...(why ? { why } : {}),
      ...(options.length ? { options } : {}),
      ...(entry.multiple === true ? { multiple: true } : {}),
    });
  }
  const title = trimmed(raw.title, 200);
  const context = trimmed(raw.context, 1500);
  return {
    ...(title ? { title } : {}),
    ...(context ? { context } : {}),
    questions,
  };
}

export function toRequestItems(input: QuestionRequestInput): QuestionRequestItem[] {
  return input.questions.map((question, index) => ({
    id: `q${index + 1}`,
    question: question.question,
    ...(question.why ? { why: question.why } : {}),
    options: question.options ?? [],
    ...(question.multiple ? { multiple: true } : {}),
  }));
}

function normalizeAnswers(
  request: QuestionRequestPayload,
  rawAnswers: unknown,
): QuestionAnswer[] {
  if (!Array.isArray(rawAnswers)) return [];
  const byId = new Map<string, unknown>();
  for (const raw of rawAnswers) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    if (typeof entry.id === "string" && !byId.has(entry.id)) byId.set(entry.id, entry);
  }
  const answers: QuestionAnswer[] = [];
  for (const question of request.questions) {
    const raw = byId.get(question.id);
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as Record<string, unknown>;
    const offered = new Set(question.options.map((option) => option.label));
    const selected: string[] = [];
    if (Array.isArray(entry.selected)) {
      for (const value of entry.selected) {
        if (typeof value === "string" && offered.has(value) && !selected.includes(value)) {
          selected.push(value);
        }
      }
    }
    if (!question.multiple && selected.length > 1) selected.splice(1);
    const other = trimmed(entry.other, 4000);
    if (selected.length || other) {
      answers.push({ id: question.id, selected, ...(other ? { other } : {}) });
    }
  }
  return answers;
}

export class QuestionBridge {
  private pending: PendingQuestion | null = null;

  constructor(
    private readonly sessionId: string,
    private readonly events: QuestionBridgeEvents = {},
  ) {}

  ask(input: QuestionRequestInput, signal?: AbortSignal): Promise<QuestionOutcome> {
    let normalized: QuestionRequestInput;
    try {
      normalized = normalizeQuestionInput(input);
    } catch (error) {
      return Promise.reject(error);
    }
    if (this.pending) {
      return Promise.resolve({ questionId: "", status: "busy" });
    }
    if (signal?.aborted) {
      return Promise.resolve({ questionId: "", status: "cancelled" });
    }
    const request: QuestionRequestPayload = {
      sessionId: this.sessionId,
      questionId: randomUUID(),
      ...normalized,
      questions: toRequestItems(normalized),
      createdAt: Date.now(),
    };
    return new Promise<QuestionOutcome>((resolve) => {
      let settled = false;
      const onAbort = () => {
        finish({ questionId: request.questionId, status: "cancelled" }, "cancelled");
      };
      const finish = (outcome: QuestionOutcome, resolution: QuestionResolution) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        if (this.pending?.request.questionId === request.questionId) {
          this.pending = null;
        }
        this.events.onResolve?.(request.questionId, resolution);
        resolve(outcome);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.pending = { request, finish };
      this.events.onRequest?.(request);
    });
  }

  respond(
    payload: RespondQuestionPayload,
  ): "ok" | "missing" | "invalid" {
    const pending = this.pending;
    if (!pending || pending.request.questionId !== payload.questionId) {
      return "missing";
    }
    const questionId = pending.request.questionId;
    if (payload.skipped === true) {
      pending.finish({ questionId, status: "skipped" }, "skipped");
      return "ok";
    }
    const answers = normalizeAnswers(pending.request, payload.answers);
    const note = trimmed(payload.note, 4000);
    if (answers.length === 0 && !note) return "invalid";
    pending.finish(
      {
        questionId,
        status: "answered",
        answers,
        ...(note ? { note } : {}),
      },
      "answered",
    );
    return "ok";
  }

  /** The user answered in ordinary chat, or changed direction. */
  answerByChat(text: string): boolean {
    const pending = this.pending;
    if (!pending) return false;
    const questionId = pending.request.questionId;
    const value = text.trim();
    pending.finish({ questionId, status: "chat", text: value }, "chat");
    return true;
  }

  cancelAll(): void {
    const pending = this.pending;
    if (!pending) return;
    const questionId = pending.request.questionId;
    pending.finish({ questionId, status: "cancelled" }, "cancelled");
  }

  listPending(): QuestionRequestPayload[] {
    return this.pending ? [this.pending.request] : [];
  }
}
