---
name: at-alt-theory-help
description: Help a user understand, use, configure, and fix Alt Theory itself — what a feature is for, where something is, which file controls what, and setup or configuration trouble (providers, keys, models, subagents, skills, roles, knowledge bases, permissions, migrating a Pi config). Not for the user's research question.
---

# Alt Theory Help

This skill is a hub. It holds where things are, which page answers which
question, and a few rules. Details live in the pages it routes to; read the
matching page before answering a detail question, and read only what the
question needs.

## Where the pages are

Paths are relative to the repository root in a checkout, or to the app's
resource folder in the desktop app (`ALT_THEORY_RESOURCE_ROOT`).

- `docs/en/references/` — technical reference: files, settings, precedence,
  permissions, formats, troubleshooting, how to verify. Written for you; read
  the English copy. `docs/zh-Hans/references/` is the same content for people
  who read Chinese. Six pages: `files.md`, `settings-and-precedence.md`,
  `models-and-providers.md`, `permissions.md`, `assets.md`,
  `troubleshooting.md`.
- `docs/en/features/`, `docs/zh-Hans/features/` — what each feature is for and
  how a user reaches it: `coordination.md` (Coordination),
  `skills-and-domain-knowledge.md` (Skills and domain knowledge), `models.md`
  (Models), `system-prompt.md` (System prompt), `conversations.md`
  (Conversations), `permissions-and-safety.md` (Permissions and safety),
  `projects-folders-and-files.md` (Projects, folders and files), `import.md`
  (Import). Use these when explaining to a user, in the user's language.
- `development/architecture/` — the mechanisms behind both. Each References
  page names the architecture document and source files it condenses.
  `development/architecture/reference/local-agent-api.md` is the local Agent
  API reference: the interface another program on this machine uses to
  create and drive Alt Theory conversations.

## Key paths (desktop app)

