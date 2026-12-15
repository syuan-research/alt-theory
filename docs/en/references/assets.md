---
title: Skills, saved prompts, roles, Souls, and knowledge bases
description: The difference between tools and skills and Alt Theory's built-in tools; where skills, saved prompts, roles, Souls, and knowledge bases live, their formats, how they are discovered, which one wins on a name clash, and how to confirm one was picked up.
---

# Skills, saved prompts, roles, Souls, and knowledge bases

Authoritative source: discovery in `alt-theory-app/web-server/resource-discovery.ts` (skills) and `web-server/asset-registry.ts` (roles, Souls, knowledge bases), saved prompts in `web-server/prompt-store.ts`; knowledge-base cards in `alt-theory-app/core/kb-metadata.ts`. Behavior layering: `development/architecture/agent-behavior-and-assets.md`. Asset versioning: `agent-assets/README.md`.

## Tools vs skills

Often conflated; keep them apart when answering:

- A **tool** is a capability the model calls directly, provided by the program — reading files, running commands, spawning subagents. Which tools exist depends on permission and runtime mode; the model cannot add tools.
- A **skill** is a description (`SKILL.md`, optionally with reference files and scripts) telling the model how to handle a class of tasks. A skill grants no new capability; it works through existing tools. The web-search skill runs a search program through the command line, which is why it disappears under Read-only.

When the user asks "can you do X": first check the tools you actually have this turn, then the skills in context, and test the command when needed (e.g. `R --version`).

### Alt Theory's tools

| Tool | Source | Purpose | Notes |
|---|---|---|---|
| `read`, `ls`, `grep`, `find` | Pi | Read, list, search | All tiers |
| `edit`, `write` | Pi | Modify and write files | Asked every time under Read-only |
| `bash` or `powershell` | Pi | Run commands | `powershell` when no native Bash is available on Windows; neither under Read-only |
| `spawn_agent`, `send_to_agent`, `check_agent`, `wait_for_agents`, `interrupt_agent`, `list_agents` | Alt Theory | Spawn and manage subagents; message, watch, and wait for other conversations | Lead and subagents alike |
| `message_parent` | Alt Theory | Subagent to lead | Subagents only |
| `read_conversation`, `find_conversations` | Alt Theory | Read and search conversation history, including pre-compaction content, bookmarks, and marks | Reading another conversation needs authorization (Features: Coordination) |
| `convert_document` | Alt Theory | Convert PDF, Word, etc. to text | Fallback; prefer the `doc-convert` skill |
| `imagegen` | Alt Theory | Generate or modify images, save as PNG | Requires ChatGPT subscription login; save and referenced reads go through approval |

The command tool and the shell it runs follow the local environment at session start: on Windows, native Bash (including Git Bash) is preferred; when none is found the session falls back to PowerShell (PowerShell 7 or Windows PowerShell 5.1), the tool is named `powershell`, and commands run with PowerShell syntax. On macOS, when the default shell is `sh` and `/bin/zsh` exists, the tool uses zsh. The tool's description names the shell actually in use.

The table follows the 2.3 code. When answering, defer to the tools actually available this turn.

The code also registers `web_search` and `fetch_content` (`core/web-access-tools.ts`); both are off by default and users cannot reach them. Web retrieval runs through skills.

For the Native Pi tool set, see `agent-behavior-and-assets.md` §5.

## Skills

### Format

A skill is a folder containing `SKILL.md` with at least this front matter:

```markdown
---
name: my-skill
description: One or two sentences on what this skill does and when to use it.
---

Body: the actual procedure.
```

- `description` is always in the model's context and drives when it fires; the body loads on invocation. Write the applicable situations clearly.
- A skill may carry `references/` files and scripts, addressed by relative path.
- Picking a skill from the slash palette fills `/skill:<name>` into the composer.

### Where they live

