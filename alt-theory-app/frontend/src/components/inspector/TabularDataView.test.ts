import assert from "node:assert/strict";
import test from "node:test";
import { parseTabular } from "./TabularDataView.tsx";

test("CSV and TSV include columns that first appear after the width sample", () => {
  for (const [path, delimiter] of [["rows.csv", ","], ["rows.tsv", "\t"]]) {
    const text = ["a", ...Array(60).fill("value"), ["last", "extra"].join(delimiter)].join("\n");
    const result = parseTabular(text, path);
    assert.deepEqual(result.headers, ["a", ""]);
    assert.deepEqual(result.rows.at(-1), ["last", "extra"]);
    assert.equal(result.colWidths[1], 72);
  }
});
