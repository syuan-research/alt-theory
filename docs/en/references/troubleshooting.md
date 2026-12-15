---
title: Troubleshooting
description: Symptoms, causes, and fixes for common failures: models and keys, settings files, skills and assets, folders, imports, approvals, first launch, plus where the logs and data folder live.
---

# Troubleshooting

Listed by symptom. Each entry says how to confirm, then what to do. Back up config files before editing them, per each page's instructions.

Two facts answer many questions up front:

- **App version**: Settings → About, or "Versions" on the left rail.
- **Data folder**: Settings → About → "Your data folder".

The desktop log is `~/.alt-theory/logs/bundle-debug.log`.

## Models and providers

| Symptom | Cause and fix |
|---|---|
| "No available model", cannot send | No provider configured, or none has usable credentials. Add one under Settings → Models; for help, use that page's "Ask a chatbot to write the config". See Models and providers |
| "Test connection" fails | Wrong key, wrong base URL, or wrong API type. Check the provider's docs; never hand-write what a preset covers |
| Hand-written DeepSeek-like provider errors on first reply | Missing the preset's `compat` fields. Use quick setup, or copy `PROVIDER_PRESETS` in full |
| Subscription provider shows unavailable | Login expired or refresh failed. Click "Reconnect" on that provider; configuration is kept |
| Model changed after reopening, with a notice | The conversation's model was deleted from config; the app fell back to the default |
| Thinking level differs from the choice, marked in the UI | The model doesn't support that level; the app stepped to the nearest. Correct via `thinkingLevels` in `models.json` |
| Model says it cannot see images | The model doesn't support images, or `input` lacks `image`. Verify via the help skill's `references/model-image-procedure.md` |
| Models configured in Pi are missing | Alt Theory does not read `~/.pi/agent/`. The help skill migrates once; see `references/setup-procedure.md` |
| Image generation unavailable | `imagegen` needs a ChatGPT subscription login. Reconnect ChatGPT (Codex) under Settings → Models |

## Settings and config files

| Symptom | Cause and fix |
|---|---|
| Settings page says app settings could not be read | `app-settings.json` is not valid JSON, or `schemaVersion` is not `1`. The app keeps the last good settings. Fix or delete the file before changing other settings |
| Values vanish after hand-editing `app-settings.json` | Mistyped key or invalid value, dropped on read. Check against the Settings index |
| Subagents fall back to three built-in tiers, with a warning | One invalid entry voids all of `subagents.json`. Common causes: removed built-in tier, uppercase or spaces in `id`, malformed model reference |
| Settings change does not affect open conversations | Open conversations keep the settings they opened with. Reopen them. Projects & Folders is the live exception |
| "Hardware acceleration" shows it turned itself off | The desktop switches to software rendering after a GPU or renderer crash, a sustained unresponsive startup window, or a previous startup interrupted before the interface was ready. Re-enable it under Settings → General → Hardware acceleration, or leave it off |

## Skills, roles, knowledge bases

| Symptom | Cause and fix |
|---|---|
| New skill missing from the slash palette | Follow the skill confirmation steps in Skills, roles, Souls, and knowledge bases. Common causes: wrong location, `SKILL.md` missing front matter, conversation not reopened, or Read-only hiding command-line skills |
| Own role missing, or bundled content shows | Filename matches a bundled role and is shadowed. Rename the file |
| Knowledge base missing from the list | Folder not added under Roles & Knowledge, or `at-kb.md` sits more than four levels below the added location |
| KB folder moved, now missing | Edit the base's path directly under Settings → Roles & Knowledge |
| Alt says the KB index doesn't match | Summaries missing from `at-kb-index.tsv`, or indexed files deleted. Ask Alt to update the index. If `summaries_dir` is set, check for Markdown drafts or notes in that folder. Otherwise, check the `at-kb-entry: summary` markers |
| Alt cannot write into a knowledge base | The selected base is read-only for the agent. Put the folder inside a project folder, or add it as an editable global folder |

## Folders and files

| Symptom | Cause and fix |
|---|---|
| Project shows "Main folder is missing" | The main folder was moved, renamed, or is on an unmounted drive. Change it under Settings → Projects & Folders; the project's conversations move with it |
| Opening a conversation asks about its original main folder | Same cause. Pick its current location; until then the conversation has no working folder |
| Changing the main folder is refused | A conversation in the project is running. Wait for it to settle |
| Files created by commands are missing from "Changes" | Changes lists only edit/write-tool output. Look in "Files", or sort by recently modified |
| A file deleted from the tree needs to come back | Deletion moves to the system Trash; restore it from there |
| Saving in the right pane says the file changed elsewhere | The file was modified outside the editor. Choose "Discard", "Save a copy", or "Overwrite" |
| Alt cannot read a file | The file is outside this conversation's folders. Add its folder as a companion or global folder, or attach it to a message |

## Approvals and permissions

| Symptom | Cause and fix |
|---|---|
| Every surface shows a waiting-approval notice | Another conversation awaits your approval. Click the notice to return to it |
| Smart approval keeps popping the window, with a reason | All reviewer models unavailable (failed, timed out, or unparseable). Check the model under Settings → General → Smart approval model |
| Alt says an operation was denied | Hover the tool row's shield for the reason. State your intent in the conversation, or change the permission |
| Deleting a folder refused even under Full access | Refused under every tier; see Permissions and approvals |

## Running commands

| Symptom | Cause and fix |
|---|---|
| On Windows the command tool is `powershell`, or the agent says it runs commands in PowerShell | No native Bash (including Git Bash) was found, so the session fell back to PowerShell (PowerShell 7 or Windows PowerShell 5.1). Commands use PowerShell syntax; installing Git Bash and reopening the conversation restores Bash. A `shellPath` set in `<Pi dir>/settings.json` takes precedence |
| The agent uses Bash syntax under PowerShell | The tool description names the shell in use; ask it to rewrite the command for PowerShell or use the edit and write tools for ordinary text changes |

## Imports

| Symptom | Cause and fix |
|---|---|
| Import refused, reasons listed | The source contains content that cannot be converted reliably. No partial version is imported; the source is untouched |
| Import asks for a folder | The source's working folder no longer exists; pick its current location |
| Re-importing created another conversation | The source gained new content; the app creates a new copy rather than overwrite |

## First launch

| Symptom | Cause and fix |
|---|---|
| macOS says the app can't be opened or is damaged | Right-click `Fix-Open.command` → Open, then open `AltTheory.app`; if still blocked, System Settings → Privacy & Security → "Open Anyway" |
| Windows SmartScreen prompt | After confirming the file came from the official release page, "More info → Run anyway" |
| Windows extraction fails | Move to a shorter path, e.g. `D:\Apps\AltTheory` |
| The desktop stays on "Starting… / 正在启动…" or a grey screen at launch | A failed page load retries up to three times; if it still fails the window shows a load-failure page with "Reload / 重新加载". Check `~/.alt-theory/logs/bundle-debug.log` and Settings → General → Hardware acceleration |
| The window shows a recovery page after the interface stops unexpectedly | The first renderer crash reloads automatically; a second crash shows the recovery page. The next launch switches to software rendering automatically; you can also re-enable it under Settings → General → Hardware acceleration |

The desktop defaults to port 43117 and picks another free port when it is taken.

## Still stuck

1. Read the tail of `~/.alt-theory/logs/bundle-debug.log`.
2. Use "Ask Alt" under the left rail's question mark to invoke the help skill in an ordinary conversation, with the symptom and a log excerpt. Before pasting, check the log for keys or paths the user would not want shared.
