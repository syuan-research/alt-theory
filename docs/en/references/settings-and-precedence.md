---
title: Settings and precedence
description: What each app-settings.json key does, its default, and its UI entry; when a change takes effect; and which setting wins when several apply.
---

# Settings and precedence

Authoritative source: `alt-theory-app/web-server/app-settings.ts` (types, defaults, and read-time normalization). The matching frontend lives in `frontend/src/components/shell/SettingsView.tsx`.

## The file and how it is read

App settings live in `<data dir>/app-settings.json`, standard JSON. Changes in the Settings UI write to this file; the user may also edit it by hand.

- If the file is missing, all defaults apply.
- On read, only known keys are kept; mistyped or unrecognized keys are silently dropped. After hand-editing, reopen the Settings page (or the file) to confirm the value survived.
- If the file fails to parse, or its `schemaVersion` is not `1`, the app keeps the last successfully read settings and shows a warning in the Settings page asking the user to fix or delete the file. Until then, do not change other options in the Settings UI — that would overwrite the file.
- Back the file up before hand-editing. Change only the target key and keep `"schemaVersion": 1`.

## When a change takes effect

- New conversations use the new settings immediately.
- Open conversations read and cache settings when they start, so most changes need the conversation reopened.
- Exception: Projects and folders (`workingFolders`) is re-read live on every path-permission check, so changes apply to already-open conversations immediately.
- For `<Pi dir>/settings.json` and `models.json`, see Models and providers.

## Settings index

| Key | Purpose | Default (when absent) | UI entry |
|---|---|---|---|
| `defaultPermission` | Permission a new conversation starts with: `read-only`, `ask`, `smart`, `full` | `smart` | Settings → General → Default permission |
| `showAllApprovalModes` | Also show "Strict smart approval" in the permission menu | `false` | Settings → General → All approval modes (advanced) |
| `commandAllowlist` | Command prefixes that run without approval under Ask and smart approval (string array). Accepts a full command, `prefix …`, or `prefix*`. Protected high-risk actions stay restricted | none | Settings → General → Commands that run without asking |
| `approvalReviewer` | Smart approval's reviewer: `{"model": "<provider>/<model>", "fallbackModels": [...]}` | auto (helper model, or the conversation's model at low thinking) | Settings → General → Helper model (Override by task) |
| `autoTitle` | Auto-naming: `{"enabled": true, "model": {"provider": ..., "modelId": ..., "thinkingLevel": ...} or null, "fallbackModels": [...]}` | enabled, using the helper model or conversation's own model | Settings → General → Helper model (Override by task) |
| `compactionModel` | Dedicated model for context compaction and import summaries: `{"provider": ..., "modelId": ...}` | auto (helper model, or the conversation's own model) | Settings → General → Helper model (Override by task) |
| `runtimeMode` | `alt-theory` or `native-pi`. The latter skips app context, Soul, roles, and knowledge-base descriptions; safety permissions still apply | `alt-theory` | Settings → General → Agent behavior |
| `nativePiScanAltSkills` | Under `native-pi`, also discover Alt Theory's bundled skills | off | Settings → General → Native Pi: scan Alt Theory skills |
| `modelHooks` | Per-model behavioral reminders (GPT-5/6, DeepSeek V4 Flash, MiniMax 3.1 Flash) | on | none; file-only |
| `lang` | UI language: `auto`, `en`, `zh-Hans`, `zh-Hant-HK`. Replies always follow the user's input language | `auto` | Settings → General |
| `skillPrecedence` | When bundled and user skills overlap: `prefer-bundled`, `prefer-user`, `ask` | `prefer-bundled` | Settings → Skills & Prompts → When two skills overlap |
| `skills.work.enabledPaths` | Enabled external skill paths. `null` = every discovered external skill. The `work` in the key name is a legacy of the retired modes; one list serves every conversation | `null` | none |
| `extraRolePresetDirs` | Extra scanned role folders | none | Settings → Roles & Knowledge |
| `extraKbDirs` | Extra scanned knowledge-base folders | none | Settings → Roles & Knowledge |
| `extraPromptDirs` | Extra scanned saved-prompt folders (`.md`/`.txt` files inside are discovered as prompts) | none | Settings → Skills & Prompts → Prompt folders |
| `steer` | Pinned Steer buttons and layout: `{"buttons": [...], "layout": "single" or "two-row"}`. `buttons` holds skill names and `prompt:<name>` prompt entries in display order | On first use, the four bundled skill buttons (`at-adaptive-aligning`, `at-show-working-understanding`, `at-clear-misunderstanding`, `at-guided-next-steps`); `layout` defaults to `single` | The gear on Steer above the composer (Manage Steer buttons) |
| `workingFolders` | `projects` (each: `id`, `name`, main folder `primaryDir`, companion folders `secondaryDirs`) and `global` (`path` and 3-tier `access`: `index-only`, `read`, or `read-write`; legacy `writable` stays backward-compatible) | none | Settings → Projects & Folders |
| `pinnedSessions` | Pinned conversations, in pin order | none | conversation row menu "Pin" |
| `autoWorkspace` | Clicking a conversation in the list takes you to its desk if it is already open. Otherwise, this setting controls when to use a separate desk: `always` (every conversation; default), `family` (across conversation families), `project` (across projects), or `never`. Cmd/Ctrl-click opens a new desk for a conversation that is not already open | `always` | Settings → General → New desk |

**Model reference syntax** (used by `approvalReviewer`, `autoTitle.fallbackModels`, and `subagents.json`):

- `<provider id>/<model id>`, optionally with `:<thinking level>` appended, e.g. `openai-codex/gpt-6.1:low`.
- `inherit` means the conversation's own model; `inherit:low` means the same model at low thinking.
- Thinking levels: `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`. A malformed reference drops the whole entry.

Project `id`s under `workingFolders` are generated by the app; never invent or edit them. Add projects and companion folders through the Settings UI.

## Process and plan records index (`record-index.json`)

Assets → Process & plan records reads `<data dir>/record-index.json`. It is stored separately from `app-settings.json`; when missing or not valid JSON, defaults apply. The UI entry is Assets → Process & plan records → Matching rules.

| Key | Purpose | Default (when absent) |
|---|---|---|
| `schemaVersion` | Config version, always `1` | `1` |
| `keywords` | Case-insensitive substring match against the filename without extension | A built-in set of English and Chinese plan/record keywords, e.g. `plan`, `plan-record`, `roadmap`, `复盘`, `交接` |
| `regexes` | Extra regular expressions, one per line, case-insensitive; an invalid entry is ignored without affecting the rest | empty |
| `excludedPaths` | Ignored file paths | empty |
| `excludedDirs` | Ignored folders; neither they nor their subfolders are scanned | empty |

Scanned roots are each project's main and companion folders, all global folders (across all three access tiers under Settings → Projects & folders: **Assets index only**, **Read-only in chats**, and **Read & write in chats**), and every conversation's `workspace/`. Global folders set to **Assets index only** are indexed here without granting conversations read or write access. Only `.md` and `.txt` are indexed, up to six levels deep, skipping build, cache, and editor directories. Keywords, regexes, and paths are deduplicated and trimmed on save; paths resolve to absolute. Scan results are cached in `<data dir>/record-index-cache.json` and rescanned when the config or working folders change.

## Conflicts and precedence

### Model choice

A conversation's own model (in `records/session.json`'s `modelOverride`) beats the global default. If that model was deleted from the global config, reopening the conversation falls back to the default model with a notice.

