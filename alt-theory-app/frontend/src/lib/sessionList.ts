// Family semantics (membership, crown, orphan grouping) are DESIGNED, not
// incidental — read development/architecture/branch-family-semantics.md
// before changing them.
import type { SessionSummary } from "@/api/types";
import { t } from "@/i18n";
import { shortId } from "@/lib/format";
import { compareSessionActivity, sessionActivityTime } from "../../../shared/session-recency";
import { isListMember } from "@/lib/listMember";
import { isPathQuery, quickFindScore, quickFindTerms } from "../../../shared/quick-find";

export { isListMember };

export type DisplayNames = Record<string, { alias: string; snippet: string }>;

type RelatedPurpose = "fork" | "side" | "subagent" | "advisor";

/** Marker tokens (owner 2026-08-06): br / btw / h / sa, one segment per
 *  level, e.g. "br1-btw2" = second BTW of the first branch. */
const LINEAGE_TOKEN: Record<RelatedPurpose, string> = {
  fork: "br",
  side: "btw",
  subagent: "sa",
  advisor: "adv",
};

/**
 * Ancestor ids, root (or its purged anchor) first. Server-derived
 * `lineagePath` walks through Trash; the fallback walks what the client can
 * see, for legacy payloads and tests. The returned array may be the
 * summary's own `lineagePath`: never mutate it (use `nearestAncestor`).
 */
export function lineagePathOf(
  session: SessionSummary,
  byId: Map<string, SessionSummary>,
): string[] {
  if (session.lineagePath) return session.lineagePath;
  const path: string[] = [];
  const walked = new Set([session.sessionId]);
  let cursorId = session.forkedFrom?.sessionId;
  while (cursorId) {
    path.unshift(cursorId);
    const parent = byId.get(cursorId);
    if (!parent || walked.has(parent.sessionId)) break;
    walked.add(parent.sessionId);
    cursorId = parent.forkedFrom?.sessionId;
  }
  return path;
}

/** Closest loaded ancestor (direct parent first) that passes `accept`. */
export function nearestAncestor(
  session: SessionSummary,
  byId: Map<string, SessionSummary>,
  accept: (ancestor: SessionSummary) => boolean = () => true,
): SessionSummary | undefined {
  const path = lineagePathOf(session, byId);
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const ancestor = byId.get(path[index]);
    if (ancestor && accept(ancestor)) return ancestor;
  }
  return undefined;
}

/** Family identity: the structural root's id (a purged root's id still
 *  anchors its family). Two sessions are family iff their keys match. */
export function familyKeyOf(
  session: SessionSummary,
  byId: Map<string, SessionSummary>,
): string {
  const path = lineagePathOf(session, byId);
  return path[0] ?? session.sessionId;
}

/**
 * Display marker, e.g. "br1" or "br1-btw2". Null for roots.
 * Canonical source is the server's lineageMarker (multi-level, numbering
 * stable across Trash); the fallback is single-level from visible siblings.
 */
export function relatedDisplayMarker(
  session: SessionSummary,
  allSessions?: SessionSummary[],
): string | null {
  const fork = session.forkedFrom;
  if (!fork) return null;
  if (session.lineageMarker) return session.lineageMarker;
  const token = LINEAGE_TOKEN[fork.purpose as RelatedPurpose];
  if (!token) return null;
  if (!allSessions?.length) return token;
  const siblings = allSessions
    .filter(
      (s) =>
        s.forkedFrom?.sessionId === fork.sessionId &&
        s.forkedFrom.purpose === fork.purpose &&
        !s.deletedAt,
    )
    .sort(
      (a, b) =>
        new Date(a.createdAt || 0).getTime() -
        new Date(b.createdAt || 0).getTime(),
    );
  const idx = siblings.findIndex((s) => s.sessionId === session.sessionId);
  return idx >= 0 ? `${token}${idx + 1}` : token;
}

/** True when base is only a bare machine token, old or new form:
 *  "br1", "br1-btw2", "Branch 1", "branch-2", "subagent1", "BTW 2". */
function isBareMarkerToken(base: string, marker: string): boolean {
  const b = base.trim();
  if (b.localeCompare(marker.trim(), undefined, { sensitivity: "accent" }) === 0) {
    return true;
  }
  if (/^((br|btw|h|sa)\d+)(-(br|btw|h|sa)\d+)*$/i.test(b)) return true;
  return /^(branch|btw|helper|subagent)[-_ ]?\d+$/i.test(b);
}

