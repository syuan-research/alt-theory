import assert from "node:assert/strict";
import test from "node:test";
import type { NodeBookmark, TextMark } from "@/api/sessions";
import { evictSessions } from "./sessionEviction.ts";
import {
  annotationsOf,
  loadAnnotations,
  mutateMarks,
  setBookmark,
  subscribeSessionAnnotations,
} from "./annotations.ts";

test("unified annotations store coalesces reads, serializes bookmark and mark patches, rolls back on failure, and evicts on delete", async () => {
  const original = globalThis.fetch;
  let reads = 0;
  let activeWrites = 0;
  let maxWrites = 0;
  let bookmarks: NodeBookmark[] = [];
  let marks: TextMark[] = [];
  let failNext = false;

  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method === "GET" && url.endsWith("/annotations")) {
      reads += 1;
      return Response.json({ bookmarks, marks });
    }
    activeWrites += 1;
    maxWrites = Math.max(maxWrites, activeWrites);
    await new Promise((resolve) => setTimeout(resolve, 5));
    activeWrites -= 1;
    if (failNext) {
      failNext = false;
      return new Response("{}", { status: 500 });
    }
    if (method === "PUT" && url.endsWith("/bookmarks")) {
      const { row, note, tags, flagged } = JSON.parse(init?.body as string);
      bookmarks = bookmarks.filter((item) => item.row !== row);
      if (note !== null) {
        bookmarks.push({
          row,
          note,
          createdAt: "now",
          updatedAt: "now",
          ...(tags ? { tags } : {}),
          ...(flagged ? { flagged } : {}),
        });
      }
      return Response.json({ bookmarks });
    }
    if (method === "PATCH" && url.endsWith("/marks")) {
      const { upsert = [], removeIds = [] } = JSON.parse(init?.body as string) as {
        upsert?: TextMark[];
        removeIds?: string[];
      };
      const gone = new Set(removeIds);
      const byId = new Map(marks.filter((m) => !gone.has(m.id)).map((m) => [m.id, m]));
      for (const m of upsert) {
        if (!gone.has(m.id)) byId.set(m.id, m);
      }
      marks = [...byId.values()];
      return Response.json({ marks });
    }
    return new Response("Not found", { status: 404 });
  };

  try {
    const session = "annotations-store-test";
    let sessionEvents = 0;
    const unsub = subscribeSessionAnnotations(session, () => { sessionEvents += 1; });

    await Promise.all([loadAnnotations(session), loadAnnotations(session), loadAnnotations(session)]);
    assert.equal(reads, 1);

    await Promise.all([
      setBookmark(session, "user:0", "input", { tags: ["eval"], flagged: true }),
      setBookmark(session, "assistant:0", "failure case"),
    ]);
    assert.equal(maxWrites, 1);
    assert.equal(annotationsOf(session).bookmarks.length, 2);
    assert.deepEqual(annotationsOf(session).bookmarks.find((b) => b.row === "user:0")?.tags, ["eval"]);

    const m1: TextMark = { id: "mk_1", row: "assistant:0", kind: "hl-2", quote: "abc", prefix: "", suffix: "" };
    const m2: TextMark = { id: "mk_2", row: "assistant:0", kind: "under", quote: "def", prefix: "", suffix: "" };
    await mutateMarks(session, { upsert: [m1, m2] });
    assert.deepEqual(annotationsOf(session).marks.map((m) => m.id), ["mk_1", "mk_2"]);

    // Rollback on server failure restores previous marks.
    failNext = true;
    await assert.rejects(mutateMarks(session, { removeIds: ["mk_1"] }));
    assert.deepEqual(annotationsOf(session).marks.map((m) => m.id), ["mk_1", "mk_2"]);

    // Item-level remove succeeds cleanly.
    await mutateMarks(session, { removeIds: ["mk_1"] });
    assert.deepEqual(annotationsOf(session).marks.map((m) => m.id), ["mk_2"]);

    // Session eviction clears cached annotations and notifies subscribers.
    const beforeEvict = sessionEvents;
    evictSessions([session]);
    assert.equal(annotationsOf(session).bookmarks.length, 0);
    assert.equal(annotationsOf(session).marks.length, 0);
    assert.ok(sessionEvents > beforeEvict);

    unsub();
  } finally {
    globalThis.fetch = original;
  }
});