### Which thinking levels a model offers

Resolved in this order:

1. A nonempty `thinkingLevels` list set for the model in `models.json`.
2. The levels implied by the saved `thinkingLevelMap`. The app can fill in this mapping using manually selected levels, Pi's model definition, or `models.dev`. The empty `thinkingLevels` list from ticking "No thinking effort levels" takes effect through this mapping.
3. The local `models.dev` cache (offline: the snapshot bundled with the app).
4. Pi's built-in model metadata.

If the chosen level is unsupported, the app steps to the nearest supported one and marks it in the UI — never a silent switch. If the user never picked, the default is the lower-middle supported level; `medium` when the list is unknown.

### Permission inheritance and limits

- **New conversations** start at `defaultPermission`; afterwards each conversation controls its own.
- **Branches** inherit the parent's permission exactly as it was, including Full access.
- **BTW conversations and subagents** inherit the parent's permission but never Full access: a Full-access parent means they start at smart approval. Later parent changes do not affect existing children.
- **Imported conversations** start at the global default, never Full access.
- **Security floor**: under `native-pi`, permissions still apply. Under every tier (including Full access), deleting or moving the home folder or its major folders (Desktop, Documents, Downloads, Library, Pictures, Movies, Music, cloud-drive roots), a disk root, or the project folder itself, and changing system folders, are refused outright.

### Skill name clashes and overlap

- A skill the user names explicitly in the conversation wins.
- Otherwise bundled-vs-user overlap follows `skillPrecedence`.
- Two external skills with the same name: the first discovered wins.
- Bundled vs user with the same name: the user's wins (fixed in v1.11.0).

### Layering of behavior descriptions

Constraint strength, high to low:

1. Program-enforced safety boundaries and runtime facts, binding on every action.
2. The user's explicit instructions in the current conversation, leading the current task.
3. App context, governing Alt Theory's cross-role behavior.
4. Soul and role definitions, refining stance and style only, never granting tools (see `development/architecture/agent-behavior-and-assets.md` §3).

## Verifying a change

- The Settings page shows the normalized, actually-effective values; after hand-editing, check them there.
- Default permission: start a conversation and look at the shield.
- Allowlisted command: have the agent run it under Ask and watch for the prompt.
- Pins and desk behavior: pin a conversation and look for the Pinned section; open a conversation in another project and watch whether the desk switches.
- Model reminders and runtime mode have no direct UI state; reopen a conversation after changing them.

## Not covered here

- `sessionListSort`, `updateCheck` (including `lastNotifiedVersion`, `snoozeUntil`, `releaseNotes` cache fields), `smartApprovalHintDismissed`, `experimentTrimmedPiPrompt`, `knownWorkspaces`: UI-sort state, update cache, experiment switches, or legacy migration; users don't edit these.
- Environment variables (`ALT_THEORY_DATA_DIR`, `PI_CODING_AGENT_DIR`, `ALT_THEORY_PORT`, …): the desktop fills defaults only when unset; explicit variables always win. The full list is in `web-server/server.ts` and `electron/main.cjs`.
- Approval-boundary details (what triggers a prompt under Ask; what "Allow for this conversation" covers): see Permissions, and `agent-assets/ALTTHEORY.md` "Project and permission", plus `development/architecture/workspace-files-and-action-safety.md`.
