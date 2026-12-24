import assert from "node:assert/strict";
import test from "node:test";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
  PROACTIVE_GUIDANCE_REMINDER,
  applyProactiveGuidance,
  createProactiveGuidanceExtension,
} from "./proactive-guidance.js";

const user = (content: string | Array<{ type: "text"; text: string }>): AgentMessage => ({
  role: "user",
  content,
  timestamp: 1,
}) as AgentMessage;
const assistant = (text: string): AgentMessage => ({
  role: "assistant",
  content: [{ type: "text", text }],
}) as AgentMessage;

test("guidance is appended only to the last user message and only when enabled", () => {
  const messages = [user("first"), assistant("reply"), user("second")];
  assert.equal(applyProactiveGuidance(messages, false), messages);
  const next = applyProactiveGuidance(messages, true);
  assert.notEqual(next, messages);
  assert.notEqual(next[2], messages[2]);
  assert.equal(next[0], messages[0]);
  assert.equal(next[1], messages[1]);
  assert.match((next[2] as { content: string }).content, /second\n\n<proactive_guidance>/);
  assert.ok((next[2] as { content: string }).content.endsWith("</proactive_guidance>"));
  assert.equal((messages[2] as { content: string }).content, "second");
  assert.equal(applyProactiveGuidance(next, true), next);
});

test("array content gets one trailing text block and stays immutable", () => {
  const content = [{ type: "text" as const, text: "look at this" }];
  const messages = [user(content), assistant("ok")];
  const next = applyProactiveGuidance(messages, true);
  const blocks = (next[0] as { content: Array<{ type: string; text?: string }> }).content;
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].text, "look at this");
  assert.equal(blocks[1].text, PROACTIVE_GUIDANCE_REMINDER);
  assert.equal(content.length, 1);
  assert.equal(applyProactiveGuidance(next, true), next);
});

test("no user message leaves the context untouched", () => {
  const messages = [assistant("hello")];
  assert.equal(applyProactiveGuidance(messages, true), messages);
  assert.equal(applyProactiveGuidance([], true).length, 0);
});

test("the extension follows the live switch on every context call", () => {
  const handlers = new Map<string, (...args: any[]) => any>();
  const api = {
    on: (name: string, handler: (...args: any[]) => any) => {
      handlers.set(name, handler);
    },
  } as unknown as ExtensionAPI;
  let enabled = false;
  createProactiveGuidanceExtension(() => enabled)(api);
  const context = handlers.get("context")!;
  const messages = [user("hello")];
  assert.equal(context({ type: "context", messages }), undefined);
  enabled = true;
  const result = context({ type: "context", messages });
  assert.match((result.messages[0] as { content: string }).content, /proactive guidance/);
  enabled = false;
  assert.equal(context({ type: "context", messages: result.messages }), undefined);
});
