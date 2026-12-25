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

test("guidance is appended only to the first user message and only when enabled", () => {
  const messages = [user("first"), assistant("reply"), user("second")];
  assert.equal(applyProactiveGuidance(messages, false), messages);
  const next = applyProactiveGuidance(messages, true);
  assert.notEqual(next, messages);
  assert.notEqual(next[0], messages[0]);
  assert.equal(next[1], messages[1]);
  assert.equal(next[2], messages[2]);
  assert.match((next[0] as { content: string }).content, /first\n\n<proactive_guidance>/);
  assert.ok((next[0] as { content: string }).content.endsWith("</proactive_guidance>"));
  assert.equal((messages[0] as { content: string }).content, "first");
  assert.equal((next[2] as { content: string }).content, "second");
  assert.equal(applyProactiveGuidance(next, true), next);
});

test("consecutive enabled requests keep a stable prefix across turns and tool loops", () => {
  const u1 = user("first question");
  const a1 = assistant("first answer");
  const u2 = user("follow-up");
  const toolCall = assistant("calling a tool");
  const toolResult = {
    role: "toolResult",
    toolCallId: "call-1",
    toolName: "read",
    content: [{ type: "text", text: "file body" }],
  } as unknown as AgentMessage;
  const first = applyProactiveGuidance([u1], true);
  const second = applyProactiveGuidance([u1, a1, u2], true);
  const loop = applyProactiveGuidance([u1, a1, toolCall, toolResult], true);
  const disabledAgain = applyProactiveGuidance([u1, a1, u2], false);
  // The earlier request stays a byte-identical prefix of every later one.
  assert.deepEqual(second.slice(0, first.length), first);
  assert.deepEqual(loop.slice(0, first.length), first);
  assert.equal((second[0] as { content: string }).content, (first[0] as { content: string }).content);
  assert.equal(JSON.stringify(second).split("<proactive_guidance>").length - 1, 1);
  assert.equal(JSON.stringify(loop).split("<proactive_guidance>").length - 1, 1);
  // Turning the switch off restores the untouched history (one cache miss).
  assert.equal((disabledAgain[0] as { content: string }).content, "first question");
  assert.equal(JSON.stringify(disabledAgain).includes("<proactive_guidance>"), false);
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
