# Alt Theory

[![Release](https://img.shields.io/github/v/release/syuan-research/alt-theory?include_prereleases&label=Release)](https://github.com/syuan-research/alt-theory/releases)
[![License](https://img.shields.io/badge/License-MIT%20%2B%20CC%20BY%204.0-59636e)](LICENSE.md)
[![Windows x64](https://img.shields.io/badge/Windows-x64-59636e?logo=windows11&logoColor=white)](https://github.com/syuan-research/alt-theory/releases)
[![macOS Apple Silicon](https://img.shields.io/badge/macOS-Apple%20Silicon-59636e?logo=apple&logoColor=white)](https://github.com/syuan-research/alt-theory/releases)

**English** · [简体中文](README.zh-Hans.md) · [繁體中文（香港）](README.zh-Hant-HK.md)

> “Efficiency is doing things right; effectiveness is doing the right things.”
> — Peter Drucker

**Alt Theory is a free desktop AI workspace for social-science research and serious knowledge work.**

As AI agents become faster at executing tasks and producing fluent prose, the harder problem is no longer speed. It is keeping the researcher's own understanding and judgment at the center of the work—knowing which uncertainties call for evidence, which need to be tracked across stages, and which open space for a better question or theory.

Built on the [Pi coding-agent runtime](https://pi.dev), Alt Theory connects models from multiple providers and works directly with your local project folders, literature, data scripts, and documents. On top of the agent loop, it adds research-oriented system principles, reusable prompts and skills, human-readable knowledge bases, and a desktop interface designed for comparing directions, annotating drafts, and keeping reasoning intact across weeks of work.

![Alt Theory main workspace](docs/assets/readme/alt-theory-main.png)

## Why Alt Theory

Alt Theory is shaped around recurring bottlenecks in real research with AI:

- **Single-model lock-in**: one model tends to narrow an open question quickly. Alt Theory lets you switch models mid-thread, edit a message into a sibling comparison, branch into parallel directions, or open a `/btw` side question without losing the main line.
- **Disconnected chat and files**: instead of repeatedly uploading and downloading files in a browser, Alt Theory works directly on local project folders, opens files in persistent right-pane tabs, renders interactive HTML and CSV/TSV tables, and lets you revise Markdown with inline bracket comments.
- **Unspoken constraints and drifting context**: built-in principles (**Soul**), thread-wide **Roles**, on-demand **Skills**, and pinned **Steer** prompts help align goals before action and catch misunderstandings early, rather than letting an agent rush ahead on literal phrasing.
- **Amnesia across compaction and weeks**: offloading heavy retrieval and analysis to subagents keeps the main thread lean. Pre-compaction messages stay readable on demand, **Bookmarks** preserve key explanations and decisions, and **Assets** indexes process and plan records across projects so new sessions pick up where you left off.
- **Comprehension debt**: fast, narrow outputs make it easy to lose sight of why a choice was made. Alt Theory lowers the friction of inspecting evidence, screening literature with human-readable summaries before reading core originals, and challenging shaky claims in `/btw`.

## Core capabilities

### Multi-thread exploration and multi-model collaboration

| Control | What it is for |
|---|---|
| **Edit & compare / Branch** | Keep the original reply intact while testing a new framing or another model side by side |
| **Subagents (Low / Medium / High)** | Run independent reviews, parallel retrieval, or R/Python scripts without filling the main context window |
| **Cross-conversation messaging** | Send strong points back to the main thread, hand off prior work, or drag a long-lived specialist thread into any composer |
| **Desks & `/btw`** | Pin active threads at the top of the left rail while unrelated items fade, and handle quick detours without cluttering the list |

![Switching models, branching to compare, and sending points between conversations](docs/en/assets/multi-model-actions.png)

### Projects, right-pane workspace, and visible permissions

- **Named projects and global folders**: bind a primary folder plus companion folders per project, or configure global folders across projects as **Assets index only**, **Read-only in chats**, or **Read & write in chats**.
- **Right-pane workspace**: inspect **Files**, persistent **Open files** tabs, **Changes** grouped by agent, **Related conversations**, and **Bookmarks** side by side. Edit any text file directly in the right pane without agent-side permission restrictions.
- **Four permission tiers**: choose **Read-only**, **Ask for approval**, **Smart approval** (default), or **Full access** beside the composer, backed by hard deletion protection for critical paths (`~`, Desktop, Documents, project roots).

### Reusable practices: Prompts, Skills, Roles, and Knowledge Bases

- **Saved prompts & Steer bar**: turn any sent message, bookmark, or `.md` file into a reusable prompt—optionally refined by Alt—or drop `.md`/`.txt` files onto the one-row or two-row **Steer** bar to send verbatim on demand.
- **Built-in and personal Skills**: includes research alignment, writing, and workflow skills (`adaptive-aligning`, `show-working-understanding`, `clear-misunderstanding`, `adaptive-planning`, `readable-prose`, `academic-writing`, `prompt-and-skill-writing`, `knowledge-base`, `doc-convert`, `alt-theory-help`). Scan existing local skill folders from other tools and inspect or edit skills in Settings.
- **Roles**: set a standing stance, explanation style, or default skill habit across every turn of a conversation.
- **Human-readable Knowledge Bases**: the bundled `knowledge-base` skill distills papers into structured Markdown summaries (about one-eighth the length of the original, noting omissions and linking source PDFs) stored in ordinary shareable folders.

### Continuity across sessions and tools

- **Assets**: review **Process & plan records** (`.md` and `.txt` plans, roadmaps, retrospectives, and reconstructions grouped by project with customizable matching rules) alongside **Conversation files** across all threads, with an on-demand side preview and editor.
- **Bookmarks & annotations**: bookmark messages or highlight passages with notes and multi-select tags, drag individual items or tag groups into a new composer, compile them into a linked Markdown note, or let an agent read them at low context cost.
- **Cross-tool import**: read-only import of existing conversations—including supported history, compaction checkpoints, images, and tool records—from Codex, Claude Code, Antigravity, OpenCode, MiniMax Code, Pi Coding Agent, Grok Build, and DeepSeek Harness.

![Assets view showing Process & plan records with side preview](docs/en/assets/assets-center.png)

## Who it is for

Alt Theory is built first for students and researchers in the social sciences—from framing an early research question and reviewing literature to running R/Python analysis, revising manuscripts, and responding to peer review—and fits broader knowledge work that depends on large bodies of material and iterative judgment.

No prior agent-tool experience is required. If you only want discussion and notes at first, switch permissions to **Read-only**. Experienced agent users can attach existing project folders, scan local skill directories, and import ongoing sessions from other harnesses.

## A research product that evolves with AI

Alt Theory is developed from the perspective of social scientists and evolves as AI capabilities change. Its underlying question has stayed constant: as AI takes on more research execution and parts of exploration, how do researchers continue to shape questions, exercise judgment, develop theory, and preserve the knowledge traditions of their fields?

That continuity shows in how the product itself has grown. In 2025, it began as an environmental psychology knowledge base and a thinking partner for theory innovation. As agents became capable of acting directly on files and tools in 2026, Alt Theory expanded into a desktop workspace around an ongoing research loop—understanding a problem, working with evidence and local files, exploring alternative branches, and returning without losing the inquiry's continuity.

As multi-agent execution has grown even faster and more autonomous, the focus has extended another step: helping researchers carry aligned judgment across compaction and weeks, turn recurring standards into reusable prompts, skills, and readable knowledge bases, and keep comprehension debt from quietly hollowing out their own understanding. The interface and methods will keep evolving as models change, while that core concern remains the same.

## Download and launch

Alt Theory is free desktop software for Windows x64 and macOS Apple Silicon (no Node.js or command-line setup required). Model usage is billed directly by whichever provider you configure.

| Platform | Status |
|---|---|
| Windows x64 | **[Download latest release](https://github.com/syuan-research/alt-theory/releases)** |
| macOS Apple Silicon | **[Download latest release](https://github.com/syuan-research/alt-theory/releases)** |
| Linux, Intel Macs, and other architectures | Not currently supported |

### Windows x64

1. Download the Windows archive from the [GitHub Releases page](https://github.com/syuan-research/alt-theory/releases).
2. Extract the full `AltTheory` folder (it is a portable folder app, not an installer; if extraction hits Windows' path-length limit, extract into a shorter path such as `D:\Apps\AltTheory`).
3. Run `AltTheory.exe`.

The app is not currently code-signed. If Windows SmartScreen warns about an unrecognized app, verify the download came from this repository's Releases page (SHA-256 checksums are included), then choose **More info → Run anyway**.

### macOS (Apple Silicon)

1. Download the macOS archive from the [GitHub Releases page](https://github.com/syuan-research/alt-theory/releases).
2. Extract the full `AltTheory` folder in Downloads (contains `AltTheory.app` and `Fix-Open.command`).
3. Right-click `Fix-Open.command`, choose **Open**, and confirm.
4. Open `AltTheory.app`. In **System Settings → Privacy & Security**, click **Open Anyway**, authenticate, and confirm. Move the app to Applications if desired.

Alternatively, run `xattr -dr com.apple.quarantine "$HOME/Downloads/AltTheory/AltTheory.app"` in Terminal (only for an archive from this repository's Releases; check `BUILD-INFO-mac.txt` for the SHA-256).

## First launch and connecting a model

Alt Theory opens straight into a conversation. Before sending your first message, open **Settings → Models** and connect at least one provider via **official account sign-in (OAuth)** (OpenRouter, Grok, ChatGPT (Codex), GitHub Copilot, Kimi For Coding) or an **API key** (quick-setup presets or custom endpoints).

To update later, close Alt Theory, extract the new release into a fresh folder, and launch it. Conversations, settings, prompts, and bookmarks live in a separate local data directory and are preserved across updates.

## Documentation and help

Full bilingual documentation ships inside the app and in this repository:

- **Getting Started**: [Overview](docs/en/getting-started/overview.md) · [Download, install, and connect a model](docs/en/getting-started/install-and-setup.md) · [Quickstart and workspace overview](docs/en/getting-started/quickstart.md)
- **Guides**: [Multi-thread collaboration](docs/en/guides/multi-thread-collaboration.md) · [Projects, files, and the right pane](docs/en/guides/projects-files-and-right-pane.md) · [Prompts, skills, and knowledge bases](docs/en/guides/prompts-skills-and-kb.md) · [Continuity and reuse](docs/en/guides/continuity-and-reuse.md) · [Comprehension debt](docs/en/guides/understanding-debt.md)
- **Features & References**: [Full English documentation](docs/en/README.md) · [简体中文完整文档](docs/zh-Hans/README.md) · [Major updates](docs/en/major-updates.md) · [Troubleshooting](docs/en/references/troubleshooting.md)

Inside the app, open **Help → Help center** to browse features, tips, and built-in skills, or click **Help → Ask Alt** to start a conversation prefilled with the `alt-theory-help` skill grounded in the current docs.

## Local data and privacy

Conversations, bookmarks, saved prompts, and configuration stay locally on your machine outside the app folder. Your configured model provider receives only the conversation content needed to generate replies, and web search contacts whichever search service you enable. File writes and commands stay visible under your chosen permission level.

## Build from source

For developers who want to inspect or package the desktop app directly (tested on Windows with Node.js 24 and npm 11; root dependencies install with pnpm via `npx`):

```bash
git clone https://github.com/syuan-research/alt-theory.git
cd alt-theory
npx pnpm@10.34.5 install --frozen-lockfile
npm --prefix alt-theory-app/frontend ci
npm run build:electron
```

On Windows, the unpacked desktop app is written to `dist/win-unpacked/`. See [development/releases/release-standard.md](development/releases/release-standard.md) for packaging checks and macOS commands.

```bash
npm run dev:web:local
npm run test:backend
npm run test:frontend
```

## Repository map

- `alt-theory-app/` — session engine, web server, and desktop frontend.
- `agent-assets/` — runtime principles (Soul), roles, bundled skills, and knowledge bases.
- `electron/` and `scripts/` — Electron shell and packaging scripts.
- `docs/en/` and `docs/zh-Hans/` — bilingual user documentation and visuals.
- `development/architecture/` — technical architecture and design decisions.
- `development/releases/` — release and packaging standards.

## License

Alt Theory software is released under the MIT License. Original documentation and agent assets are released under CC BY 4.0. See [LICENSE.md](LICENSE.md) for path coverage and third-party notices.
