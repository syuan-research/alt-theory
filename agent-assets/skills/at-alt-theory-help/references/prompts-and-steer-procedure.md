# Prompts, Steer Bar & Cross-Harness Skill Organizing

Read this file and the target prompt file (if named) to answer directly.

> **Future extension seam:** If the user later installs a personal language-editing or prompt-editing-rules skill, check and apply that skill's rules before using the default fallback rules below.

---

## 1. Refining or Creating User Prompts (`~/.alt-theory/data/prompts/*.md`)

### Authority & Priority
1. **User's explicit requirements always win.** If the user filled in additional notes/requirements (or states a preference in chat), follow them over any default below.
2. **Default fallback (when the user gave no extra instructions):**
   - **Short and human-manageable**: a saved prompt is a quick reusable instruction a person can read and edit in a few seconds — not a multi-section SOP. Trim verbose elaboration aggressively (aim for roughly half to two-thirds of a typical detailed draft; if a workflow truly needs long multi-step technical rules and edge-case checklists, tell the user it fits better as a Skill instead of stuffing it into a prompt).
   - **Minimal-intervention cleanup**: remove obvious repetition and smooth awkward phrasing without inventing extra rules, pitfall lists, or boilerplate the user did not ask for.
   - **Plain formatting**: keep the wording plain and direct, with no added bold/italic emphasis and minimal headings.
   - **Include a short variation when helpful**: whenever the cleaned prompt is more than a few sentences (or when there are contradictions/ambiguity such as keeping project context vs. generalizing), provide a concise **2–4 sentence short variation** alongside the standard version (or 2–3 concrete options) so the user can pick in one turn instead of going back and forth.

### Safety Rule — Confirmation Before Writing
- **Never** write/overwrite a `.md` file in `~/.alt-theory/data/prompts/` or edit `app-settings.json` (`steer.buttons`) without the user's explicit confirmation in the conversation.
- After presenting your cleaned version(s), offer to write the chosen version back to the `.md` file and/or pin it to the Steer bar, then wait for confirmation. (Follow the general no-disclaimer rule: simply do not write until confirmed, without adding "Note: I have not modified your file" boilerplate.)

### Mechanics (once the user confirms)
- **Prompt file**: `~/.alt-theory/data/prompts/<name>.md` (plain UTF-8 text; basename is the display name and `/name` trigger).
- **Pinning to Steer**: `steer.buttons` in `~/.alt-theory/data/app-settings.json` holds skill names (e.g. `"at-adaptive-aligning"`, `"humanizer-zh"`) and prompt IDs (`"prompt:<name>"`). Updating `app-settings.json` (through normal approval) updates the Steer bar.
- **Prompts vs. Skills boundary**: Prompts are manually clicked by the user; skills trigger situationally ("whenever doing X, follow Y"). If a user is authoring a multi-step conditional procedure, you may briefly note that saving it as a skill lets it trigger automatically without clicking a button.

### Cross-Harness Sync (Quiet, Non-Pushy)
- Do **not** awkwardly push syncing to other agents on every prompt edit.
- Only bring it up naturally when relevant (for example, the user mentions Claude Code / Codex / Cursor, or asks to reuse the prompt elsewhere).
- For well-known harnesses (such as Claude Code `.claude/commands/` or Codex `~/.codex/prompts/`), use their known format; for unfamiliar or newer harnesses, **search/verify** the current directory and format first instead of guessing.

---

## 2. Organizing & Deduplicating Skills Across Harnesses

When the user asks to organize, clean up, or deduplicate skills scattered across harnesses:

1. **Inventory & deduplicate**: Inspect `~/.agents/skills/`, `~/.alt-theory/pi-agent/skills/`, and any configured/common harness skill folders (`~/.claude/skills/`, `~/.codex/skills/`, `~/.gemini/**/skills/`, `~/.cursor/skills/`). Resolve symlinks (`realpath`) and compare names/contents to identify duplicates.
2. **Recommend consolidation**: Suggest moving shared skills into a single canonical home (`~/.agents/skills/`) and symlinking back to each harness that needs them, while leaving harness-specific skills in place if the user wants them scoped there.
3. **No unsolicited source disclaimers**: Do **not** lecture or list "unknown source / cannot verify upstream" disclaimers for installed skills. Only search upstream and compare diffs when the user explicitly asks to update a specific named skill — and if not found, say so in one sentence.
4. **Confirm before moving/linking**: Present the concrete plan first and let every file move or symlink go through normal approval.
