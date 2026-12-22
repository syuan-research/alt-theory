import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { canonicalPathKey } from "../core/path-verdict.js";
import { matchesTerms, queryTerms } from "./history-reading.js";
import type { ImportDiscoveredSession } from "./session-import.js";
import { historyReference, type HistoryRef, type HistoryRole, type HistorySession, type HistorySource } from "./history-ref.js";
import type { HistoryDocument } from "./local-history-sources.js";

export interface HistoryQuery {
  query: string;
  sources: HistorySource[];
  sessionIds?: string[];
  nativeIds?: string[];
  role?: HistoryRole;
  mode?: "row" | "conversation";
  projectDir?: string;
  since?: string;
  until?: string;
  limit?: number;
  offset?: number;
  bodyOnly?: boolean;
}

export interface HistoryHit extends HistoryRef {
  kind: string;
  excerpt: string;
  reference: string;
}

export interface HistoryMatch {
  session: HistorySession;
  hits: HistoryHit[];
  locations: string[];
}

export interface HistoryCoverage {
  discovered: number;
  indexed: number;
  unreadable: number;
  pending: boolean;
  unavailableSources: HistorySource[];
  disabledSources?: HistorySource[];
}

export interface HistorySearchResult {
  matches: HistoryMatch[];
  coverage: HistoryCoverage;
  more: boolean;
  nextOffset?: number;
}

export const historyKey = (source: HistorySource, id: string) => JSON.stringify([source, id]);

interface SearchDocument {
  id: number;
  key: string;
  row: string | null;
  kind: string;
  body: string;
  rank: number;
}

function excerpt(text: string, terms: string[]) {
  const flattened = text.replace(/\s+/g, " ");
  const lower = flattened.toLocaleLowerCase();
  const at = Math.max(0, terms.map((term) => lower.indexOf(term)).find((index) => index >= 0) ?? 0);
  const start = Math.max(0, at - 64);
  return (start ? "…" : "") + flattened.slice(start, at + 136) + (at + 136 < flattened.length ? "…" : "");
}