/**
 * List / switcher title.
 * Related children get an English prefix (Branch 1 · …), not a rename that
 * replaces the real title with "branch1".
 */
export function sessionTitle(
  session: SessionSummary,
  displayNames: DisplayNames,
  allSessions?: SessionSummary[],
): string {
  const cached = displayNames[session.sessionId];
  const base =
    (cached?.alias && cached.alias.trim()) ||
    (cached?.snippet && cached.snippet.trim()) ||
    shortId(session.sessionId);

  const marker = relatedDisplayMarker(session, allSessions);
  if (!marker) return base;

  if (isBareMarkerToken(base, marker)) return marker;

  // Already prefixed (user typed it, or prior display form)
  const prefix = `${marker} · `;
  if (base.toLowerCase().startsWith(prefix.toLowerCase())) return base;
  if (base.toLowerCase().startsWith(`${marker.toLowerCase()} `)) return base;

  return `${marker} · ${base}`;
}

/** Every currently loaded member of the selected conversation family. */
export function familyMembersOf(
  session: SessionSummary,
  all: SessionSummary[],
): SessionSummary[] {
  const byId = new Map(all.map((item) => [item.sessionId, item]));
  const key = familyKeyOf(session, byId);
  return all.filter((item) => familyKeyOf(item, byId) === key);
}


const byAge = (a: SessionSummary, b: SessionSummary) =>
  (a.createdAt ?? "").localeCompare(b.createdAt ?? "");

/**
 * Head of a family whose structural root is gone from the list data: the
 * member the user crowned (fork.listed anchor, ANYWHERE in the family), else
 * the oldest first-level branch, else the oldest branch anywhere, else the
 * oldest member — the uniform mechanical fallback (owner 2026-08-06), so a
 * living family always resolves a head. Shared by the list tree, the crown
 * predicate, and the head marker so they never disagree.
 */
export function familyHead(
  familyKey: string,
  all: SessionSummary[],
): SessionSummary | null {
  const byId = new Map(all.map((s) => [s.sessionId, s]));
  const members = all.filter(
    (s) =>
      isListMember(s) &&
      s.sessionId !== familyKey &&
      familyKeyOf(s, byId) === familyKey,
  );
  if (members.length === 0) return null;
  const branches = members.filter((s) => s.forkedFrom?.purpose === "fork");
  return (
    branches.filter((s) => s.forkedFrom?.listed === true).sort(byAge)[0] ??
    branches.filter((s) => s.forkedFrom?.sessionId === familyKey).sort(byAge)[0] ??
    branches.sort(byAge)[0] ??
    [...members].sort(byAge)[0]
  );
}

/** True when session is the current head of a family whose root is gone. */
export function isFamilyHead(
  session: SessionSummary,
  all: SessionSummary[],
): boolean {
  if (!session.forkedFrom) return false;
  const byId = new Map(all.map((s) => [s.sessionId, s]));
  const key = familyKeyOf(session, byId);
  if (byId.has(key)) return false; // the root is still in the list data
  return familyHead(key, all)?.sessionId === session.sessionId;
}

/**
 * True when "Make this the main conversation" would change anything: a
 * delisted origin can always take its spot back; a branch qualifies while
 * some delistable visible ancestor (the old mainline) exists to step down —
 * after a successful promotion the crown disappears instead of delisting
 * ever-further ancestors on repeat clicks (opus D2). In a family whose
 * root is GONE (deleted/purged), the crown re-heads the family instead
 * (owner 2026-08-05): any member at any depth qualifies unless it already
 * holds the head spot.
 */
