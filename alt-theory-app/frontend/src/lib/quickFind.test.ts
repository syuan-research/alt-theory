import assert from "node:assert/strict";
import test from "node:test";
import { compareTreeEntries, fileQueryScore, parseFileQuery, quickFindScore, quickFindTerms, relativePathQueryScore } from "../../../shared/quick-find.ts";

test("Quick Find matches unordered words, Chinese, and either path separator", () => {
  const fields = [{ text: "项目/采访/田野笔记.md", weight: 10 }];
  assert.ok(quickFindScore(quickFindTerms("笔记 项目"), fields));
  assert.ok(quickFindScore(quickFindTerms("项目\\采访"), fields));
  assert.ok(quickFindScore(quickFindTerms("D:\\archive\\项目\\采访\\田野笔记.md"), fields));
  assert.equal(quickFindScore(quickFindTerms("笔记 财务"), fields), 0);
});

test("a pasted absolute path finds its file even when quoted or spaced", () => {
  const fields = [{ text: "ch2.md", weight: 10 }, { text: "thesis/ch2.md", weight: 3 }];
  for (const query of [
    '"D:\\research\\thesis\\ch2.md"', // Explorer "Copy as path"
    "C:\\Users\\Ann\\OneDrive - Uni\\thesis\\ch2.md",
    "/Users/ann/My Notes/ch2.md",
    "\\\\server\\share\\ch2.md",
  ]) {
    assert.deepEqual(quickFindTerms(query), ["ch2.md"], query);
    assert.ok(quickFindScore(quickFindTerms(query), fields), query);
  }
  assert.deepEqual(quickFindTerms('"interview notes"'), ["interview", "notes"]);
});

test("a filename outranks the same term only in a directory", () => {
  const terms = quickFindTerms("notes");
  const file = quickFindScore(terms, [
    { text: "notes", weight: 10 }, { text: "archive/notes", weight: 3 },
  ]);
  const directory = quickFindScore(terms, [
    { text: "draft.md", weight: 10 }, { text: "notes/draft.md", weight: 3 },
  ]);
  assert.ok(file > directory);
});

test("file search keeps ordinary words in one name and path queries at the target", () => {
  const path = "D:/research/20260825-ppt-skill-test/test-a-deepseek/output/deck.pptx";
  assert.equal(fileQueryScore(parseFileQuery("deepseek 2026"), "deck.pptx", path), 0);
  assert.ok(fileQueryScore(parseFileQuery("deepseek 2026"), "deepseek-2026.pptx", path));
  assert.ok(fileQueryScore(parseFileQuery("deepseek/output/deck"), "deck.pptx", path));
  assert.equal(fileQueryScore(parseFileQuery("2026/deepseek"), "deck.pptx", path), 0);
  assert.ok(fileQueryScore(parseFileQuery("2026/deepseek"), "test-a-deepseek", "D:/research/20260825-ppt-skill-test/test-a-deepseek"));
  assert.ok(fileQueryScore(parseFileQuery('"D:\\research\\20260825-ppt-skill-test\\test-a-deepseek\\output\\deck.pptx"'), "deck.pptx", path));
});

test("relativePathQueryScore matches cross-path words and non-adjacent slash segments without leaking ancestor dirs", () => {
  const rel = "track-a-data-analysis/output/20261216-s003/summary-draft.md";
  const abs = "D:/OneDrive/cave26/" + rel;
  assert.ok(relativePathQueryScore(parseFileQuery("s003 draft"), "summary-draft.md", rel, abs) > 0);
  assert.ok(relativePathQueryScore(parseFileQuery("track-a/draft"), "summary-draft.md", rel, abs) > 0);
  // Machine ancestor directory "OneDrive" must not match ordinary terms
  assert.equal(relativePathQueryScore(parseFileQuery("onedrive draft"), "summary-draft.md", rel, abs), 0);
  // Single word matches filename only (avoiding flooding with every child under a matching folder)
  assert.equal(relativePathQueryScore(parseFileQuery("track-a"), "summary-draft.md", rel, abs), 0);
  // Filename match outranks path-only match in multi-word queries
  const byName = relativePathQueryScore(parseFileQuery("summary draft"), "summary-draft.md", rel, abs);
  const byDir = relativePathQueryScore(parseFileQuery("track-a output"), "summary-draft.md", rel, abs);
  assert.ok(byName > byDir);
});

test("compareTreeEntries puts folders first and sinks dot-prefixed entries after ordinary names", () => {
  const items = [
    { name: ".claude", isDirectory: true },
    { name: "track-b", isDirectory: true },
    { name: "data", isDirectory: true },
    { name: ".env", isDirectory: false },
    { name: "README.md", isDirectory: false },
    { name: "AGENTS.md", isDirectory: false },
  ];
  items.sort(compareTreeEntries);
  assert.deepEqual(
    items.map((x) => x.name),
    ["data", "track-b", ".claude", "AGENTS.md", "README.md", ".env"],
  );
});