export class LocalHistoryIndex {
  private readonly db: DatabaseSync;
  private readonly recent = new Map<string, Pick<HistorySearchResult, "matches" | "more" | "nextOffset">>();
  private dataVersion?: number;
  private readonly pathKeys = new Map<string, string>();

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    try {
      this.db.exec(`
        PRAGMA busy_timeout=1500;
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=NORMAL;
        CREATE TABLE IF NOT EXISTS sessions (key TEXT PRIMARY KEY, version TEXT NOT NULL, metadata TEXT NOT NULL, locator TEXT);
        CREATE INDEX IF NOT EXISTS sessions_source_activity
          ON sessions(json_extract(key,'$[0]'),json_extract(metadata,'$.updatedAt'));
        CREATE TABLE IF NOT EXISTS docs (
          id INTEGER PRIMARY KEY, key TEXT NOT NULL, row TEXT, kind TEXT NOT NULL, body TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS docs_session ON docs(key);
        CREATE VIRTUAL TABLE IF NOT EXISTS history_fts USING fts5(body, content=docs, content_rowid=id, tokenize='trigram');
        CREATE TRIGGER IF NOT EXISTS docs_insert AFTER INSERT ON docs BEGIN
          INSERT INTO history_fts(rowid,body) VALUES(new.id,new.body);
        END;
        CREATE TRIGGER IF NOT EXISTS docs_delete AFTER DELETE ON docs BEGIN
          INSERT INTO history_fts(history_fts,rowid,body) VALUES('delete',old.id,old.body);
        END;
      `);
      this.db.function("history_path", (value) => {
        if (typeof value !== "string" || !value) return null;
        const cached = this.pathKeys.get(value);
        if (cached !== undefined) return cached;
        const key = canonicalPathKey(value);
        this.pathKeys.set(value, key);
        return key;
      });
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  close() { this.db.close(); }

  versions() {
    return new Map((this.db.prepare("SELECT key, version FROM sessions").all() as Array<{ key: string; version: string }>)
      .map((row) => [row.key, row.version]));
  }

  locator(source: HistorySource, id: string): ImportDiscoveredSession | undefined {
    const row = this.db.prepare("SELECT locator FROM sessions WHERE key=?").get(historyKey(source, id));
    return row?.locator ? JSON.parse(String(row.locator)) : undefined;
  }

  locators(source: HistorySource) {
    return (this.db.prepare("SELECT locator FROM sessions WHERE json_extract(key,'$[0]')=? AND locator IS NOT NULL")
      .all(source)).map((row) => JSON.parse(String(row.locator)) as ImportDiscoveredSession);
  }

  indexedCount(sources: readonly HistorySource[], stale: ReadonlySet<string>, focusedNativeIds?: readonly string[]) {
    if (!sources.length) return 0;
    const sql = `SELECT count(*) AS count FROM sessions WHERE
      json_extract(key,'$[0]') IN (SELECT value FROM json_each(?))
      AND key NOT IN (SELECT value FROM json_each(?))`;
    if (focusedNativeIds) {
      return Number(this.db.prepare(sql + " AND key IN (SELECT value FROM json_each(?))").get(
        JSON.stringify(sources), JSON.stringify([...stale]),
        JSON.stringify(focusedNativeIds.map((id) => historyKey("alt-theory", id))),
      )?.count);
    }
    return Number(this.db.prepare(sql).get(JSON.stringify(sources), JSON.stringify([...stale]))?.count);
  }

  private erase(key: string) {
    this.db.prepare("DELETE FROM docs WHERE key=?").run(key);
    this.db.prepare("DELETE FROM sessions WHERE key=?").run(key);
  }

  private transaction(work: () => void) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      work();
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  update(key: string, version: string, session: HistorySession, documents: HistoryDocument[], locator?: ImportDiscoveredSession) {
    const existing = new Map<string, Map<string, number[]>>();
    const identity = (row: string | null, kind: string) => JSON.stringify([row, kind]);
    for (const doc of this.db.prepare("SELECT id,row,kind,body FROM docs WHERE key=?").iterate(key) as Iterable<SearchDocument>) {
      const group = identity(doc.row, doc.kind);
      let bodies = existing.get(group);
      if (!bodies) existing.set(group, bodies = new Map());
      const ids = bodies.get(doc.body);
      if (ids) ids.push(doc.id);
      else bodies.set(doc.body, [doc.id]);
    }
    const added = documents.filter(({ row, kind, text }) => {
      if (!text.trim()) return false;
      const ids = existing.get(identity(row ?? null, kind))?.get(text);
      if (!ids?.length) return true;
      ids.pop();
      return false;
    });
    this.transaction(() => {
      const remove = this.db.prepare("DELETE FROM docs WHERE id=?");
      for (const bodies of existing.values()) for (const ids of bodies.values()) {
        for (const id of ids) remove.run(id);
      }
      this.db.prepare(`INSERT INTO sessions(key,version,metadata,locator) VALUES(?,?,?,?)
        ON CONFLICT(key) DO UPDATE SET version=excluded.version, metadata=excluded.metadata, locator=excluded.locator
        WHERE sessions.version IS NOT excluded.version OR sessions.metadata IS NOT excluded.metadata OR
          sessions.locator IS NOT excluded.locator`).run(key, version, JSON.stringify(session), locator ? JSON.stringify(locator) : null);
      const insert = this.db.prepare("INSERT INTO docs(key,row,kind,body) VALUES(?,?,?,?)");
      for (const { row, kind, text } of added) insert.run(key, row ?? null, kind, text);
    });
    this.recent.clear();
  }

  remove(keys: string[]) {
    if (!keys.length) return;
    this.transaction(() => { for (const key of keys) this.erase(key); });
    this.recent.clear();
  }

  search(query: HistoryQuery, stale: ReadonlySet<string>, cancelled: () => boolean): Pick<HistorySearchResult, "matches" | "more" | "nextOffset"> {
    const memo = stale.size ? undefined : JSON.stringify(query);
    const dataVersion = Number(this.db.prepare("PRAGMA data_version").get()?.data_version);
    if (dataVersion !== this.dataVersion) {
      this.recent.clear();
      this.dataVersion = dataVersion;
    }
    if (memo && this.recent.has(memo)) return this.recent.get(memo)!;
    const terms = [...new Set(queryTerms(query.query))];
    if (!query.sources.length) return { matches: [], more: false };
    const source = "json_extract(key,'$[0]')";
    const id = "json_extract(key,'$[1]')";
    const activity = "json_extract(metadata,'$.updatedAt')";
    const filters = [source + " IN (SELECT value FROM json_each(?))"];
    const args: SQLInputValue[] = [JSON.stringify(query.sources)];
    if (query.sessionIds) {
      filters.push(id + " IN (SELECT value FROM json_each(?))");
      args.push(JSON.stringify(query.sessionIds));
    }
    if (query.nativeIds && query.sources.includes("alt-theory")) {
      filters.push(`(${source} <> 'alt-theory' OR ${id} IN (SELECT value FROM json_each(?)))`);
      args.push(JSON.stringify(query.nativeIds));
    }
    if (stale.size) {
      filters.push("key NOT IN (SELECT value FROM json_each(?))");
      args.push(JSON.stringify([...stale]));
    }
    if (query.since) { filters.push(activity + " >= ?"); args.push(query.since); }
    if (query.until) { filters.push(activity + " < ?"); args.push(query.until); }
    if (query.projectDir) {
      const key = canonicalPathKey(query.projectDir);
      filters.push("(history_path(json_extract(metadata,'$.cwd')) = ? OR history_path(json_extract(metadata,'$.projectDir')) = ?)");
      args.push(key, key);
    }
    this.pathKeys.clear();
    const sessions = new Map<string, HistorySession>();
    for (const row of this.db.prepare("SELECT key, metadata FROM sessions WHERE " + filters.join(" AND ")).iterate(...args)) {
      if (cancelled()) return { matches: [], more: false };
      const key = String(row.key);
      const session = JSON.parse(String(row.metadata)) as HistorySession;
      sessions.set(key, session);
    }
    if (!sessions.size) return { matches: [], more: false };
    const start = Math.max(0, query.offset ?? 0);
    const end = start + Math.max(1, query.limit ?? 20);
    if (!terms.length) {
      const sorted = [...sessions.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.sessionId.localeCompare(b.sessionId));
      return {
        matches: sorted.slice(start, end).map((session) => ({ session, hits: [], locations: [] })),
        more: end < sorted.length, ...(end < sorted.length ? { nextOffset: end } : {}),
      };
    }

    const roles = query.role ? [query.role] : query.mode === "conversation" || query.bodyOnly ? ["user", "assistant"] : [];
    const groups = new Map<string, { checked: Set<string>; rows: SearchDocument[]; locations: Set<string>; rank: number }>();
    const byRank = (a: SearchDocument, b: SearchDocument) => a.rank - b.rank || b.id - a.id;
    const scope = JSON.stringify([...sessions.keys()]);
    // MATCH requires three Unicode characters. Short terms share one literal
    // pass over the indexed text; source files are never reopened for it.
    const trigrams = (term: string) => [...term].length >= 3 && !term.includes("\0");
    const scan = (checked: string[], operator: "AND" | "OR") => {
      const tokens = checked.filter(trigrams);
      const useFts = operator === "AND" ? tokens.length > 0 : tokens.length === checked.length;
      const filters: string[] = [];
      const args: SQLInputValue[] = [];
      if (useFts) {
        filters.push("history_fts MATCH ?");
        args.push(tokens.map((token) => '"' + token.replaceAll('"', '""') + '"').join(" " + operator + " "));
        filters.push("d.key IN (SELECT value FROM json_each(?))");
        args.push(scope);
      }
      if (roles.length) {
        filters.push("d.kind IN (" + roles.map(() => "?").join(",") + ")");
        args.push(...roles);
      }
      // SQLite compares Han characters literally, so it can discard short
      // nonmatching rows before sending their bodies back to JavaScript.
      const han = checked.filter((term) => /^\p{Script=Han}+$/u.test(term));
      if (!useFts && han.length && (operator === "AND" || han.length === checked.length)) {
        filters.push("(" + han.map(() => "instr(d.body, ?) > 0").join(" " + operator + " ") + ")");
        args.push(...han);
      }
      const table = useFts ? "history_fts CROSS JOIN docs d ON d.id=history_fts.rowid"
        : "json_each(?) s CROSS JOIN docs d INDEXED BY docs_session ON d.key=s.value";
      const where = filters.length ? " WHERE " + filters.join(" AND ") : "";
      const statement = this.db.prepare(`SELECT d.*, ${useFts ? "bm25(history_fts)" : "0"} AS rank FROM ${table}${where}`);
      for (const row of statement.iterate(...(useFts ? args : [scope, ...args])) as Iterable<SearchDocument>) {
        if (cancelled()) return;
        const found = checked.filter((term) => matchesTerms(row.body, [term]));
        if (!found.length || operator === "AND" && found.length !== checked.length) continue;
        const group = groups.get(row.key) ?? { checked: new Set<string>(), rows: [], locations: new Set<string>(), rank: 0 };
        for (const term of found) group.checked.add(term);
        if (row.row) group.locations.add(row.row);
        if (group.rows.length < 3 || byRank(row, group.rows.at(-1)!) < 0) {
          if (!group.rows.some((stored) => stored.id === row.id)) {
            group.rows.push(row);
            group.rows.sort(byRank);
            if (group.rows.length > 3) group.rows.pop();
          }
        }
        group.rank = Math.min(group.rank, row.rank);
        groups.set(row.key, group);
      }
    };
    if (query.mode === "conversation") {
      const long = terms.filter(trigrams);
      const short = terms.filter((term) => !trigrams(term));
      if (long.length) scan(long, "OR");
      if (short.length && !cancelled()) scan(short, "OR");
    } else scan(terms, "AND");
    if (cancelled()) return { matches: [], more: false };
    const ranked = [...groups].filter(([, group]) => group.checked.size === terms.length)
      .sort(([ka, a], [kb, b]) => a.rank - b.rank ||
        sessions.get(kb)!.updatedAt.localeCompare(sessions.get(ka)!.updatedAt) || ka.localeCompare(kb));
    const matches = ranked.slice(start, end).map(([key, group]) => {
      const session = sessions.get(key)!;
      const locations = [...group.locations];
      const hits = group.rows.map((row) => {
        const ref = { source: session.source, sessionId: session.sessionId, ...(row.row ? { row: row.row } : {}) };
        return { ...ref, kind: row.kind, excerpt: excerpt(row.body, terms), reference: historyReference(ref) };
      });
      return { session, hits, locations };
    });
    const result = { matches, more: end < ranked.length, ...(end < ranked.length ? { nextOffset: end } : {}) };
    if (memo) {
      if (this.recent.size >= 8) this.recent.delete(this.recent.keys().next().value!);
      this.recent.set(memo, result);
    }
    return result;
  }
}
