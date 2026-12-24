import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAltTheorySession } from "./alt-theory-core.js";
import { nestedCallsFromDetails } from "../shared/nested-tool-calls.js";

function makeTempDirs() {
  const root = mkdtempSync(join(tmpdir(), "at-ptc-test-"));
  const cwd = join(root, "workspace");
  const piSessionDir = join(root, "pi-sessions");
  const recordsDir = join(root, "records");
  const writeDir = join(root, "write");
  mkdirSync(cwd, { recursive: true });
  mkdirSync(piSessionDir, { recursive: true });
  mkdirSync(recordsDir, { recursive: true });
  mkdirSync(writeDir, { recursive: true });
  return { root, cwd, piSessionDir, recordsDir, writeDir };
}

test("WP 2: codemode is active by default, filters synthetic notes, and enforces approval/denial on nested calls", async () => {
  const dirs = makeTempDirs();
  try {
    // Prepare 4 synthetic literature notes
    writeFileSync(join(dirs.cwd, "note-a.md"), "# Note A\nUrban parks improve mental well-being.\nMethod: survey.\n");
    writeFileSync(join(dirs.cwd, "note-b.md"), "# Note B\nTransit pricing affects commuting.\nMethod: panel regression.\n");
    writeFileSync(join(dirs.cwd, "note-c.md"), "# Note C\nGreen space and urban parks reduce heat stress.\nMethod: GIS.\n");
    writeFileSync(join(dirs.cwd, "note-d.md"), "# Note D\nHousing supply elasticity in coastal cities.\nMethod: IV.\n");

    const kbDir = join(dirs.root, "kb");
    mkdirSync(kbDir, { recursive: true });
    const appContextPath = join(dirs.root, "ALTTHEORY.md");
    writeFileSync(appContextPath, "# Test Context\n");

    const result = await createAltTheorySession({
      sessionId: "ptc-test-1",
      sessionCwd: dirs.cwd,
      piSessionDir: dirs.piSessionDir,
      recordsDir: dirs.recordsDir,
      writeDir: dirs.writeDir,
      kbDir,
      appContextPath,
      altMode: "read-only",
      resourceDiscovery: "clean",
      modelHooks: false,
    });

    try {
      const active = result.session.getActiveToolNames();
      assert.ok(active.includes("codemode"), "codemode should be active by default");
      assert.ok(active.includes("read"), "ordinary read tool should remain active alongside codemode");
      assert.ok(!active.includes("bash") && !active.includes("powershell"), "read-only mode must not expose shell tools");

      // Execute codemode directly through Pi's nested tool execution pipeline
      // (bindExtensions gives ctx.executeTool and security-extension hooks)
      await result.session.bindExtensions({
        uiContext: {
          select: async () => "Deny",
          notify: () => {},
        } as never,
      });

      const codemodeTool = result.session.agent.state.tools.find((t) => t.name === "codemode");
      assert.ok(codemodeTool, "codemode tool should be registered on agent");

      // 1. Batch-read and filter synthetic notes in parallel
      const filterScript = `
        const files = ["note-a.md", "note-b.md", "note-c.md", "note-d.md"];
        const contents = await Promise.all(files.map(async (f) => ({
          source: f,
          text: await tools.read({ path: f }),
        })));
        const hits = contents
          .filter((item) => /urban parks/i.test(item.text))
          .map((item) => ({
            source: item.source,
            line: item.text.split(/\\r?\\n/).find((l) => /urban parks/i.test(l))?.trim(),
          }));
        return JSON.stringify(hits);
      `;

      const seenNestedStarts: Array<{ toolName: string; parentToolCallId?: string }> = [];
      const unsub = result.session.subscribe((ev) => {
        if (ev.type === "tool_execution_start" && ev.parentToolCallId) {
          seenNestedStarts.push({ toolName: ev.toolName, parentToolCallId: ev.parentToolCallId });
        }
      });

      const runCodemode = async (callId: string, code: string) => {
        // Pi's nested tool pipeline binds nested calls to the issuing assistant toolCall in agent state
        (result.session.agent.state.messages as unknown[]).push({
          role: "assistant",
          content: [{ type: "toolCall", id: callId, name: "codemode", arguments: { code } }],
          api: "openai-completions",
          provider: "test",
          model: "test",
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          stopReason: "toolUse",
          timestamp: Date.now(),
        });
        return codemodeTool.execute(callId, { code });
      };

      const filterRes = await runCodemode("cm-filter-1", filterScript);
      unsub();

      const outText = filterRes.content.map((c) => ("text" in c ? c.text : "")).join("\n");
      assert.ok(outText.includes("note-a.md"), `should include matching note-a.md, got: ${outText}`);
      assert.ok(outText.includes("note-c.md"), "should include matching note-c.md");
      assert.ok(!outText.includes("Transit pricing"), "should not leak non-matching note-b content");
      assert.ok(!outText.includes("Housing supply"), "should not leak non-matching note-d content");
      assert.equal(seenNestedStarts.length, 4, "should emit 4 nested tool_execution_start events with parentToolCallId");
      assert.ok(seenNestedStarts.every((e) => e.parentToolCallId === "cm-filter-1" && e.toolName === "read"));

      const projected = nestedCallsFromDetails(filterRes.details);
      assert.equal(projected?.length, 4, "details.calls should project 4 nested calls for history reload");
      assert.ok(projected?.every((c) => c.status === "finished" && c.toolName === "read"));

      // 2. Approval denial inside codemode must block write and propagate error to the script
      const deniedTarget = join(dirs.cwd, "should-not-exist.txt");
      const writeScript = `
        try {
          await tools.write({ path: "should-not-exist.txt", content: "blocked" });
          return "UNEXPECTED_SUCCESS";
        } catch (err) {
          return "DENIED:" + String(err?.message || err);
        }
      `;
      const writeRes = await runCodemode("cm-deny-1", writeScript);
      const writeOut = writeRes.content.map((c) => ("text" in c ? c.text : "")).join("\n");
      assert.ok(writeOut.includes("DENIED:"), `expected denial error to propagate, got: ${writeOut}`);
      assert.ok(!existsSync(deniedTarget), "denied write must not create the file");
      const projectedWrite = nestedCallsFromDetails(writeRes.details);
      assert.equal(projectedWrite?.length, 1);
      assert.equal(projectedWrite?.[0].status, "failed");
      assert.ok(projectedWrite?.[0].error, "failed nested call should retain error reason");
    } finally {
      result.session.dispose();
    }
  } finally {
    rmSync(dirs.root, { recursive: true, force: true });
  }
});
