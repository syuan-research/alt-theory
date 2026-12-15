---
title: Files and directories
description: Where Alt Theory reads and writes on this machine — what each file and folder is for and who owns it, plus a reverse index from "what you want to configure" to the file that controls it.
---

# Files and directories

Authoritative source: path resolution lives in `alt-theory-app/core/data-dir.ts` (data directory), `alt-theory-app/web-server/local-mode-paths.ts` and `electron/main.cjs` (desktop defaults), and `alt-theory-app/web-server/resource-discovery.ts` (skill scanning and discovery paths). When this page disagrees with the code, the code wins; say which part disagrees in your answer.

## Common configuration index

| You want to | Change | UI entry | See |
|---|---|---|---|
| Add a provider, change a key | `<Pi dir>/models.json`, `<Pi dir>/auth.json` | Settings → Models | Models and providers |
| Change the default model and thinking effort for new conversations | `defaultProvider`, `defaultModel`, `defaultThinkingLevel` in `<Pi dir>/settings.json` | Settings → Models, top | Models and providers |
| Change one conversation's model | `modelOverride` in that conversation's `records/session.json` | Model chip under the composer | Models and providers |
| Change the default permission for new conversations | `defaultPermission` in `<data dir>/app-settings.json` | Settings → General | Settings and precedence |
| Let some commands run without approval | `commandAllowlist` in `app-settings.json` | Settings → General | Settings and precedence |
| Change the smart-approval reviewer model | `approvalReviewer` in `app-settings.json` | Settings → General → Smart approval model | Settings and precedence |
| Change subagent models, add a tier | `<data dir>/subagents.json` | Settings → Subagents | Models and providers |
| Turn off per-model reminders | `modelHooks: false` in `app-settings.json` | none | Settings and precedence |
| Pin conversations; control when a list click switches desks | `pinnedSessions`, `autoWorkspace` in `app-settings.json` | conversation row menu "Pin"; Settings → General → New desk | Settings and precedence |
| Install a skill for every conversation | `~/.agents/skills/<name>/SKILL.md` | none needed, or Settings → Skills → Skill folders | Skills, roles, Souls, knowledge bases |
| Install a project-only skill | `.agents/skills/<name>/` or `.pi/skills/<name>/` in the project folder | none | same page |
| Add a custom role | `<data dir>/role-presets/`, or a folder added in settings | Settings → Roles & Knowledge | same page |
| Add a knowledge base | a folder containing `at-kb.md`, path recorded in `extraKbDirs` in `app-settings.json` | Settings → Roles & Knowledge | same page |
| Write standing instructions for a project | `AGENTS.md` in the main folder (or a parent), and one per companion folder | none | this page, "Files inside a project" |
| Manage projects, companion folders, global folders | `workingFolders` in `app-settings.json` | Settings → Projects & Folders | Settings and precedence |
| Recover or permanently delete a conversation | Trash; conversation files live in `<data dir>/sessions/<Session ID>/` | Settings → Trash; left rail "Conversation files" | this page, "Per-conversation files" |
| Diagnose app errors | `~/.alt-theory/logs/bundle-debug.log` | none | Troubleshooting |

## App data directory

All app data lives under `<data dir>`. The desktop default is `~/.alt-theory/data`; if the environment variable `ALT_THEORY_DATA_DIR` is set, it wins. The effective path is shown in Settings → About → "Your data folder".

| Location | Purpose | Written by |
|---|---|---|
| `app-settings.json` | App settings: default permission, allowlisted commands, smart-approval model, auto-naming, pins and desk behavior, runtime mode, UI language, projects and folders, extra role/knowledge/prompt folders, Steer bar buttons and layout, skill-preference, per-model reminders, update-check cache | Settings pages; also hand-editable |
| `subagents.json` | Subagent tiers and each tier's model chain. If missing, the three built-in tiers apply | Settings → Subagents; also hand-editable |
| `sessions/<Session ID>/` | Everything a single conversation owns; see next section | the app |
| `role-presets/` | Role files uploaded in settings; scanned at startup and at runtime | Settings → Roles & Knowledge |
| `instance.json` | The local Agent API's actual address and token, written after the app starts listening; other local programs use it to connect | the app |
| `prompts/`, `prompts-trash/` | User-saved prompts (`.md` / `.txt` files) and prompt Trash | Settings → Skills & Prompts; Assets Center; quick-save popover; Settings → Trash |
| `record-index.json` | Matching keywords, regular expressions, extra scan folders, pinned files, and exclusions for Assets Center "Process & plan records" | Assets Center → Process & plan records → Matching rules |
| `record-index-cache.json` | Cached scan snapshot for Process & plan records (enables instant opening) | the app (automatic) |
| `electron-gpu.json` | Desktop hardware-acceleration state and preference (including automatic-fallback records) | Settings → General → Hardware acceleration |

