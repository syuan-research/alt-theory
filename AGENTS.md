# AGENTS.md

This file contains repository-facing instructions for coding agents. Product
explanation belongs in `README.md`; durable technical explanation belongs in
`development/`.

This repository is the active Alt Theory product source. Do not infer private
workspace layout from this public file.

## Start Here

1. Read `README.md`.
2. For any UI surface, navigation, settings, or entry-point work, read
   `development/architecture/information-architecture.md`.
3. Read the relevant map under `development/architecture/`.
4. Before cutting a release (CHANGELOG, tag page, bundle build, or bundle
   naming), read `development/releases/release-standard.md`. It is the
   canonical release procedure: CHANGELOG format, tag-page flow, bundle
   naming, and the Windows/macOS build.
5. Read the matching private development `swe-plan` when one is provided.
   GPT-5.6, Kimi K3, Claude Opus, Fable, and comparable models normally do not
   need feature or issue scaffolding; stronger models made those default gates
   more constraining than helpful.
6. Check the exact Git status before editing and keep unrelated changes intact.

## Source Boundaries

- `alt-theory-app/core/` owns session/runtime behavior.
- `alt-theory-app/web-server/` owns HTTP, WebSocket, auth, local configuration,
  and static frontend serving.
- `alt-theory-app/frontend/` owns the current React frontend.
- `alt-theory-app/cli/` (plus desktop `--cli` / `alt-theory.cmd`) owns the
  product CLI; `agent-assets/external-skill/drive-alt-theory/` stays pure
  Markdown without embedded scripts; `~/.alt-theory/data/` holds user data only.
- `agent-assets/` contains runtime-loaded product assets. Do not treat it as
  contributor documentation or move it under `development/`.
- Treat Pi packages as upstream dependencies. Never patch installed or vendored
  Pi package code in place. If a clean fix requires an upstream change, record
  or report that boundary and use only supported local interfaces in Alt Theory.
- `development/` contains public engineering explanation, not active private
  planning or session records.
- Local runtime data, credentials, deployment state, and private test evidence
  belong outside this repository.

## Checks

Install root dependencies with `npx pnpm@10.34.5 install --frozen-lockfile` and
the frontend's with `npm --prefix alt-theory-app/frontend ci`; never run
`npm install` at the root.

The frontend is served from the gitignored build output `public-v6/`; rebuild it after any pull or checkout before running: `npm run build:frontend-v6`.

For backend or shared runtime changes:

```bash
npm run test:backend
```

`test:backend` runs `scripts/run-backend-gates.cjs`, which executes all three
gate steps (tsc baseline, unit tests, integration tests) to completion with one
exit-code summary line each, so a unit failure does not hide the integration
result; it exits 1 when any step failed.

For frontend changes:

```bash
npm run build:frontend-v6
```

Run both when a code change spans backend and frontend. Starting a bundle or
release does not itself invalidate completed checks; reuse and invalidation of
release-time test evidence are governed only by
`development/releases/release-standard.md`.

For a release, the checks above are not the release procedure. Follow
`development/releases/release-standard.md`, including its CHANGELOG format,
tag-page flow, bundle naming, clean-commit, package-content, extraction,
and launch checks.

## Safety

- Do not commit API keys, account data, participant material, transcripts,
  local session data, logs, or machine-specific paths.
- Keep generated dependencies, build/cache output, and local runtime data
  ignored.
- Use placeholders or environment variables in examples.
- Preserve append-only session evidence when changing persistence or import.
  Access to conversations goes through `web-server/access-policy.ts`; never
  add an inline access rule to a route.
- Do not weaken approval, workspace, or path guards to make a test pass.
- `read-only` is for traditional chatbot users, not an external-agent
  sandbox—do not use it in external-agent designs or examples.
- Users are non-programmer researchers: keep UI copy free of shell/dev jargon
  and alarmist phrasing, and verify existing permission rationale before adding
  safety gates.

## Change Discipline

- Prefer the smallest change at the shared source of truth.
- In a shared worktree, finish each completed round with a local commit containing only your changes so other agents can distinguish parallel work.
- `development/architecture/` records current implemented truth. Update it when
  an implemented boundary changes; keep proposed or target architecture in the
  active plan/design record until code makes it true.
- Add feature or issue artifacts only when the user asks or they materially
  help explain durable public behavior; do not add private plans, handoffs,
  execution trackers, or agent-session output to this repository.
- An alpha checkpoint tag records a version that users actually encountered;
  it does not assert that acceptance work is complete.

## Branch archive

A branch that has been merged into `main` (or otherwise finished its work)
is no longer active. Do not leave finished branches under active names where
agents mistake them for in-progress work.

- When a branch is finished, archive it: rename it to the `archive/` prefix
  (for example `work/foo` becomes `archive/foo`) and record its status in
  the list below. The history stays; the prefix marks the state.
