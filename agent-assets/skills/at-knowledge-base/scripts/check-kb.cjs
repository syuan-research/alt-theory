#!/usr/bin/env node
'use strict';
/**
 * check-kb.cjs — deterministic index check for an Alt Theory knowledge base.
 *
 * Works whether the folder is registered in app-settings.json or not, and
 * regardless of how files were written or moved in.
 *
 * Recognizes summaries by:
 *   - `at-kb-entry: summary` in YAML frontmatter, OR
 *   - all `.md` files inside `summaries_dir` if declared in `at-kb.md`.
 * Ordinary Markdown (converted originals, notes, drafts) is ignored.
 *
 * Usage:
 *   node scripts/check-kb.cjs <kb-folder> [--json]
 */

const fs = require('fs');
const path = require('path');

const KB_CARD = 'at-kb.md';
const KB_INDEX = 'at-kb-index.tsv';

function normalizeRel(p) {
  return String(p || '').trim().split('\\').join('/').replace(/^\.\//, '').replace(/\/+$/, '');
}

function readFrontmatterField(filePath, keys) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '');
  } catch {
    return undefined;
  }
  if (!raw.startsWith('---')) return undefined;
  const end = raw.indexOf('\n---', 3);
  if (end < 0) return undefined;
  const block = raw.slice(3, end);
  for (const line of block.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim();
    if (!keys.includes(key)) continue;
    const val = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '').trim();
    if (val) return val;
  }
  return undefined;
}

function collectSummaries(dir, summariesDir, root = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (fs.existsSync(path.join(full, KB_CARD))) continue;
      out.push(...collectSummaries(full, summariesDir, root));
      continue;
    }
    if (!entry.isFile() || path.extname(entry.name).toLowerCase() !== '.md') continue;
    if (dir === root && entry.name === KB_CARD) continue;
    const rel = normalizeRel(path.relative(root, full));
    if (summariesDir) {
      if (rel.startsWith(`${summariesDir}/`)) out.push(rel);
    } else {
      const marker = readFrontmatterField(full, ['at-kb-entry']);
      if (marker && marker.toLowerCase() === 'summary') out.push(rel);
    }
  }
  return out;
}

function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const target = args.find((a) => !a.startsWith('-'));
  if (!target) {
    console.error('Usage: node check-kb.cjs <kb-folder> [--json]');
    process.exit(2);
  }
  const root = path.resolve(target);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    console.error(`Knowledge base folder not found: ${root}`);
    process.exit(2);
  }
  const indexPath = path.join(root, KB_INDEX);
  if (!fs.existsSync(indexPath)) {
    const res = { ok: false, status: 'no-index', dir: root, unlisted: [], missing: [] };
    console.log(asJson ? JSON.stringify(res, null, 2) : `No ${KB_INDEX} found in ${root}`);
    process.exit(1);
  }
  const summariesDirRaw = readFrontmatterField(path.join(root, KB_CARD), ['summaries_dir', 'summariesDir']);
  const summariesDir = summariesDirRaw ? normalizeRel(summariesDirRaw) : undefined;
  const listed = new Set(
    fs
      .readFileSync(indexPath, 'utf-8')
      .split(/\r?\n/)
      .slice(1)
      .map((line) => normalizeRel(line.split('\t')[0]))
      .filter(Boolean),
  );
  const missing = [...listed].filter((rel) => !fs.existsSync(path.join(root, rel))).sort();
  const summaries = collectSummaries(root, summariesDir);
  const unlisted = summaries.filter((rel) => !listed.has(rel)).sort();
  const ok = missing.length === 0 && unlisted.length === 0;
  if (asJson) {
    console.log(JSON.stringify({ ok, status: ok ? 'ok' : 'mismatch', dir: root, summariesDir: summariesDir || null, listedCount: listed.size, unlisted, missing }, null, 2));
  } else if (ok) {
    console.log(`OK: ${listed.size} indexed entries in ${root} (0 unlisted, 0 missing).`);
  } else {
    console.log(`Index mismatch in ${root} (${unlisted.length} unlisted, ${missing.length} missing):`);
    for (const f of unlisted) console.log(`  unlisted: ${f}`);
    for (const f of missing) console.log(`  missing:  ${f}`);
  }
  process.exit(ok ? 0 : 1);
}

main();