export function canTakeMainline(
  session: SessionSummary,
  all: SessionSummary[],
): boolean {
  if (!session.forkedFrom) return session.delisted === true;
  // Branches qualify by nature; other children once the user LISTED them
  // (owner 2026-08-04: a btw already shown in the list can take the spot).
  if (
    session.forkedFrom.purpose !== "fork" &&
    session.forkedFrom.listed !== true
  ) {
    return false;
  }
  const byId = new Map(all.map((s) => [s.sessionId, s]));
  const path = lineagePathOf(session, byId);
  // Mirrors the server: only a root can cede the spot. A deleted middle
  // never hides a living root further up.
  for (const id of path) {
    const ancestor = byId.get(id);
    if (
      ancestor &&
      !ancestor.deletedAt &&
      !ancestor.forkedFrom &&
      ancestor.delisted !== true
    ) {
      return true;
    }
  }
  const key = path[0] ?? session.sessionId;
  if (byId.has(key)) return false; // root present (delisted): nothing to re-head
  return familyHead(key, all)?.sessionId !== session.sessionId;
}

/**
 * Precomputed O(1) lookup index over the loaded session catalog.
 * Replaces repeated per-row / per-hover `new Map(sessions)` scans across
 * LeftNav, Desks, MainView, InspectorPanel, ChangesPanel, and MessageList.
 */
export interface SessionIndex {
  readonly sessions: SessionSummary[];
  readonly byId: Map<string, SessionSummary>;
  readonly familyMembers: Map<string, SessionSummary[]>;
  readonly livingFamilyCount: Map<string, number>;
  readonly familyHeadId: Map<string, string>;
  familyKeyOf(session: SessionSummary): string;
  familyMembersOf(session: SessionSummary): SessionSummary[];
  livingFamilyCountOf(session: SessionSummary): number;
  isFamilyHead(session: SessionSummary): boolean;
  canTakeMainline(session: SessionSummary): boolean;
}

function resolveFamilyHead(familyKey: string, members: SessionSummary[]): SessionSummary | null {
  const listMembers = members.filter((s) => isListMember(s) && s.sessionId !== familyKey);
  if (listMembers.length === 0) return null;
  const branches = listMembers.filter((s) => s.forkedFrom?.purpose === "fork");
  return (
    branches.filter((s) => s.forkedFrom?.listed === true).sort(byAge)[0] ??
    branches.filter((s) => s.forkedFrom?.sessionId === familyKey).sort(byAge)[0] ??
    branches.sort(byAge)[0] ??
    [...listMembers].sort(byAge)[0]
  );
}

export function buildSessionIndex(catalog: SessionSummary[]): SessionIndex {
  const sessions = catalog.filter((session) => (session.forkedFrom?.purpose as string | undefined) !== "ab-arm");
  const byId = new Map<string, SessionSummary>();
  for (const session of sessions) byId.set(session.sessionId, session);

  const familyKeyById = new Map<string, string>();
  const familyMembers = new Map<string, SessionSummary[]>();
  const livingFamilyCount = new Map<string, number>();

  for (const session of sessions) {
    const key = familyKeyOf(session, byId);
    familyKeyById.set(session.sessionId, key);
    let bucket = familyMembers.get(key);
    if (!bucket) {
      bucket = [];
      familyMembers.set(key, bucket);
    }
    bucket.push(session);
    if (!session.deletedAt) {
      livingFamilyCount.set(key, (livingFamilyCount.get(key) ?? 0) + 1);
    }
  }

  const familyHeadId = new Map<string, string>();
  for (const [key, members] of familyMembers) {
    if (byId.has(key)) continue;
    const head = resolveFamilyHead(key, members);
    if (head) familyHeadId.set(key, head.sessionId);
  }

  const keyFor = (session: SessionSummary) =>
    familyKeyById.get(session.sessionId) ?? familyKeyOf(session, byId);

  return {
    sessions,
    byId,
    familyMembers,
    livingFamilyCount,
    familyHeadId,
    familyKeyOf: keyFor,
    familyMembersOf: (session) => familyMembers.get(keyFor(session)) ?? [],
    livingFamilyCountOf: (session) => livingFamilyCount.get(keyFor(session)) ?? (session.deletedAt ? 0 : 1),
    isFamilyHead: (session) => {
      if (!session.forkedFrom) return false;
      const key = keyFor(session);
      if (byId.has(key)) return false;
      return familyHeadId.get(key) === session.sessionId;
    },
    canTakeMainline: (session) => {
      if (!session.forkedFrom) return session.delisted === true;
      if (session.forkedFrom.purpose !== "fork" && session.forkedFrom.listed !== true) return false;
      const path = lineagePathOf(session, byId);
      for (const id of path) {
        const ancestor = byId.get(id);
        if (ancestor && !ancestor.deletedAt && !ancestor.forkedFrom && ancestor.delisted !== true) {
          return true;
        }
      }
      const key = path[0] ?? session.sessionId;
      if (byId.has(key)) return false;
      return familyHeadId.get(key) !== session.sessionId;
    },
  };
}