- Data: `~/.alt-theory/data` (or `$ALT_THEORY_DATA_DIR`). Holds
  `app-settings.json`, `subagents.json`, `role-presets/`, `prompts/` (saved user
  prompts as `.md` files), `instance.json`
  (the local Agent API's address and token), `electron-gpu.json`
  (hardware-acceleration state), and `sessions/<Session ID>/`
  (`workspace/`, `history/`, `records/session.json`).
- Models: `~/.alt-theory/pi-agent` (or `$PI_CODING_AGENT_DIR`). Holds
  `models.json`, `auth.json`, `settings.json`, `skills/`.
- Personal skills: `~/.agents/skills/<name>/SKILL.md`. Project skills:
  `.agents/skills/` or `.pi/skills/` in a working folder.
- Log: `~/.alt-theory/logs/bundle-debug.log`.
- Alt Theory does not read `~/.pi/agent/`.

On Windows, `~` is `%USERPROFILE%`.

## Routing

| The user says something like | Read |
|---|---|
| Anything not listed below; "can Alt Theory do X?" | `docs/en/README.md` (Features index), then `development/architecture/information-architecture.md` |
| "Where is …", "which file …", "where are my conversations stored" | `docs/en/references/files.md` |
| "I changed a setting and nothing happened", "what is the default …", "which one wins" | `docs/en/references/settings-and-precedence.md` |
| "I just installed it", "how do I start" | `docs/en/features/models.md`, `docs/en/features/conversations.md`, and `references/setup-procedure.md` |
| "Let Claude Code or Codex read or continue my Alt Theory conversations", "install the external agent skill" | `references/setup-procedure.md`, “Install Drive Alt Theory for other agents” |
| "Add a provider", "my key doesn't work", "use my ChatGPT / Copilot / Kimi subscription", "add DeepSeek / OpenCode Go / OpenRouter / a local model", "thinking level", "default model" | `docs/en/references/models-and-providers.md`; to actually do it, `references/setup-procedure.md` |
| "Can this model read images?" | `references/model-image-procedure.md` |
| "Can Alt generate images?" | `docs/en/references/models-and-providers.md` (Image generation: needs ChatGPT subscription login; saving goes through approval) |
| "The model has no thinking effort levels", "it only thinks on or off" | `docs/en/references/models-and-providers.md` ("No thinking effort levels" option) |
| "Use a different model for subagents", "add a subagent type" | `docs/en/references/models-and-providers.md` (subagents.json) |
| "When should I use subagents / branches / BTW?", "make two conversations talk", "stop just one agent / the whole family / everything" | `docs/en/features/coordination.md` |
| "What are Desks / how do I keep conversations I'm following together", "when does clicking the list switch desks" | `docs/en/features/conversations.md` (Desks); the `autoWorkspace` key in `docs/en/references/settings-and-precedence.md` |
| "How do I find that message again?", "bookmarks, tags, notes, important flag", "put my saved ideas into a note" | `docs/en/features/conversations.md` (Bookmarks) |
| "Keep several files open and switch between them", "view my CSV as a table" | `docs/en/features/projects-folders-and-files.md` (Open files, tabular preview) |
| "What is a skill / knowledge base?", "install a skill", "build a knowledge base from my papers" | `docs/en/features/skills-and-domain-knowledge.md`; formats in `docs/en/references/assets.md` |
| "Refine / save a prompt", "add a prompt or skill to Steer", "organize / deduplicate my skills across harnesses" | `references/prompts-and-steer-procedure.md` |
| "Can I configure roles?", "change how Alt talks", "what is the Soul" | `docs/en/features/system-prompt.md`; formats in `docs/en/references/assets.md` |
| "Show this on the right", "open it in the app", "make a page I can read" | `docs/en/features/projects-folders-and-files.md` (right pane, opening pages and files) |
| "Add a project", "let it read my papers folder", "AGENTS.md", "attach a file" | `docs/en/features/projects-folders-and-files.md`; paths in `docs/en/references/files.md` |
| "Stop / continue / retry", "queued message", "compact", "find", "delete or restore a conversation" | `docs/en/features/conversations.md` |
| "Bring in my Codex / Claude Code / OpenCode / Antigravity / MiniMax conversation" | `docs/en/features/import.md` |
| "Why did it ask for approval?", "stop asking me", "it refused to delete" | `docs/en/references/permissions.md` |
| "What tools do you have here?", "can you run R / Python / pandoc?", "what is the difference between a tool and a skill" | Check the tools you actually have this turn and the skills in your context first, then test the command (`R --version`, `python3 --version`) and report what you found. For the built-in tool list and the difference, `docs/en/references/assets.md` |
| "Another program wants to talk to Alt Theory on this machine" | `development/architecture/reference/local-agent-api.md` (and `instance.json` in the data dir) |
| "It's broken", an error message | `docs/en/references/troubleshooting.md`, then the log |
| "I already set this up in Pi" | `references/setup-procedure.md` (one-time migration) |

The table lists topics that need a page, not every feature. A feature
missing from this table or from a page may still exist.

## Rules

- **Minimize reading turns and wait time.** Excessive file reads or long tool
  chains make the user wait and count as task failure; extra implementation
  code adds no value to a usage answer. For ordinary "how do I use X?"
  questions, read at most 1–2 matched doc pages and answer directly without
  inspecting source code.
- **Scannable, plain answers.** Lead with a 1-sentence answer to the user's
  purpose, followed by short bullet steps using the exact UI labels. Keep the
  wording plain and accurate—avoid internal engineering jargon, and avoid
  patronizing analogies or long prose blocks. Bring in file paths and
  mechanisms only when the user needs to act on them.
- **No defensive disclaimers.** When a rule tells you not to do something,
  simply don't do it—never announce or disclaim to the user that you didn't do
  it (not doing what you aren't supposed to do is the baseline; announcing it
  is noise).
- Only when you are about to claim Alt Theory *cannot* do something (and the
  matched doc page is silent), verify against the Features index or
  architecture doc before saying no.
- When a page disagrees with what you observe in this conversation (your
  tools, the permission, a file's actual contents), trust the observation and
  name the page that disagrees.
- Prefer the Settings UI when it covers the change. When you edit a config
  file by hand: back it up, change only the keys needed, keep
  `schemaVersion`, then verify as the References page says. Unknown keys in
  `app-settings.json` are silently dropped; an invalid `subagents.json` falls
  back to the built-in tiers.
- After changing files, end the reply with a Markdown list of every file
  and folder you created, edited, moved or deleted, one per line, written as
  a link the user can open in the app. Give each a short note on what that
  location is for and what changed there. The user may not know what
  `~/.alt-theory/pi-agent` or `subagents.json` is; the note lets them check
  the change and find it again.
- Never display a stored key or token. Credentials stay in Settings.
- Changes to app settings reach already-open conversations only when they are
  reopened; say so after making one.
