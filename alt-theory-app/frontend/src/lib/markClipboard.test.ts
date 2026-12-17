import assert from "node:assert/strict";
import { test } from "node:test";
import type { MarkedItem } from "@/api/sessions";
import {
  markAgentPointer,
  markDateLabel,
  markHumanReference,
  markQuoteText,
  markSourceId,
} from "./markClipboard.ts";

const base: MarkedItem = {
  sessionId: "sess-1",
  row: "r12",
  order: 3,
  timestamp: "2026-12-17T08:30:00",
  role: "assistant",
  kind: "hl-1",
  text: "first line\n\n\nsecond line",
  note: "my thought",
  tags: ["method", "coding"],
  flagged: true,
};

test("agent pointer is the drag format: reference, important, tags, quote, note", () => {
  assert.equal(
    markAgentPointer(base),
    "conversation:sess-1#r12 [Important] #method #coding\n> first line\n> second line\nmy thought",
  );
  assert.equal(markAgentPointer({ ...base, row: "r20", kind: "bookmark", text: "saved", flagged: false, tags: [], note: "" }), "conversation:sess-1#r20");
});

test("copy original is the cleaned quote alone", () => {
  assert.equal(markQuoteText(base), "first line\nsecond line");
});

test("human reference quotes each line and ends with conversation name and date", () => {
  assert.equal(
    markHumanReference(base, { title: "Coding notes", date: "2026-12-17" }),
    "> first line\n> second line\n\n— Coding notes · 2026-12-17",
  );
  assert.equal(markHumanReference(base, { title: "Coding notes" }), "> first line\n> second line\n\n— Coding notes");
  assert.equal(
    markHumanReference({ ...base, text: "" }, { title: "Coding notes", date: "2026-12-17" }),
    "— Coding notes · 2026-12-17",
  );
});

test("source ID is the canonical conversation address with row", () => {
  assert.equal(markSourceId(base), "conversation:sess-1#r12");
});

test("date label is local YYYY-MM-DD and empty when missing", () => {
  assert.equal(markDateLabel("2026-12-17T08:30:00"), "2026-12-17");
  assert.equal(markDateLabel(null), "");
  assert.equal(markDateLabel("not a date at all"), "not a date");
});
