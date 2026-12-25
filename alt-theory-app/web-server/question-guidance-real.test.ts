/**
 * Real Pi queue expansion/consumption with queued guidance, through the local
 * model stub: /skill and prompt-template text expands before enqueueing, and
 * per-entry metadata follows the actual queued text.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import test from "node:test";
import { createTestService, setupFixture } from "./session-service.fixture.js";
import type { SessionServiceEvent } from "./session-service.js";

function makeGate() {
  let mark!: () => void;
  let release!: () => void;
  const arrived = new Promise<void>((resolve) => { mark = resolve; });
  const released = new Promise<void>((resolve) => { release = resolve; });
  return { arrived, mark, released, release };
}

test("real Pi expands queued skill and template messages and applies each entry's guidance", { timeout: 30_000 }, async () => {
  const fixture = setupFixture();
  const templatesDir = join(fixture.root, "pi-prompts");
  mkdirSync(templatesDir, { recursive: true });
  writeFileSync(join(templatesDir, "brief.md"), "Template body for $ARGUMENTS", "utf-8");
  const gateTurn = makeGate();
  const gateDuplicates = makeGate();
  const requests: any[] = [];
  const provider = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += String(chunk);
    const parsed = JSON.parse(raw);
    requests.push(parsed);
    const rawText = JSON.stringify(parsed.messages ?? []);
    if (rawText.includes("hold turn")) {
      gateTurn.mark();
      await gateTurn.released;
    }
    if (rawText.includes("hold duplicates")) {
      gateDuplicates.mark();
      await gateDuplicates.released;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const delta = { role: "assistant", content: `reply ${requests.length}` };
    for (const choice of [
      { index: 0, delta, finish_reason: null },
      { index: 0, delta: {}, finish_reason: "stop" },
    ]) {
      res.write("data: " + JSON.stringify({
        id: "fixture", object: "chat.completion.chunk", created: 1,
        model: parsed.model, choices: [choice],
      }) + "\n\n");
    }
    res.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
  const port = (provider.address() as { port: number }).port;
  writeFileSync(fixture.runtimeModelConfig.modelsPath, JSON.stringify({ providers: {
    test: {
      baseUrl: `http://127.0.0.1:${port}/v1`,
      api: "openai-completions",
      apiKey: "test",
      models: [{ id: "test-model", contextWindow: 200_000, maxTokens: 4_000 }],
    },
  } }), "utf-8");
  const service = createTestService(
    { ...fixture, piPromptTemplatesDir: templatesDir },
    "internal",
    fixture.runtimeModelConfig,
  );
  try {
    const created = await service.createSession({
      rolePresetSlug: "role-conceptual-theory-companion",
      kbDomain: "ep-core",
      soulSlug: "soul-latest",
    });
    const id = created.sessionId;
    const managed = (service as any).sessions.get(id);
    const internal = service as any;
    const events: SessionServiceEvent[] = [];
    const guidanceAtSteer: Array<boolean | undefined> = [];
    const detach = service.attach(id, (event) => {
      events.push(event);
      if (event.type === "user_steered") {
        guidanceAtSteer.push(internal.proactiveGuidanceBySession.get(id));
      }
    });

    const first = service.runPrompt(id, "hold turn", undefined, undefined, false, false);
    await gateTurn.arrived;
    await service.queuePrompt(
      id, "/skill:at-conversation-summary via skill", undefined, "steer", true,
    );
    await service.queuePrompt(id, "/brief via template", undefined, "followUp", false);
    const steerEntry = managed.queuedEntries.steer[0];
    assert.ok(steerEntry, "the skill command expanded before enqueueing");
    assert.match(steerEntry.text, /Summarize\./);
    assert.match(steerEntry.text, /via skill/);
    assert.equal(steerEntry.text.startsWith("/skill:"), false);
    assert.equal(steerEntry.guidance, true);
    const followEntry = managed.queuedEntries.followUp[0];
    assert.ok(followEntry, "the prompt template expanded before enqueueing");
    assert.equal(followEntry.text.trim(), "Template body for via template");
    assert.equal(followEntry.guidance, false);

    gateTurn.release();
    await first.completion;
    const seen = requests.map((request) => JSON.stringify(request.messages ?? []));

    const skillRequest = seen.find((text) =>
      text.includes("via skill") && text.includes("Summarize."));
    assert.ok(skillRequest, "the model received the expanded skill message");
    assert.match(skillRequest, /<proactive_guidance>/,
      "guidance carried by the queued skill message applies when consumed");
    const templateRequest = seen.find((text) => text.includes("Template body for via template"));
    assert.ok(templateRequest, "the model received the expanded template message");
    assert.equal(templateRequest.includes("<proactive_guidance>"), false,
      "guidance switched off when the follow-up was consumed");
    const steered = events
      .filter((event): event is Extract<SessionServiceEvent, { type: "user_steered" }> =>
        event.type === "user_steered")
      .map((event) => event.payload.text);
    assert.ok(steered.some((text) => text.includes("Summarize.") && text.includes("via skill")),
      "the delivered bubble is the expanded queued text");
    assert.ok(steered.some((text) => text.includes("Template body for via template")));
    assert.deepEqual(guidanceAtSteer, [true, false]);

    // Duplicate queued texts keep their own attachments and guidance, in order.
    const imgA = join(fixture.root, "same-a.png");
    const imgB = join(fixture.root, "same-b.png");
    writeFileSync(imgA, "a");
    writeFileSync(imgB, "b");
    const second = service.runPrompt(id, "hold duplicates", undefined, undefined, false, false);
    await gateDuplicates.arrived;
    await service.queuePrompt(id, "same text", [imgA], "steer", true);
    await service.queuePrompt(id, "same text", [imgB], "steer", false);
    const duplicates = managed.queuedEntries.steer;
    assert.equal(duplicates.length, 2);
    assert.deepEqual(duplicates.map((entry: any) => entry.attachments), [[imgA], [imgB]]);
    assert.deepEqual(duplicates.map((entry: any) => entry.guidance), [true, false]);
    gateDuplicates.release();
    await second.completion;
    assert.equal(managed.queuedEntries.steer.length, 0,
      "each duplicate text consumed exactly one metadata entry");
    assert.deepEqual(guidanceAtSteer.slice(-2), [true, false]);
    detach();
  } finally {
    await service.disposeAll();
    await new Promise<void>((resolve) => {
      provider.close(() => resolve());
      provider.closeAllConnections();
    });
  }
});