/** One monochrome icon per conversation kind, shared by the list and the rail. */
export function purposeIcon(session: SessionSummary): string {
  switch (session.forkedFrom?.purpose) {
    case "subagent":
      return "ph-arrow-elbow-down-right";
    case "side":
      return "ph-equals";
    case "advisor":
      return "ph-compass";
    default:
      return "ph-arrows-split";
  }
}

/** The kinds a related row can be grouped and filtered by. */
export type RelatedKind = "fork" | "subagent" | "side" | "advisor";
export const RELATED_KINDS: RelatedKind[] = ["fork", "subagent", "side", "advisor"];

export interface RelatedRow {
  session: SessionSummary;
  /** Ancestor chain rows (`origin` = delisted root) or the kind. */
  relation: "origin" | "parent" | "ancestor" | RelatedKind;
  /** Group for filtering; null for the ancestor chain — always the way up. */
  kind: RelatedKind | null;
  icon: string;
  runStatus: SessionSummary["runStatus"];
  /** Subagent role preset; null for everything else. */
  role: string | null;
  createdAt: string | null;
}

export type RelatedScope = "conversation" | "family";

/**
 * What the Related rail lists for an open conversation (owner 2026-08-07;
 * branch-family doc §6): the FULL ancestor chain first (root → direct parent,
 * living members only — a child must always see its parent), then direct
 * children (branches and attached), then the family-wide attached pass (a
 * subagent/btw/helper is reachable from every member's rail). The chain
 * covers the delisted-origin door: a delisted root is an ancestor like any
 * other. Scope `family` adds the rest of the living family — the sibling and
 * cousin branches §6 keeps out of the default view. One row shape carries
 * everything the rail renders, filters and groups on (card 9).
 */
export function relatedRowsFor(
  sessionId: string,
  sessions: SessionSummary[],
  scope: RelatedScope = "conversation",
): RelatedRow[] {
  const byId = new Map(sessions.map((s) => [s.sessionId, s]));
  const self = byId.get(sessionId);
  const seen = new Set<string>([sessionId]); // never list self (opus E1)
  const rows: RelatedRow[] = [];
  const add = (s: SessionSummary, relation: RelatedRow["relation"]) => {
    if (seen.has(s.sessionId)) return;
    seen.add(s.sessionId);
    const kind =
      relation === "origin" || relation === "parent" || relation === "ancestor"
        ? null
        : relation;
    rows.push({
      session: s,
      relation,
      kind,
      icon:
        relation === "origin"
          ? "ph-crown-simple"
          : kind === null
            ? "ph-arrow-elbow-left-up"
            : purposeIcon(s),
      runStatus: s.runStatus,
      role: s.agentType ?? null,
      createdAt: s.createdAt,
    });
  };
  const kindOf = (s: SessionSummary): RelatedKind | null => s.forkedFrom?.purpose ?? null;
  if (!self) return rows;
  const chain = lineagePathOf(self, byId)
    .map((id) => byId.get(id))
    .filter((s): s is SessionSummary => Boolean(s && !s.deletedAt));
  chain.forEach((ancestor, index) =>
    add(
      ancestor,
      ancestor.delisted && !ancestor.forkedFrom
        ? "origin"
        : index === chain.length - 1
          ? "parent"
          : "ancestor",
    ),
  );
  for (const s of sessions) {
    const kind = kindOf(s);
    if (kind && !s.deletedAt && s.forkedFrom?.sessionId === sessionId) add(s, kind);
  }
  const key = familyKeyOf(self, byId);
  for (const s of sessions) {
    const kind = kindOf(s);
    if (!kind || s.deletedAt || familyKeyOf(s, byId) !== key) continue;
    if (kind !== "fork" || scope === "family") add(s, kind);
  }
  return rows;
}

export type RelatedSort = "activity" | "created" | "name";

/**
 * Order of the kind rows (issue 2026-10-12): last activity first, creation
 * order (the saN / brN marker order), or name. The ancestor chain keeps
 * root → parent order.
 */
