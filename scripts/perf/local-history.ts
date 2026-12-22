// Run from the checkout: node --import tsx scripts/perf/local-history.ts [conversations]
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { LocalHistory } from "../../alt-theory-app/web-server/local-history.js";

const count = Number(process.argv[2] ?? 800);
const pairs = 34;
const root = mkdtempSync(join(tmpdir(), "at-history-bench-"));
const sources = join(root, "codex", "sessions");
const dataDir = join(root, "data");
const oldDb = process.env.CODEX_STATE_DB_PATH;
process.env.CODEX_STATE_DB_PATH = join(root, "empty.sqlite");
const history = new LocalHistory({ dataDir, locations: { codexSessionsDir: sources } });
const paths: string[] = [];
const sample: string[] = [];
const clock = monitorEventLoopDelay({ resolution: 10 });
const timings: Record<string, number> = {};
const ms = () => performance.now();
const round = (value: number) => Math.round(value * 10) / 10;
const record = (type: string, payload: object) => ({ timestamp: "2026-12-19T12:00:00Z", type, payload });
const message = (role: string, text: string) => record("response_item", { type: "message", role,
  content: [{ type: role === "user" ? "input_text" : "output_text", text }] });
const records = (rows: object[]) => rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
const workload = [
  "比對書籤附近的原文並記下例外情況", "對照不同批次匯入的對話與備忘錄",
  "Check the reproducibility evidence across runs and the conversation context.",
  "Copy the next reply and locate the quoted code near statements in report.md.",
  "Review project notes and compare conditions before handing off to another agent.",
  "確認原始討論和最後決定的差異，保留段落引用及前後文。",
];

try {
  mkdirSync(sources, { recursive: true });
  let bytes = 0;
  for (let session = 0; session < count; session++) {
    const id = randomUUID();
    const timestamp = new Date(Date.UTC(2026, 10, 1) + session * 3_600_000).toISOString();
    const path = join(sources, `rollout-${timestamp.replaceAll(":", "-")}-${id}.jsonl`);
    paths.push(path);
    const rows = [record("session_meta", { id, cwd: root, timestamp })];
    for (let pair = 0; pair < pairs; pair++) {
      const prose = [0, 1, 2, 3].map((offset) => workload[(session * 3 + pair + offset) % workload.length]).join(" ");
      const text = `Session ${session} · Turn ${pair}. ${prose} Branch ref=ab-12; draft-${pair}.md; Model gpt-5.4.`;
      const user = session === count - 1 && pair === 1 ? "CalibrationToken 私語 row-id=fixture" : text;
      rows.push(record("event_msg", { type: "task_started" }), message("user", user),
        message("assistant", text), record("event_msg", { type: "task_complete" }));
      if (session < 180) sample.push(user, text);
    }
    const body = records(rows);
    bytes += Buffer.byteLength(body);
    writeFileSync(path, body);
  }
  const search = (query: string, wait = false) => history.search({ query, sources: ["codex"], role: "user" }, { wait });
  clock.enable();
  const started = ms();
  let result = await search("CalibrationToken");
  while (!result.matches.length && result.coverage.pending) {
    await delay(40);
    result = await search("CalibrationToken");
  }
  assert.equal(result.matches.length, 1);
  timings.firstHitMs = round(ms() - started);
  const full = await search("CalibrationToken", true);
  timings.coldCompleteMs = round(ms() - started);
  for (const [name, query] of Object.entries({ warm: "CalibrationToken", shortChinese: "原文", miss: "zz-missing-query-998" })) {
    const from = ms();
    const values = await Promise.all(Array.from({ length: 4 }, () => search(query)));
    timings[name + "FourConcurrentMs"] = round(ms() - from);
    assert.equal(values.every((value) => value.matches.length === values[0].matches.length), true);
  }
  appendFileSync(paths.at(-1)!, records([message("user", "FreshAppendToken")]));
  const updated = ms();
  let latest;
  do { latest = await search("FreshAppendToken"); if (!latest.matches.length) await delay(100); }
  while (!latest.matches.length && ms() - updated < 8000);
  assert.equal(latest.matches.length, 1);
  timings.appendVisibleMs = round(ms() - updated);
  clock.disable();
  await history.close();
  const indexBytes = statSync(join(dataDir, "cache", "local-history-v1.sqlite")).size;

  // Compare a trigram index with a second, auxiliary Han-bigram posting index.
  // Both approaches verify against the original text; the reference is a literal scan.
  const compare = new DatabaseSync(join(root, "compare.sqlite"));
  const comparison: Record<string, unknown> = {};
  try {
    compare.exec("CREATE TABLE body (id INTEGER PRIMARY KEY, text TEXT); CREATE VIRTUAL TABLE bigrams USING fts5(grams)");
    const insert = compare.prepare("INSERT INTO body(text) VALUES(?)");
    const grams = compare.prepare("INSERT INTO bigrams(rowid,grams) VALUES(?,?)");
    compare.exec("BEGIN");
    for (const text of sample) insert.run(text);
    compare.exec("COMMIT");
    const bare = statSync(join(root, "compare.sqlite")).size;
    compare.exec("BEGIN");
    for (const [index, text] of sample.entries()) {
      const words = (text.match(/\p{Script=Han}+/gu) ?? []).flatMap((word) => {
        const chars = Array.from(word);
        return chars.slice(1).map((char, index) => chars[index] + char);
      });
      grams.run(index + 1, [...new Set(words)].join(" "));
    }
    compare.exec("COMMIT");
    const scan = compare.prepare("SELECT count(*) AS count FROM body WHERE instr(text, ?) > 0");
    const lookup = compare.prepare("SELECT count(*) AS count FROM bigrams JOIN body ON body.id=bigrams.rowid WHERE bigrams MATCH ? AND instr(body.text, ?) > 0");
    const on = ms();
    const scanHits = scan.get("原文")!.count;
    const scanned = ms();
    const gramHits = lookup.get('"原文"', "原文")!.count;
    assert.equal(gramHits, scanHits);
    Object.assign(comparison, { rows: sample.length, hits: scanHits, scanMs: round(scanned - on),
      hanBigramMs: round(ms() - scanned), addedBigramBytes: statSync(join(root, "compare.sqlite")).size - bare });
  } finally { compare.close(); }
  console.log(JSON.stringify({
    conversations: count, rows: count * pairs * 2, sourceBytes: bytes, indexBytes,
    complete: full.coverage, timings, mainLoopP99Ms: round(clock.percentile(99) / 1e6),
    mainLoopMaxMs: round(clock.max / 1e6), peakRssBytes: process.resourceUsage().maxRSS * 1024, comparison,
  }, null, 2));
} finally {
  await history.close();
  if (oldDb === undefined) delete process.env.CODEX_STATE_DB_PATH; else process.env.CODEX_STATE_DB_PATH = oldDb;
  rmSync(root, { recursive: true, force: true });
}
