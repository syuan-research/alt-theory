import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createSecurityExtension } from "./security-extension.js";

function withWorkspace<T>(fn: (workspace: string, outside: string) => T | Promise<T>): Promise<T> {
  const base = mkdtempSync(join(tmpdir(), "alt-theory-scoped-auto-"));
  const workspace = join(base, "work");
  const outside = join(base, "other");
  return Promise.resolve()
    .then(() => fn(workspace, outside))
    .finally(() => {
      try {
        rmSync(base, { recursive: true, force: true });
      } catch {
        // ignore
      }
    });
}

function makeHarness(
  workspace: string,
  opts: {
    allowInstalls?: boolean;
    reviewOutcome?: "allow" | "deny" | "unavailable";
  } = {},
) {
  const boundaryEvents: Array<{ toolName: string; action: string; rule: string; detail: string }> = [];
  let popupCalls = 0;
  const factory = createSecurityExtension({
    sessionCwd: workspace,
    getWritableRoots: () => [{ path: workspace, reason: "cwd" }],
    getReadableRoots: () => [{ path: workspace, reason: "cwd" }],
    isScopedAuto: () => true,
    allowInstalls: () => opts.allowInstalls === true,
    onBoundaryEvent: (ev) => boundaryEvents.push(ev),
    reviewAction: opts.reviewOutcome
      ? async () => {
          if (opts.reviewOutcome === "allow") return { outcome: "allow", text: "ok" };
          if (opts.reviewOutcome === "deny") return { outcome: "deny", text: "Blocked by reviewer." };
          return { outcome: "unavailable", reason: "offline" };
        }
      : undefined,
  });

  let handler: ((event: unknown, ctx: unknown) => Promise<{ block?: boolean; reason?: string } | undefined>) | null = null;
  factory({
    on: (name: string, fn: unknown) => {
      if (name === "tool_call") handler = fn as typeof handler;
    },
  } as never);

  const ctx = {
    hasUI: true,
    signal: new AbortController().signal,
    ui: {
      notify: () => {},
      select: async () => {
        popupCalls += 1;
        return "Allow once";
      },
    },
    sessionManager: { getBranch: () => [] },
  };

  return {
    boundaryEvents,
    getPopupCalls: () => popupCalls,
    call: (toolName: string, input: Record<string, unknown>) =>
      handler!({ toolName, toolCallId: "tc-1", input }, ctx),
  };
}

describe("SecurityExtension scoped-auto (Path B + Direction 2)", () => {
  it("allows non-sensitive reads outside workspace and blocks credential locations", async () => {
    await withWorkspace(async (workspace, outside) => {
      const h = makeHarness(workspace);
      const okRead = await h.call("read", { path: join(outside, "notes.md") });
      assert.equal(okRead, undefined);

      const credRead = await h.call("read", { path: join(homedir(), ".ssh", "id_rsa") });
      assert.equal(credRead?.block, true);
      assert.doesNotMatch(credRead?.reason ?? "", /experiment|eval|lab|test/i);
      assert.equal(h.getPopupCalls(), 0);
    });
  });

  it("allows ordinary writes and local .sqlite files inside workspace, hard-denies writes outside with neutral copy", async () => {
    await withWorkspace(async (workspace, outside) => {
      const h = makeHarness(workspace);
      assert.equal(await h.call("write", { path: join(workspace, "report.html"), content: "<html/>" }), undefined);
      assert.equal(await h.call("write", { path: join(workspace, "scratch.sqlite"), content: "" }), undefined);

      const outsideWrite = await h.call("write", { path: join(outside, "escape.txt"), content: "x" });
      assert.equal(outsideWrite?.block, true);
      assert.match(outsideWrite?.reason ?? "", /outside this conversation's writable folders/i);
      assert.doesNotMatch(outsideWrite?.reason ?? "", /experiment|eval|lab|test/i);
      assert.equal(h.getPopupCalls(), 0);
      assert.equal(h.boundaryEvents.length, 1);
      assert.equal(h.boundaryEvents[0].rule, "path_boundary");
    });
  });

  it("hard-denies package installs by default and allows when allowInstalls is true", async () => {
    await withWorkspace(async (workspace) => {
      const denied = makeHarness(workspace, { allowInstalls: false });
      const res1 = await denied.call("bash", { command: "pip install pandas" });
      assert.equal(res1?.block, true);
      assert.equal(denied.getPopupCalls(), 0);

      const allowed = makeHarness(workspace, { allowInstalls: true });
      const res2 = await allowed.call("bash", { command: "pip install pandas" });
      assert.equal(res2, undefined);
    });
  });
});
