# Prompts, Steer Bar & Cross-Harness Skill Organizing

Read this file together with the target prompt file (if named). Do not chain into additional reference files unless the user explicitly asks about another topic.

> **Future extension seam:** If the user later installs a personal language-editing or prompt-editing-rules skill, check and apply that skill's rules before using the default fallback rules below.

---

## 1. Refining or Creating User Prompts (`~/.alt-theory/data/prompts/*.md`)

### Authority & Priority
1. **User's explicit requirements always win.** If the user filled in additional notes/requirements (or states a preference in chat), follow them over any default below.
2. **Default fallback (when the user gave no extra instructions):**
   - **Minimal-intervention cleanup only**: remove obvious repetition and smooth awkward phrasing.
   - **Plain formatting**: do NOT add bold (`**`) or italic (`*`) decoration, avoid unnecessary headings, and keep the wording plain and direct.
   - **Never unilaterally strip project- or domain-specific content.** You do not know whether the user wants a generic prompt or one tailored to their current project.
   - **When there are contradictions or genuine ambiguity** (for example, keeping project context vs. generalizing, or unclear scope), present **2–3 concrete versions** and ask the user with clear options.

### Hard Safety Rule — Never Mutate Without Explicit Confirmation
- **Never** write/overwrite a `.md` file in `~/.alt-theory/data/prompts/` or edit `app-settings.json` (`steer.buttons`) without the user's explicit confirmation in the conversation.
- After presenting your cleaned version(s), you may **offer** to write the chosen version back to the `.md` file and/or pin it to the Steer bar — then wait for the user to confirm.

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