| Location | Scope | Notes |
|---|---|---|
| `agent-assets/skills/` | Every conversation | Bundled, read-only, replaced wholesale on upgrade. Never install inside |
| `~/.agents/skills/<name>/` | Every conversation | Recommended personal location |
| Paths added under Settings → Skills & Prompts → Skill folders | Every conversation | Stored as `skills` in `<Pi dir>/settings.json`; files stay in place |
| `<Pi dir>/skills/` | Every conversation | App-private; discovered but not recommended |
| `.agents/skills/` or `.pi/skills/` in a working folder | That project's conversations | Active once the folder joins the conversation |

Bundled skills display without the `at-` prefix and with "(Alt Theory)", e.g. `adaptive-aligning (Alt Theory)`. Bundled skills are always enabled. External skills default to all enabled (`skills.work.enabledPaths` at `null`); there is no per-skill toggle.

### Clashes and overlap

- A skill the user names in the conversation wins.
- Bundled vs user overlap follows `skillPrecedence` (default: prefer bundled).
- Two external skills with one name: first discovered wins.
- Bundled vs user with one name: the user's wins.

### Scanning the computer and scanned skills

"Scan this computer" under Settings → Skills & Prompts → Skill folders reads common external-tool skill folders without changing anything: `~/.claude/skills`, `~/.codex/skills`, `~/.gemini/antigravity/skills`, `~/.gemini/skills`, `~/.cursor/skills`, `~/.opencode/skills`, and `~/.pi/agent/skills`. It lists only existing folders that hold at least one loadable skill and are not already added; a folder is written into `skills` in `<Pi dir>/settings.json` only after the user clicks "Add" for it.

The collapsible "Scanned skills" list at the bottom of Settings → Skills & Prompts, and the Assets → Skills category on the left rail, list every scanned skill with its source and file count, can open its folder, and can move personal skills to the OS Trash. Bundled skills cannot be deleted, and only skills inside configured personal skill folders can be moved to Trash. In Assets, multi-file skills expand to show companion files.

### Confirming after adding

- Open a new conversation and type `/`; already-open conversations must be reopened to discover new skills.
- You can also check the "Scanned skills" list at the bottom of Settings → Skills & Prompts or Assets → Skills.
- If missing, check in order: does the folder contain `SKILL.md`; is the front matter intact; is the skill in a location this conversation reaches (project skills only inside that project); is the current permission Read-only while the skill needs a command line.

## Saved prompts

A saved prompt is a plain text file with no required front matter. Unlike a skill, it has no procedure or turn semantics: selecting it sends its text verbatim as the user's own words, with no wrapper instructions.

### Format and discovery

- Files live in `<data dir>/prompts/` (desktop default `~/.alt-theory/data/prompts/`), or in extra folders added under Settings → Skills & Prompts → Prompt folders (stored in `extraPromptDirs` in `app-settings.json`).
- Only `.md` and `.txt` files directly in the folder are discovered; subfolders are not scanned; names starting with `.` are skipped; a file is limited to 1 MiB.
- The filename without its extension is the display name and the trigger name in the `/` menu and slash commands (`/<name>`). The first non-empty line (Markdown heading markers stripped) is the description, truncated at 90 characters.
- On a duplicate name (case-insensitive), the first discovered wins: the default `prompts/` folder comes before extra folders, and extra folders follow their added order. The list is sorted by name.
- Use Settings → Skills & Prompts → Prompts to create or import `.md`/`.txt` files. "Save as prompt" in any message menu, the composer draft, a bookmark entry, or a `.md` file menu in the right pane saves the content as a `.md` file under `prompts/`, optionally pinning it to Steer or handing it to Alt to refine. A `.md`/`.txt` file can also be dropped directly onto Steer.
- Prompt files can be edited directly in the right-pane editor; the Assets → Prompts category lets you browse, search, pin to Steer, move to Trash, or edit in the right pane.

### Trash

Moving a prompt to Trash from Settings → Skills & Prompts, Assets, or Steer applies only to prompts in the default `prompts/` folder. The file and its metadata sit in `<data dir>/prompts-trash/`; restore or permanently delete them under Settings → Trash → "Deleted prompts". Moving a prompt to Trash also removes its button from Steer if it was pinned.

## Roles

### Format