export function sortRelatedRows(
  rows: RelatedRow[],
  sort: RelatedSort,
  titleOf: (s: SessionSummary) => string,
): RelatedRow[] {
  const time = (value: string | null | undefined) => Date.parse(value ?? "") || 0;
  const compare =
    sort === "created" ? (a: RelatedRow, b: RelatedRow) => time(a.createdAt) - time(b.createdAt)
      : sort === "name" ? (a: RelatedRow, b: RelatedRow) => titleOf(a.session).localeCompare(titleOf(b.session))
        : (a: RelatedRow, b: RelatedRow) =>
            compareSessionActivity(a.session, b.session);
  return [...rows.filter((row) => row.kind === null), ...rows.filter((row) => row.kind !== null).sort(compare)];
}

/**
 * Kind filter × search, intersected (proto E). The ancestor chain ignores
 * the kind filter (it is the way up, not a type) but not the search.
 */
export function filterRelatedRows(
  rows: RelatedRow[],
  filter: { kinds: Set<RelatedKind>; query: string; titleOf: (s: SessionSummary) => string },
): RelatedRow[] {
  const query = filter.query.trim();
  const visible = rows.filter(
    (row) =>
      (row.kind === null || filter.kinds.has(row.kind)) &&
      matchesQuery(row.session, query, filter.titleOf(row.session)),
  );
  if (!query) return visible;
  // The chain keeps root → parent order; only the kind rows rank by relevance.
  const score = (row: RelatedRow) => sessionQueryScore(row.session, query, filter.titleOf(row.session));
  return [
    ...visible.filter((row) => row.kind === null),
    ...visible.filter((row) => row.kind !== null).sort((a, b) => score(b) - score(a)),
  ];
}

/**
 * In-place rail filter (proto E): the list members whose title or metadata
 * matches, plus their ancestors so the tree path stays. Null = no filter.
 */
export function railMatchIds(
  sessions: SessionSummary[],
  query: string,
  displayNames: DisplayNames,
  /** One conversation that is in the view whatever the query or its list membership. */
  always?: string,
): Set<string> | null {
  const q = query.trim();
  if (!q && !always) return null;
  const byId = new Map(sessions.map((s) => [s.sessionId, s]));
  const ids = new Set<string>();
  for (const session of sessions) {
    if (session.deletedAt) continue;
    if (session.sessionId !== always && (!isListMember(session) || !matchesQuery(session, q, sessionTitle(session, displayNames, sessions)))) continue;
    ids.add(session.sessionId);
    for (const id of lineagePathOf(session, byId)) ids.add(id);
  }
  return ids;
}

/** Kind name for a filter option or section head. */
export function relatedKindLabel(kind: RelatedKind): string {
  return {
    fork: t("Branches"),
    subagent: t("Subagents"),
    side: t("BTW"),
    advisor: t("Agent Designers"),
  }[kind];
}

export function listedOriginLabel(session: SessionSummary): string | null {
  const fork = session.forkedFrom;
  if (!fork) return null;
  if (fork.purpose === "fork") return "Branch";
  if (!fork.listed) return null;
  if (fork.purpose === "subagent") return "From subagent";
  if (fork.purpose === "side") return "From BTW";
  if (fork.purpose === "advisor") return "From Agent Designer";
  return null;
}

export function matchesQuery(
  session: SessionSummary,
  query: string,
  title: string
): boolean {
  if (!query) return true;
  return sessionQueryScore(session, query, title) > 0;
}

export function contentRailMatchIds(sessions: SessionSummary[], matches: Set<string>): Set<string> {
  const byId = new Map(sessions.map((session) => [session.sessionId, session]));
  const ids = new Set<string>();
  for (const id of matches) {
    const session = byId.get(id);
    if (!session || session.deletedAt) continue;
    if (isListMember(session)) ids.add(id);
    for (const ancestorId of lineagePathOf(session, byId)) ids.add(ancestorId);
  }
  return ids;
}

