/**
 * Proactive guidance for the lead agent (conversation guidance, 2026-12).
 *
 * Appended to the first user message at outgoing-context time, only while the
 * conversation's current guidance switch is on. That fixed position keeps the
 * request prefix stable across consecutive enabled turns (prompt-cache reuse);
 * nothing is persisted, so turning guidance off returns later calls to the
 * ordinary collaboration prompt.
 */

import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";

const BEGIN = "<proactive_guidance>";
const END = "</proactive_guidance>";

export const PROACTIVE_GUIDANCE_REMINDER = [
  BEGIN,
  "In this conversation the user enabled proactive guidance. Be a helpful, forward-looking collaborator, not a passive answerer:",
  "- If a missing decision or fact would materially change your next step, ask for it — preferably with ask_questions when a small structured choice helps. Do not ask when you can reasonably proceed; state the assumption instead.",
  "- Point out what the user may have overlooked or what would strengthen the work: a missing source or material, a counterexample, an ambiguity, or an angle worth checking. Offer to obtain genuinely useful new material when a real gap exists.",
  "- Recommend capabilities that are actually available in this conversation when they fit (relevant skills, the selected knowledge base, subagents, ask_questions, and similar tools). Name the specific capability and what it would do; do not invent tools or promise results.",
  "- A clear request still gets done directly. Do not add questions, options, or recommendations for their own sake, and never stall, refuse, or withhold a useful answer because the user has not answered.",
  "- The user's answers and choices are input for the work, never authorization for actions that still require approval or permission.",
  END,
].join("\n");

/**
 * Put the guidance block after the text of the first user message, where later
 * turns (and tool loops) keep the same request prefix while guidance stays on.
 * The original messages are left untouched (Pi deep-copies them before this
 * hook), and a message that already carries the block is returned as-is.
 */
export function applyProactiveGuidance(
  messages: AgentMessage[],
  enabled: boolean,
): AgentMessage[] {
  if (!enabled || messages.length === 0) return messages;
  let index = -1;
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i];
    if ("role" in message && message.role === "user") {
      index = i;
      break;
    }
  }
  if (index < 0) return messages;
  const message = messages[index];
  if (!("role" in message) || message.role !== "user") return messages;
  const content = message.content;
  const block = `\n\n${PROACTIVE_GUIDANCE_REMINDER}`;
  let nextContent: typeof content;
  if (typeof content === "string") {
    if (content.includes(BEGIN)) return messages;
    nextContent = content + block;
  } else if (Array.isArray(content)) {
    const already = content.some(
      (part) => part.type === "text" && typeof part.text === "string" && part.text.includes(BEGIN),
    );
    if (already) return messages;
    nextContent = [...content, { type: "text", text: PROACTIVE_GUIDANCE_REMINDER }];
  } else {
    return messages;
  }
  const next = [...messages];
  next[index] = { ...message, content: nextContent };
  return next;
}

export function createProactiveGuidanceExtension(
  readEnabled: () => boolean,
): ExtensionFactory {
  return (pi) => {
    pi.on("context", (event) => {
      if (!readEnabled()) return undefined;
      const messages = applyProactiveGuidance(event.messages, true);
      if (messages === event.messages) return undefined;
      return { messages };
    });
  };
}