- If a branch must keep its active name, add a one-line status note in the
  list below instead (active / merged / superseded) so an agent reading this
  file knows its state without guessing.
- An agent that finds a branch not listed here and cannot determine its
  status should say so and ask, not assume.

### Current branch status

- `main` — active product line.
- `archive/external-agent-projects` — merged in `bf6696f` and archived on `origin`.
- `archive/antigravity-import` — merged in `9ff369b` and archived on `origin`.
- `archive/local-agent-interface` — merged in `45b640b` and archived on `origin`.
- `archive/kb-libraries-and-skill` — merged into main for Owner testing on Windows
  (2026-11-08): `at-kb.md` knowledge bases and the bundled `at-knowledge-base` skill; archived on `origin`.
- `archive/wp-session-view` — merged into main (Pi 1.5.2; the session view
  `frontend/src/lib/sessionView.ts` as the one cut of the transcript for every
  reader: Markdown download, check_agent, history tools, smart approval's
  reviewer; `read_conversation` / `find_conversations` with family-free and
  user-named access; Copy reference; compaction pointer; `/advisor` related
  conversations; the reviewer reads relayed tasks as the user's intent;
  owner 2026-11-15); archived after the reviewed merge.
- `archive/artifact-preview` — merged into main and archived on `origin`.
- `archive/open-files-tab` — merged into main and archived on `origin`.
- `archive/perf-ui-repaint` — changes landed on main and archived on `origin`.
- `archive/pane-width-constraints` — changes landed on main and archived on `origin`.
- `archive/slash-command-substring-match` — merged into main and archived on `origin`.
- `archive/docs-v1.4-english-update` — merged into main and archived on `origin`.
- `archive/wp-right-pane-sort` — merged into main (Changes, Files and
  Related get sort/filter cards: Changes by folder / recently changed /
  agent / name with an agent filter and writer tags, refreshed on family
  activity; Files recently modified; Related by activity / creation / name
  with a Running filter; subagent icon arrow-elbow-down-right; owner
  2026-10-13, issue 20261012-issue-right-pane-sort-filter); archived after
  the reviewed merge.
- `archive/wp-approval-ask` — merged into main (one approver per
  conversation in `core/approval-ask.ts`: reviewer, dialog, denial brake,
  timeout count and tool-row verdict shared by commands and messages to
  other conversations; reviewer context keeps at most 20 tool results with
  their calls, and for a message the user's words around its Session ID
  plus the message rule; owner 2026-10-13); archived after the reviewed
  merge.
- `archive/wp-approval-targets` — merged into main (Ask and smart approval
  read a command's syntax tree — vendored Kimi bash parser, a PowerShell
  seam with a light reader — and ask only about visible significant
  actions: work-discarding git, writes and reads outside the folders,
  database files, credentials, pushes, uploads, installs; grants per
  target; the system temp folder as a root; timeouts read apart from
  denials; strict smart approval behind an advanced switch; owner
  2026-10-12). Windows native PowerShell AST is wired on main (owner
  2026-10-13); a fixed stdin-data driver supplies the same facts, with the
  light reader retained for unavailable/dynamic parses.
- `archive/approval-newlines` — merged into main (the approval check keeps
  tabs and newlines, so a multi-line command is checked and shown as the
  shell runs it; owner 2026-10-12); archived after the merge.
- `archive/unified-agent-mail` — merged into main (one frame for every
  text an agent or the system delivers into a conversation, the spawn task
  included; smart approval's reviewer labels context lines by source and
  takes the latest user request only from the user's own words; owner
  2026-10-12); archived after the merge.
- `archive/runtime-panel-spawn-details` — merged into main (researcher
  Runtime rail and its approval-marker plumbing removed; spawn_agent
  records the child's id in its result details, the report text stays the
  fallback for older results; owner 2026-10-12); archived after the merge.
- `archive/agent-mail-contacts` — merged into main (send_to_agent reaches
  any conversation by Session ID: lead and own subagents free both ways;
  other pairs need approval — 5 messages each way, always, or deny; Full
  sends, read-only one at a time; grants kept with the conversation's
  approvals; owner 2026-10-12); archived after the reviewed merge.