export function sessionQueryScore(session: SessionSummary, query: string, title: string): number {
  return quickFindScore(quickFindTerms(query), [
    { text: title, weight: 10 },
    { text: session.workspacePrimaryDir ? folderLabel(session.workspacePrimaryDir) : null, weight: 6 },
    // Parent folders the rail never shows match only when the query is a path.
    { text: isPathQuery(query) ? session.workspacePrimaryDir : null, weight: 3 },
    { text: session.rolePresetSlug, weight: 2 },
    { text: session.rolePresetFile?.displayName ?? null, weight: 2 },
    { text: session.kbDomain, weight: 2 },
    { text: session.provider, weight: 1 },
    { text: session.model, weight: 1 },
  ]);
}

/**
 * Parent/child edges for the list tree, with the M4b role swap applied as a
 * display inversion: a delisted root nests under its most recently active
 * member child (the promotion successor), and that successor rises to the
 * top instead of nesting under the delisted root. No stored successor id —
 * recency picks it, and if the successor is later deleted the delisted root
 * simply becomes a root again.
 */
function buildEdges(members: SessionSummary[]): {
  roots: SessionSummary[];
  childrenByParent: Map<string, SessionSummary[]>;
} {
  const ids = new Set(members.map((s) => s.sessionId));
  const byId = new Map(members.map((s) => [s.sessionId, s]));
  // Deterministic: the recorded successor first; else the most recent
  // member BRANCH (a listed btw must never become the family head just by
  // being fresher — owner 2026-08-04).
  const successorOf = (root: SessionSummary) => {
    const recorded = root.delistedFor ? byId.get(root.delistedFor) : null;
    if (recorded) return recorded;
    return (
      members.find(
        (m) =>
          m.forkedFrom?.sessionId === root.sessionId &&
          m.forkedFrom.purpose === "fork",
      ) ?? null
    );
  };

  const childrenByParent = new Map<string, SessionSummary[]>();
  const attach = (parentId: string, session: SessionSummary) => {
    if (!childrenByParent.has(parentId)) childrenByParent.set(parentId, []);
    childrenByParent.get(parentId)?.push(session);
  };
  const roots: SessionSummary[] = [];
  // Members whose ENTIRE ancestor chain is gone from the list data — they
  // regroup as one family below instead of scattering.
  const strays: SessionSummary[] = [];
  for (const session of members) {
    const path = lineagePathOf(session, byId);
    // Display parent = NEAREST list ancestor (owner 2026-08-06): a deleted
    // middle branch never splinters the root from its grandchildren.
    let parentId: string | null = null;
    for (let i = path.length - 1; i >= 0; i--) {
      if (ids.has(path[i])) {
        parentId = path[i];
        break;
      }
    }
    let inverted = false;
    if (!parentId && !session.forkedFrom && session.delisted) {
      parentId = successorOf(session)?.sessionId ?? null;
    } else if (parentId) {
      // The successor must not nest below the delisted root it replaced —
      // that edge is inverted (M4b role swap), at any depth, or the family
      // would close a display cycle and vanish from the list.
      const familyRoot = byId.get(path[0]);
      if (
        familyRoot &&
        !familyRoot.forkedFrom &&
        familyRoot.delisted &&
        successorOf(familyRoot)?.sessionId === session.sessionId
      ) {
        parentId = null;
        inverted = true;
      }
    }
    if (parentId) attach(parentId, session);
    else if (session.forkedFrom && !inverted) strays.push(session);
    else roots.push(session);
  }
  // A deleted/purged root must not splinter the family (owner 2026-08-05):
  // the family head takes the top row and the other strays nest under it.
  // The head may sit at any depth (a crowned branch-of-branch) — it is
  // hoisted out of its parent's children first.
  const strayFamilies = new Map<string, SessionSummary[]>();
  for (const stray of strays) {
    const key = familyKeyOf(stray, byId);
    if (!strayFamilies.has(key)) strayFamilies.set(key, []);
    strayFamilies.get(key)?.push(stray);
  }
  for (const [key, group] of strayFamilies) {
    const head = familyHead(key, members) ?? group[0];
    if (!group.includes(head)) {
      for (const [parentId, list] of childrenByParent) {
        if (list.includes(head)) {
          childrenByParent.set(
            parentId,
            list.filter((s) => s !== head),
          );
          break;
        }
      }
    }
    roots.push(head);
    for (const member of group) {
      if (member === head) continue;
      attach(head.sessionId, member);
    }
  }
  // Stray-family heads were appended; restore the list's recency order.
  roots.sort(compareSessionActivity);
  return { roots, childrenByParent };
}

