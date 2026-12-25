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
4. See `development/releases/release-standard.md` for local trials and
   one-command publishing. Release writing guidance is in `development/releases/release-note-review.md`.
5. Read the matching private development `swe-plan` when one is provided.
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
- Prefer Pi's implementation. Before replacing SDK behavior, check the target
  release and, if the installed SDK lacks the capability, the current stable
  release. Prefer an upgrade and a thin integration. Keep custom code only
  for a concrete user need upstream still misses. A restricted test environment
  alone does not justify replacing the default desktop execution path.
  On upgrades, verify the resolved version and retire superseded workarounds
  in the affected paths.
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

Run both when a code change spans backend and frontend. Reuse completed
checks for packaging. GitHub Actions builds both release platforms.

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

Rename finished branches under `archive/` after their work is complete.
Use Git branches and merge history to check status. Ask if the status is
unclear before archiving. Keep exceptions with the relevant work plan.