- `archive/branch-subagents` — merged into main (a branch shares the
  subagents spawned before its fork point; outcomes and `message_parent` go
  to the latest live task-giver; this version's rule, owner 2026-09-29).
- `archive/wp-pnpm-hoisted` — merged into main (root dependencies move from
  npm to pnpm 10.34.5 with the hoisted linker, so Pi's shrinkwrap no longer
  nests a second copy of pi-ai, pi-agent-core, typebox, and the provider SDKs;
  `preinstall` guard against `npm install` at the root; frontend stays on npm).
- `archive/wp-pi-upgrade-087` — merged into main (Pi packages 0.84.4 →
  0.87.1: the prompt now lives in the Pi history, Alt folds it into one head
  per request and keeps cache warming off; incidental-cwd trim for the new
  `<cwd>` section; `refreshContext()` after leaf moves; real-request test
  `web-server/pi-history.test.ts`); archived after the reviewed merge.
- `archive/wp-conversation-files` — merged into main (Conversation files
  page listing every conversation folder with files, ask-once permanent
  delete that keeps or removes a conversation's files, titled tombstones,
  rail entry and collapsed-strip icons, double-click to expand a collapsed
  side, right pane References renamed Attachments); archived after the
  reviewed merge.
- `archive/wp-perf-bounded-2` — merged into main (memory/performance plan
  batch 2: idle conversation runtimes released and reopened silently,
  conversation grants kept in records/approvals.json, transcript window
  with pages and turn rows, scrub rail previews and jumps,
  whole-conversation find, tool results shown with "View full");
  archived after the reviewed merge.
- `archive/wp-hosted-delete` — merged into main (hosted study mode,
  accounts, private retention and the deployment model-fallback chain
  removed; one access-policy seam); archived after the reviewed merge.
- `archive/wp-perf-bounded-1` — merged into main (memory/performance plan
  batch 1: snippet on the session header, summary-only REST guard, no
  duplicate client reads, run_phase dedupe, bounded tool result rows,
  compact models.dev with a shipped snapshot, small client leaks, per-frame
  streaming; `scripts/perf/measure.mjs`); archived after the reviewed merge.
- `archive/wp-smart-approval` — merged into main (smart approval as a
  fourth permission; one approval boundary for Ask and smart approval;
  accident guardrails; reviewer and auto-naming model chains; approval
  dock and narrow composer); archived after the reviewed merge.
- `archive/wp-permission-modes` — merged into main (permission modes:
  Read-only / Ask / Full replace Understand / Work; default permission
  setting; attached files copied and converted; Independent conversations
  above Projects); archived after the reviewed merge.
- `archive/wp-list-activity-push` — merged into main (state-architecture
  WP-4: list activity pushed over the socket, polling removed, one source
  for list rows / running count / marks); archived after the reviewed merge.
- `archive/wp-right-pane-targets` — merged into main (state-architecture
  WP-3: typed view targets owned by their conversation, one navigation
  owner, behavior otherwise unchanged); archived after the reviewed merge.
- `archive/wp-conversation-drafts` — merged into main (state-architecture
  M2: per-conversation drafts kept on this device, new conversations
  created from the draft the first request carries, Full Access follows the
  conversation); archived after the reviewed merge.
- `archive/wp-conversation-core` — merged into main (state-architecture
  M1: subscriptions by conversation id, snapshot semantics, request
  receipts, one per-conversation client transition shared by every pane,
  one-step turn-end hand-over with stable row ids); archived after the
  reviewed merge.
- `archive/wp-small-items` — merged into main (v1.5.1 WP-B: role on
  spawn, update check, changes-pane local fixes, Copilot intersect,
  collapse-anywhere, family lineage index); archived right after the
  fast-forward merge.
- `archive/wp-projects` — merged into main (v1.5.1 WP-A: projects as
  entities — id, editable name, changeable main folder with a
  project-level re-point — and one folder mechanism; session
  additionalDirs deleted); archived after the reviewed merge.
- `archive/wp1-path-verdict` — merged into main (v1.5 round 1: one path
  verdict and root policy).
- `wp2-import-adapter` — merged into main (v1.5 round 1: import-adapter
  interface + Pi adapter). Branch kept under its active name.
- `archive/wp3-one-place-fixes` — merged into main (v1.5 round 1: one-place
  fixes); archived right after the fast-forward merge.
- `archive/wp-thinking-truth` — merged into main (v1.5 part 2 M3:
  thinking-level truth at the models.json write).
- `archive/wp-status-copy` — merged into main (v1.5 part 2 M7:
  status and copy bundle).
- `archive/wp-part2-residue` — merged into main (v1.5 part 2 M8:
  backend gate runner, Windows-safe change fixtures, retract returns
  attachments).
- `archive/wp-part2-review-fixes` — merged into main (v1.5 part 2
  walkthrough-fixes: queue restore keeps every entry and its delivery,
  one path identity, Reconnect only on failed refresh, unambiguous
  catalog match, scroll restore follows content).
- `docs/v1.4-english-update` — merged into main (v1.4 English docs + Chinese
  README download links).
- `archive/bundle-mac` — archived 2026-08-09 after the v1.4.3-beta.1 mac build.
  Formerly carried the mac electron config; main has carried it since
  2026-08-04, so the branch had no unique content. mac bundles are now built
  from a clean checkout of the release tag.
- `archive/v1.2-adapter-importer` — merged into main; the Claude Code /
  adapter import work shipped in v1.3. Kept for history.