/** Basename of a working-folder path, for path-free list display (M4). */
export function folderLabel(dir: string): string {
  const parts = dir.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || dir;
}

export interface WorkspaceTree {
  /** Workspace groups; dir "" = sessions without a working folder (last). */
  groups: Array<{ dir: string; label: string; roots: SessionSummary[] }>;
  childrenByParent: Map<string, SessionSummary[]>;
}

export interface SessionListSort {
  folders: "name" | "modified";
  conversations: "name" | "modified";
}

/**
 * Session list grouped by working folder (M4). knownWorkspaces adds empty
 * groups so a just-added folder appears before any conversation exists in it.
 */
export function buildWorkspaceTree(
  sessions: SessionSummary[],
  knownWorkspaces: string[],
  sort: SessionListSort = { folders: "name", conversations: "modified" },
  displayNames: DisplayNames = {},
  searchQuery = "",
  // A conversation outside the list that the view is narrowed to ("Find in list").
  always?: string,
): WorkspaceTree {
  const members = sessions.filter((session) => isListMember(session) || session.sessionId === always).sort(compareSessionActivity);
  const { roots, childrenByParent } = buildEdges(members);
  const byId = new Map(sessions.map((session) => [session.sessionId, session]));
  const familyActivity = new Map<string, number>();
  const scores = new Map<string, number>();
  const familyScores = new Map<string, number>();
  for (const session of sessions) {
    const key = familyKeyOf(session, byId);
    if (searchQuery) {
      const score = sessionQueryScore(session, searchQuery, sessionTitle(session, displayNames, sessions));
      scores.set(session.sessionId, score);
      familyScores.set(key, Math.max(familyScores.get(key) ?? 0, score));
    }
    const time = sessionActivityTime(session);
    familyActivity.set(key, Math.max(familyActivity.get(key) ?? 0, time));
  }
  const ownComparator = (a: SessionSummary, b: SessionSummary) =>
    searchQuery && (scores.get(a.sessionId) ?? 0) !== (scores.get(b.sessionId) ?? 0)
      ? (scores.get(b.sessionId) ?? 0) - (scores.get(a.sessionId) ?? 0)
      : sort.conversations === "name"
      ? sessionTitle(a, displayNames, sessions).localeCompare(
          sessionTitle(b, displayNames, sessions),
        ) || a.sessionId.localeCompare(b.sessionId)
      : compareSessionActivity(a, b);
  for (const children of childrenByParent.values()) children.sort(ownComparator);
  const familyComparator = (a: SessionSummary, b: SessionSummary) =>
    searchQuery && (familyScores.get(familyKeyOf(a, byId)) ?? 0) !== (familyScores.get(familyKeyOf(b, byId)) ?? 0)
      ? (familyScores.get(familyKeyOf(b, byId)) ?? 0) - (familyScores.get(familyKeyOf(a, byId)) ?? 0)
      : sort.conversations === "name"
      ? ownComparator(a, b)
      : (familyActivity.get(familyKeyOf(b, byId)) ?? 0) -
          (familyActivity.get(familyKeyOf(a, byId)) ?? 0) ||
        b.sessionId.localeCompare(a.sessionId, undefined, { numeric: true });

  const byDir = new Map<string, SessionSummary[]>();
  for (const dir of knownWorkspaces) {
    if (!byDir.has(dir)) byDir.set(dir, []);
  }
  for (const root of roots) {
    const dir = root.workspacePrimaryDir || "";
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir)?.push(root);
  }

  const groups = [...byDir.entries()]
    .map(([dir, groupRoots]) => ({
      dir,
      label: dir ? folderLabel(dir) : "No project",
      roots: groupRoots.sort(familyComparator),
      modified: Math.max(
        0,
        ...groupRoots.map(
          (root) => familyActivity.get(familyKeyOf(root, byId)) ?? 0,
        ),
      ),
    }))
    .sort((a, b) => {
      const aDir = a.dir;
      const bDir = b.dir;
      if (!aDir) return 1;
      if (!bDir) return -1;
      return sort.folders === "name"
        ? a.label.localeCompare(b.label)
        : b.modified - a.modified || a.label.localeCompare(b.label);
    })
    .map(({ modified: _modified, ...group }) => group);

  return { groups, childrenByParent };
}