A role is a plain Markdown file with no required front matter. The filename (minus `.md`) is the role's identity and drives its display name. Bundled roles starting `# role` with sections are convention only.

A role describes Alt's tone, focus, and way of thinking for a class of situations, and may set which skills and tools are used by default. Roles never add or remove tools, never change permissions, and never override the Soul.

### Where they live

Scanned in this order, subfolders included:

1. Bundled: `agent-assets/role-presets/` (read-only; `snapshots/` and `experimental/` do not ship).
2. Uploaded: `<data dir>/role-presets/`. "Add role file" under Settings → Roles & Knowledge copies files here; dropping a `.md` in works too.
3. User-added folders: `extraRolePresetDirs` in `app-settings.json`, added under Settings → Roles & Knowledge.

On an identity clash, the first scanned wins: a user role with a bundled role's name is shadowed and invisible. Give yours a distinct filename.

The default role is `role-conceptual-theory-companion-latest`. `/advisor` uses `role-advisor`.

### Confirming after adding

Open the "Role / Knowledge" menu above the composer. Switching mid-conversation takes effect next round.

## Soul

The Soul is the stance shared across roles; the default is `agent-assets/soul/soul-latest.md`. There is no UI to replace it and no user Soul folder. To adjust Alt's behavior, use roles or skills.

## Knowledge bases

### Format

A knowledge base is a folder whose root holds a card, `at-kb.md`:

```markdown
---
name: Urban green space literature
description: Summaries of empirical work on urban green space and resident health, for discussing theory and methods in this field.
summaries_dir: summaries
---

(Optional) Notes on how these summaries are written — only when they differ from the knowledge-base skill.
```

- The card's `name` and `description` travel with the conversation and drive when the model consults the base.
- `summaries_dir` is optional; summaries may live in that subfolder.
- The Markdown summaries and the index `at-kb-index.tsv` load on demand.
- When `summaries_dir` is set, the index check counts Markdown in that subfolder as summaries. Otherwise, it identifies summaries by the `at-kb-entry: summary` marker in their front matter.
- `at-kb-index.tsv` has one row per summary; the first column `file` is the summary's path relative to the base; later columns follow the header — for paper summaries `title`, `author`, `year`, `content-tags` (multiple tags joined by `; `).
- When the index and the disk disagree (unlisted summaries, or indexed files missing), the model is told which and offers to update the index. With no index, it offers to write one.

The knowledge-base skill (`at-knowledge-base`) writes summaries in this format, maintains the index and card, and ships `scripts/check-kb.cjs` for index checks.

### Where they live

1. Bundled: `agent-assets/kb/` (currently `ep-core`).
2. User-added folders: `extraKbDirs` in `app-settings.json`, added under Settings → Roles & Knowledge → Add knowledge-base folder.

Under each added location the app walks down at most four levels; every folder containing `at-kb.md` is a knowledge base. If a location has no card at all, the location itself is treated as one, named after its folder — so you can add one parent folder holding several bases.

Identity is the folder name; on a clash the first found wins (bundled first).

Removing a folder in settings stops scanning it; the folder itself is not deleted. If an added folder moved, edit its path directly under Settings → Roles & Knowledge.

### Choosing, reading, writing

- Each conversation picks one knowledge base in the "Role / Knowledge" menu, or "All", or "No knowledge base". New conversations default to none.
- The selected base is read-only for the agent. For Alt to write summaries into it, the folder must also be in a writable location: the project's main or companion folders, or a global folder with the Edit tick.
- A base the app has not listed yet can be added to `extraKbDirs` by the agent (the folder, or a parent holding several).

### Confirming after adding

Open the "Role / Knowledge" menu; the base should be listed under its card's `name`.

## Not covered here

- Asset versioning (`-latest` and `snapshots/`, sha256 recorded by old conversations): `agent-assets/README.md`.
- Custom Instruction: the backend layer exists with no UI entry; users do not need it.
- `agent-assets/kb/KB-v0.2-Field-Spec.md`: the early field spec; current format is defined by the knowledge-base skill.