## Per-conversation files

Under `<data dir>/sessions/<Session ID>/`:

- `workspace/`: the default working folder when the conversation has no project. Uploaded attachments and files the agent creates in this conversation also live here.
- `history/`: conversation history in Pi's format.
- `records/`: app records. `session.json` holds the conversation's model, role, knowledge base, permission, and project; `marks.json` holds reading marks and bookmarks; `security-audit.jsonl` records each approval decision (operations skipped under Full access are not recorded); run and event logs live here too.

The conversation list row menu offers "Copy Session ID" and "Open session folder" to reach this directory.

Deleting a conversation in the UI moves it to the Trash and auto-clears it after 30 days; even permanent deletion does not remove attachments or working files. Deleting folders under `sessions/` directly from the file system bypasses the Trash — never do that for the user.

## Model configuration (Pi directory)

Alt Theory manages models with Pi's config format in a separate Pi directory. Desktop default: `~/.alt-theory/pi-agent`; the environment variable `PI_CODING_AGENT_DIR` wins if set.

| File | Purpose |
|---|---|
| `models.json` | Providers (base URL, API type, key or key-environment-variable name) and each provider's model list |
| `auth.json` | Stores entered API keys and subscription login credentials. Never read it back to the user |
| `settings.json` | Default provider, model, thinking effort; custom paths added under Settings → Skills → Skill folders (`skills`) |
| `skills/` | App-private skills; discovered, but installing under `~/.agents/skills/` is preferred |
| `AGENTS.md` | If present, loaded as a global standing instruction for every conversation |

Alt Theory does not read `~/.pi/agent/` and does not sync with it. If the user wants to reuse an existing native-Pi config, the help skill can copy the confirmed parts once; see the help skill's `references/setup-procedure.md`.

## Skill directories and scanning

Alt Theory discovers skills (each a folder containing `SKILL.md`) at:

1. Bundled: `agent-assets/skills/` (ships with the app, read-only; never install or edit inside).
2. Personal: `~/.agents/skills/` (recommended install location).
3. Custom: paths added under Settings → Skills → Skill folders (stored in `<Pi dir>/settings.json`).
4. App-private: `<Pi dir>/skills/`.
5. Project: `.agents/skills/` and `.pi/skills/` inside the conversation's working folder.

When skills from different locations collide or overlap, see Settings and precedence for which one wins.

## Files inside a project

`AGENTS.md` or `CLAUDE.md` in a project's main folder and its parent folders all load as standing instructions; each companion folder loads only its own root copy, without walking upward. They are read when the conversation opens.

Project-scoped skills: see the previous section.

## Read-only resources shipped with the app

The desktop app's resource directory contains:

- `agent-assets/`: bundled skills, Souls, roles, knowledge bases, model recommendation lists, and `ALTTHEORY.md`.
- `docs/en/` and `docs/zh-Hans/`: user documentation.
- `development/architecture/`: architecture documents; `reference/local-agent-api.md` is the authoritative local Agent API reference.

Upgrades replace this directory wholesale; never modify anything in it. User skills, roles, and knowledge bases belong in the personal or project locations listed above.

## Browser local storage

Some desktop UI state lives in the embedded browser's Local Storage, not in any config file: unsent per-conversation drafts, dark mode, whether thinking blocks start expanded, Steer chip selection, pane layout, and composer fold state. Open desks reset when you restart the app.

## Logs

The desktop debug log is `~/.alt-theory/logs/bundle-debug.log`.

## Enforced constraints vs. soft prompts

Permission tiers and allowlisted commands configured in `app-settings.json`, plus the built-in protected folders, are enforced directly by the program regardless of the model's judgment. `AGENTS.md`, skills, roles, and Souls are behavior descriptions the model reads and follows, with no enforcement power.

So when the user needs something to always happen or never happen, only the program-level configuration is truly reliable.

## Not covered here

- Dev-mode runtime paths (without `ALT_THEORY_MODE=local`, they may fall under `%APPDATA%/alt-theory` or `~/.alt-theory` on Windows): see `web-server/local-mode-paths.ts`.
- Paths and environment variables the session importer reads from other tools (e.g. `CODEX_SESSIONS_DIR`): see each `web-server/*-session-import.ts`.
- Local Agent API routes and request fields (other programs connect using `instance.json`): see `development/architecture/reference/local-agent-api.md`; routes are implemented in `web-server/external-agent-routes.ts`.
- Internal field formats of the files under `records/`: see `development/architecture/session-lifecycle-and-turn-continuity.md` and `workspace-files-and-action-safety.md`.
