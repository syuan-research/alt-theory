# Repository Structure

Status: current public-repository map. The filename is retained for historical
link compatibility; this document describes the present tree.

## Top-Level Roles

| Path | Role |
|---|---|
| `alt-theory-app/` | Core session engine, web server, tests, and frontend source. |
| `agent-assets/` | Runtime-loaded product assets: context, prompts, roles, KB material, and bundled skills. |
| `electron/` | Electron entry points and native bridge for the Windows and macOS desktop bundles. |
| `scripts/` | Build, packaging, smoke, and maintenance scripts. |
| `docs/en/`, `docs/zh-Hans/` | Public user documentation and localized navigation. |
| `docs/assets/` | Public documentation and README media. |
| `docs/about/` | Product and version notes outside the user-guide tree. |
| `development/architecture/` | Current technical architecture. |
| `development/features/` | Implemented feature design and acceptance evidence. |
| `development/issues/` | Retained issue analysis and fix evidence. |
| `development/compound/` | Transitional collection of retained decisions and engineering research. |
| `development/releases/` | Version-specific bundle, testing, and release material. |

## Documentation Boundaries

`docs/` contains public user documentation intended for both repository reading
and a future documentation site. English is the complete source tree;
`docs/zh-Hans/` carries the current Simplified Chinese set, while shared media
lives under `docs/assets/`. `docs/about/` retains product and version notes; it
is not part of the user-guide tree.

`development/` explains the implementation to contributors and coding agents.
It does not replace user documentation and is not a location for private
planning records.

Root `AGENTS.md` contains concise machine-facing repository instructions.
Runtime-facing agent material remains under `agent-assets/`.

## Runtime Boundaries

- The backend loads curated runtime assets from `agent-assets/`.
- Desktop startup loads the esbuild ESM backend entry from `dist-bundle/` in
  Electron's main process. Lazy chunks load on demand and npm packages keep
  their own installed paths. Web development runs the TypeScript source.
- Local/session data belongs outside the tracked repository and is resolved by
  the application data-directory layer.
- The React frontend lives under `alt-theory-app/frontend/`; its production
  output is served from `alt-theory-app/web-server/public-v6/`.
- The older `alt-theory-app/web-server/public/` surface was deleted in v1.4
  round 2 (no shipped build could load it); `public-v6/` build output is now
  gitignored and rebuilt via `npm run build:frontend-v6`.

## Public Repository Rule

Track source, tests, current architecture, curated runtime assets, and durable
public engineering evidence. Do not track credentials, participant material,
raw transcripts, local runtime/session data, private plans, agent handoffs, or
machine-specific evidence.
