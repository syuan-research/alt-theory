/**
 * Projection of ask_questions calls/results into readable transcript cards
 * (conversation guidance, 2026-12). The model sees English result text; the
 * UI reads the same structured request/answers from tool arguments and
 * result details instead of parsing that text.
 */

import type {
  QuestionAnswer,
  QuestionCardData,
  QuestionCardRequest,
  QuestionCardStatus,
  QuestionOption,
  QuestionRequestInput,
  QuestionRequestItem,
} from "../frontend/src/api/types.js";
import { normalizeQuestionInput, toRequestItems } from "./question-bridge.js";

const DISPLAY_STATUSES: readonly QuestionCardStatus[] = [
  "answered", "skipped", "chat", "cancelled",
];
const HIDDEN_STATUSES = new Set(["unavailable", "deferred", "busy", "invalid"]);

/** Normalize tool call arguments into the card request (undefined when invalid). */
export function questionRequestFromArgs(args: unknown): QuestionCardRequest | undefined {
  try {
    return questionRequestFromInput(normalizeQuestionInput(args));
  } catch {
    return undefined;
  }
}

/** The display request for an already-normalized input. */
export function questionRequestFromInput(input: QuestionRequestInput): QuestionCardRequest {
  return {
    ...(input.title ? { title: input.title } : {}),
    ...(input.context ? { context: input.context } : {}),
    questions: toRequestItems(input),
  };
}

function sanitizeRequest(raw: unknown): QuestionCardRequest | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const value = raw as Record<string, unknown>;
  const rawQuestions = Array.isArray(value.questions) ? value.questions : [];
  const questions: QuestionRequestItem[] = [];
  for (const rawQuestion of rawQuestions) {
    if (!rawQuestion || typeof rawQuestion !== "object") continue;
    const item = rawQuestion as Record<string, unknown>;
    if (typeof item.id !== "string" || typeof item.question !== "string") continue;
    const options: QuestionOption[] = [];
    if (Array.isArray(item.options)) {
      for (const rawOption of item.options) {
        if (!rawOption || typeof rawOption !== "object") continue;
        const option = rawOption as Record<string, unknown>;
        if (typeof option.label !== "string") continue;
        options.push({
          label: option.label,
          ...(typeof option.description === "string" ? { description: option.description } : {}),
        });
      }
    }
    questions.push({
      id: item.id,
      question: item.question,
      ...(typeof item.why === "string" ? { why: item.why } : {}),
      options,
      ...(item.multiple === true ? { multiple: true } : {}),
    });
  }
  if (questions.length === 0) return undefined;
  return {
    ...(typeof value.title === "string" && value.title ? { title: value.title } : {}),
    ...(typeof value.context === "string" && value.context ? { context: value.context } : {}),
    questions,
  };
}

function sanitizeAnswers(raw: unknown): QuestionAnswer[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const answers: QuestionAnswer[] = [];
  for (const rawAnswer of raw) {
    if (!rawAnswer || typeof rawAnswer !== "object") continue;
    const answer = rawAnswer as Record<string, unknown>;
    if (typeof answer.id !== "string") continue;
    const selected = Array.isArray(answer.selected)
      ? answer.selected.filter((label): label is string => typeof label === "string")
      : [];
    const other = typeof answer.other === "string" && answer.other ? answer.other : undefined;
    if (selected.length === 0 && !other) continue;
    answers.push({ id: answer.id, selected, ...(other ? { other } : {}) });
  }
  return answers.length ? answers : undefined;
}

/** The transcript card for a terminal tool result, or undefined to hide it. */
export function questionCardFromDetails(
  details: unknown,
  fallbackRequest?: QuestionCardRequest,
): QuestionCardData | undefined {
  if (!details || typeof details !== "object") return undefined;
  const value = details as Record<string, unknown>;
  const status = value.status;
  if (typeof status !== "string" || !DISPLAY_STATUSES.includes(status as QuestionCardStatus)) {
    return undefined;
  }
  const questionId = typeof value.questionId === "string" ? value.questionId : "";
  // A cancellation before a card was shown leaves nothing to read.
  if (status === "cancelled" && !questionId) return undefined;
  const request = sanitizeRequest(value.request) ?? fallbackRequest;
  if (!request) return undefined;
  const answers = status === "answered" ? sanitizeAnswers(value.answers) : undefined;
  const note = status === "answered" && typeof value.note === "string" && value.note
    ? value.note
    : undefined;
  return {
    questionId,
    status: status as QuestionCardStatus,
    request,
    ...(answers ? { answers } : {}),
    ...(note ? { note } : {}),
  };
}
/** How a tool result settles the call's provisional card. */
export function questionCardResolution(
  details: unknown,
  fallbackRequest?: QuestionCardRequest,
): { resolved: boolean; card?: QuestionCardData } {
  if (!details || typeof details !== "object") return { resolved: false };
  const status = (details as Record<string, unknown>).status;
  if (typeof status !== "string") return { resolved: false };
  if (HIDDEN_STATUSES.has(status)) return { resolved: true };
  const card = questionCardFromDetails(details, fallbackRequest);
  if (card) return { resolved: true, card };
  // A cancellation before the card was shown (empty id) is hidden, not provisional.
  return { resolved: status === "cancelled" };
}

/** Provisional card while a tool call has no result yet (hidden while running). */
export function pendingQuestionCard(args: unknown): QuestionCardData | undefined {
  const request = questionRequestFromArgs(args);
  if (!request) return undefined;
  return { questionId: "", status: "pending", request };
}

/** A call the run stopped before any result was recorded reads as unanswered. */
export function unansweredQuestionCard(
  question: QuestionCardData | undefined,
): QuestionCardData | undefined {
  return question && question.status === "pending"
    ? { ...question, status: "unanswered" }
    : question;
}