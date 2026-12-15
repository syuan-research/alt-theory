# Overview

Alt Theory is a desktop AI application for social-science research and knowledge work.

As a desktop AI agent app, Alt Theory connects to models from multiple providers. You can talk through problems in conversation, or have the agent read local project material directly, look up references in Zotero, analyze data in Python or R, revise drafts, and prepare presentation material. Whether you are testing an early research idea or working inside a long-running project with years of accumulated files, the work starts from a conversation.

Beyond basic agent capabilities, Alt Theory is built around keeping the researcher's own understanding and judgment at the center of moving knowledge forward between what is known and what is still unclear. In particular, its design addresses a recurring set of problems:

- A single model tends to think narrowly and rush an open question toward a thin conclusion. Rephrasing the prompt or comparing a second model helps, yet copying context back and forth between browser tabs is tedious enough that few people do it regularly.
- Working on a real project through web chat means repeatedly uploading files, downloading outputs, and restating background context.
- Models frequently respond to the literal phrasing and default stereotypes, missing unspoken soft constraints and research taste, and drifting off target over longer runs.
- Records left behind by agents are often messy and overcommitted. When a later conversation reads an outdated note as the current standard, it actively damages new work.
- Field literature, personal writing standards, and recurring workflows rarely carry over; each new conversation or project starts from scratch.
- A conversation you spent effort aligning often resets to square one after context compaction or a week away. At the same time, when agents move fast and report narrowly, it is easy to lose track of the reasoning and evidence behind the work.

If those frictions sound familiar, Alt Theory is designed around them.

## Three layers of what a conversation can do

When you use AI for research, the usefulness of a conversation rests on three layers. Separating them makes it easier to see what each part of Alt Theory is for.

**First, the model itself.** Different models have distinct strengths and habits. Staying inside one fixed model leaves you hitting bottlenecks that prompt wording alone will not fix. Alt Theory connects multiple providers at once, letting you switch models mid-conversation or branch side by side so different models cover each other's blind spots.

**Second, the working environment and settled practices.** A new researcher joining a lab without knowing where prior materials live, how data is processed, or what conventions govern a manuscript has to guess or ask from scratch every day. In Alt Theory, project folders, saved prompts, skills, local knowledge bases, the Steer bar, and subagent delegation put those materials and working norms directly into the environment instead of relying on repeated verbal instructions.

**Third, judgment built through ongoing conversation.** Anyone who works with AI for long recognizes the moment when a thread finally grasps what you are after. Once context compacts, or a few days pass and you open a new thread, that shared footing tends to vanish—like onboarding a newcomer all over again. Offloading noisy retrieval and execution to subagents delays compaction in the main conversation. Plan records, Assets, Bookmarks, and dragging prior conversations into a new thread preserve the thinking you already aligned so later sessions can build on it.

![Three layers of what a conversation can do](../assets/three-layer-model.png)

## How Alt Theory differs from web chat and other agent tools

Web chat tools such as ChatGPT and Claude handle discussion, file uploads, and tool calls, yet they funnel everything into a single linear thread. Switching models means switching windows, and local files have to be uploaded and downloaded over and over. Alt Theory runs directly against local project folders in one desktop window, where you can switch models at any point, run parallel threads to compare or divide work, and keep prior reasoning usable across sessions.

Like coding-oriented agent tools such as Codex and Claude Code, Alt Theory works directly on local files, runs scripts, and calls external tools. Where it differs is its focus beyond software engineering: on top of the underlying agent loop, it adds system instructions, roles, knowledge bases, and skills geared toward research, paired with an interface designed for reading, annotating, comparing, and long-term accumulation. Most of the time you only look at the thread in front of you; surrounding lists and panels recede into the background when not needed.

If you have already started work in Codex, Claude Code, Antigravity, OpenCode, or another supported tool, you can import those conversations directly into Alt Theory and continue from there.

## Who this is for, and how the docs are organized

Alt Theory began for students and researchers in the social sciences—for formulating questions, working through theory and method, organizing literature, analyzing data, writing, and responding to peer review. The same structure fits any knowledge work that draws on large bodies of material and relies on iterative judgment.

The documentation is arranged into four sections by purpose:

- **Getting Started**: what the app is for, how to install it and connect a model, and how to run your first working session.
- **User Guide**: how to combine multi-thread work, project folders, prompts and skills, cross-session continuity, and habits for managing comprehension debt in real research.
- **Features**: button-by-button behavior, settings, and interaction rules organized by feature area.
- **References**: file paths, settings precedence, provider configuration, permission rules, and troubleshooting—meant for deeper setup and for the built-in help skill to consult.

Start with [Download, install, and connect a model](install-and-setup.md) next to get your first model running.
