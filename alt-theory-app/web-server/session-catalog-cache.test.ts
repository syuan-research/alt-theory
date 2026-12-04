import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createSessionDirs, writeJsonAtomic } from "../core/data-dir.js";
import { writeSessionHeader } from "./session-records.js";
import {
  getSessionCatalogStats,
  listSessionSummaries,
  retainSessionCatalog,
  withChangesProjectionCounts,
} from "./session-store.js";

function seedSession(dataDir: string, sessionId: string, alias: string): string {
  const dirs = createSessionDirs(dataDir, sessionId);
  const sessionFile = join(dirs.piSessionDir, `${sessionId}.jsonl`);
  const now = "2026-12-04T08:00:00.000Z";
  writeFileSync(
    sessionFile,
    `${JSON.stringify({ type: "session", id: sessionId, timestamp: now })}\n` +
      `${JSON.stringify({ type: "message", id: "m1", timestamp: now, message: { role: "user", content: [{ type: "text", text: "hello" }], timestamp: Date.parse(now) } })}\n`,
    "utf-8",
  );
  writeJsonAtomic(join(dirs.recordsDir, "assembly-manifest.json"), {
    schemaVersion: 1,
    sessionId,
    createdAt: now,
    provider: "test",
    model: "test-model",
    piSessionFile: sessionFile,
  });
  writeSessionHeader(dirs.recordsDir, {
    schemaVersion: 1,
    recordType: "session",
    sessionId,
    createdAt: now,
    recordModel: "v0.4",
    visibility: "no-export",
    lastActivityAt: now,
  });
  writeJsonAtomic(join(dirs.recordsDir, "ui-alias.json"), { alias });
  return dirs.recordsDir;
}

test("persistent catalog cache skips unchanged session reads across restarts and invalidates edited sessions", () => {
  const dataDir = mkdtempSync(join(tmpdir(), "alt-theory-catalog-cache-"));
  try {
    const recA = seedSession(dataDir, "sess-a", "Alpha");
    seedSession(dataDir, "sess-b", "Beta");

    // 1. Cold boot populates and flushes session-catalog-cache.json on close.
    const release1 = retainSessionCatalog(dataDir);
    const cold = withChangesProjectionCounts(() => listSessionSummaries(dataDir));
    assert.equal(cold.partsReads, 2);
    assert.equal(cold.result.sessions.length, 2);
    assert.deepEqual(getSessionCatalogStats(dataDir), { sessions: 2, cacheHit: 0 });
    release1();
    assert.ok(existsSync(join(dataDir, "session-catalog-cache.json")));

    // 2. Restart hits disk cache for every unchanged session (zero partsReads).
    const release2 = retainSessionCatalog(dataDir);
    const warm = withChangesProjectionCounts(() => listSessionSummaries(dataDir));
    assert.equal(warm.partsReads, 0);
    assert.equal(warm.result.sessions.length, 2);
    assert.deepEqual(getSessionCatalogStats(dataDir), { sessions: 2, cacheHit: 2 });
    release2();

    // 3. External mutation while server is stopped invalidates ONLY sess-a.
    writeJsonAtomic(join(recA, "ui-alias.json"), { alias: "Alpha Renamed" });
    const release3 = retainSessionCatalog(dataDir);
    const partial = withChangesProjectionCounts(() => listSessionSummaries(dataDir));
    assert.equal(partial.partsReads, 1);
    assert.deepEqual(getSessionCatalogStats(dataDir), { sessions: 2, cacheHit: 1 });
    assert.equal(
      partial.result.sessions.find((s) => s.sessionId === "sess-a")?.alias,
      "Alpha Renamed",
    );
    release3();

    // 4. Corrupt cache file degrades cleanly to a full rebuild.
    writeFileSync(join(dataDir, "session-catalog-cache.json"), "{broken json", "utf-8");
    const release4 = retainSessionCatalog(dataDir);
    const rebuilt = withChangesProjectionCounts(() => listSessionSummaries(dataDir));
    assert.equal(rebuilt.partsReads, 2);
    assert.deepEqual(getSessionCatalogStats(dataDir), { sessions: 2, cacheHit: 0 });
    release4();
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
