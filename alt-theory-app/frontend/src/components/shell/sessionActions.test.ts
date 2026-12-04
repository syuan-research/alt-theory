import assert from "node:assert/strict";
import test from "node:test";
import type { SessionSummary } from "@/api/types";
import { buildSessionIndex } from "@/lib/sessionList";
import { isSessionRunning, stopCapabilities } from "./sessionActions";

function makeSession(
  id: string,
  overrides: Partial<SessionSummary> = {},
): SessionSummary {
  return {
    sessionId: id,
    visibility: "exportable",
    createdAt: "2026-12-04T00:00:00.000Z",
    updatedAt: "2026-12-04T00:00:00.000Z",
    deletedAt: null,
    status: "available",
    rolePresetSlug: null,
    kbDomain: "none",
    provider: null,
    model: null,
    messageCount: 1,
    turnCount: 1,
    hasManifest: true,
    hasSessionFile: true,
    recordModel: "v0.4",
    warnings: [],
    forkedFrom: null,
    studyTag: null,
    workspacePrimaryDir: null,
    ...overrides,
  };
}

test("stopCapabilities gates current, family, and all scopes on real run status", () => {
  const root = makeSession("root-1", { runStatus: "idle" });
  const runningChild = makeSession("sa-1", {
    runStatus: "running",
    forkedFrom: { sessionId: "root-1", purpose: "subagent" },
    lineagePath: ["root-1", "sa-1"],
  });
  const idleOther = makeSession("other-1", { runStatus: "idle" });
  const sessions = [root, runningChild, idleOther];
  const index = buildSessionIndex(sessions);

  assert.equal(isSessionRunning(runningChild), true);
  assert.equal(isSessionRunning(root), false);

  assert.deepEqual(stopCapabilities(root, index, sessions), {
    canStopCurrent: false,
    canStopFamily: true,
    canStopAll: true,
  });
  assert.deepEqual(stopCapabilities(runningChild, index, sessions), {
    canStopCurrent: true,
    canStopFamily: true,
    canStopAll: true,
  });
  assert.deepEqual(stopCapabilities(idleOther, index, sessions), {
    canStopCurrent: false,
    canStopFamily: false,
    canStopAll: true,
  });

  const allIdle = sessions.map((s) => ({ ...s, runStatus: "idle" as const }));
  assert.deepEqual(stopCapabilities(allIdle[0], buildSessionIndex(allIdle), allIdle), {
    canStopCurrent: false,
    canStopFamily: false,
    canStopAll: false,
  });

  // A running root without any running subagent allows stopping current/all, not family subagents.
  const soloRunning = makeSession("solo-1", { runStatus: "awaiting-approval" });
  const soloIndex = buildSessionIndex([soloRunning]);
  assert.equal(isSessionRunning(soloRunning), true);
  assert.deepEqual(stopCapabilities(soloRunning, soloIndex, [soloRunning]), {
    canStopCurrent: true,
    canStopFamily: false,
    canStopAll: true,
  });
});
