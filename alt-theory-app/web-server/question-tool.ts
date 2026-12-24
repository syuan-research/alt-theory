/**
 * ask_questions: the lead agent's structured question tool (conversation
 * guidance, 2026-12). The model-facing contract lives here; SessionService
 * hands the request to the conversation's QuestionBridge and UI.
 */

import { Type } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { QuestionRequestInput } from "../frontend/src/api/types.js";
import type { QuestionOutcome } from "./question-bridge.js";

export interface QuestionHost {
  askQuestions(
    sessionId: string,
    input: QuestionRequestInput,
    signal?: AbortSignal,
  ): Promise<QuestionOutcome>;
}

const optionSchema = Type.Object({
  label: Type.String({ description: "Short option label, shown on the card" }),
  description: Type.Optional(
    Type.String({ description: "What choosing this option means or implies" }),
  ),
});

const parameters = Type.Object({
  title: Type.Optional(
    Type.String({ description: "Short heading for the question card" }),
  ),
  context: Type.Optional(
    Type.String({ description: "One or two sentences on what you are deciding" }),
  ),
  questions: Type.Array(
    Type.Object({
      question: Type.String({ description: "The question the user should answer" }),
      why: Type.Optional(
        Type.String({ description: "Why the answer matters for the next step" }),
      ),
      options: Type.Optional(
        Type.Array(optionSchema, {
          description: "0–6 concrete options; use descriptions to show real differences",
        }),
      ),
      multiple: Type.Optional(
        Type.Boolean({ description: "true when more than one option may be chosen" }),
      ),
    }),
    {
      minItems: 1,
      maxItems: 5,
      description: "1–5 questions shown together on one card",
    },
  ),
});

const text = (value: string, questionId: string, status: string) => ({
  content: [{ type: "text" as const, text: value }],
  details: { questionId, status },
});

export function formatQuestionOutcome(
  input: QuestionRequestInput,
  outcome: QuestionOutcome,
): string {
  switch (outcome.status) {
    case "answered": {
      const lines = ["The user answered your questions:"];
      input.questions.forEach((question, index) => {
        const id = `q${index + 1}`;
        const answer = outcome.answers.find((entry) => entry.id === id);
        lines.push(`${index + 1}. ${question.question.trim()}`);
        if (!answer) {
          lines.push("   No answer given.");
          return;
        }
        if (answer.selected.length) {
          lines.push(`   Selected: ${answer.selected.join("; ")}`);
        }
        if (answer.other) {
          lines.push(`   Own answer: ${answer.other}`);
        }
      });
      if (outcome.note) lines.push(`Additional note: ${outcome.note}`);
      lines.push(
        "Use these answers to continue. Do not ask the same questions again unless the user's answer leaves a real ambiguity.",
      );
      return lines.join("\n");
    }
    case "skipped":
      return "The user skipped these questions without answering. Continue with your best judgment; ask again only if a missing answer truly blocks the work.";
    case "chat":
      return "The user chose to reply directly in the chat instead of using the question card. Their message arrives as the next user message; use it as the answer and do not ask these questions again.";
    case "cancelled":
      return "The question card was closed without an answer (the run was stopped or the question was cancelled). Do not repeat it automatically.";
    case "unavailable":
      return "Questions cannot be shown during this unattended run. Continue with the information available and state any assumption you rely on.";
    case "busy":
      return "Another question card is already waiting for the user. Wait for that answer instead of asking again.";
  }
}

export function createQuestionTool(
  host: QuestionHost,
  sessionId: string,
): ToolDefinition<typeof parameters, { questionId: string; status: string }> {
  return {
    name: "ask_questions",
    label: "Ask the user questions",
    description:
      "Show the user a structured question card (1–5 questions) and wait for an answer. Use it when discovering a real preference, decision, or missing fact would materially change what you do next; the user can select options, edit several answers, add their own text, submit once, skip, or reply in ordinary chat. Do not use it for tool permission/approval or to stall a clear request. Questions work whether or not proactive guidance is on.",
    parameters,
    executionMode: "sequential",
    async execute(_id, params, signal) {
      try {
        const outcome = await host.askQuestions(sessionId, params as QuestionRequestInput, signal);
        return text(
          formatQuestionOutcome(params as QuestionRequestInput, outcome),
          outcome.questionId,
          outcome.status,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return text(
          `Could not show the question card: ${message} Continue without it or ask in plain text.`,
          "",
          "invalid",
        );
      }
    },
  };
}
