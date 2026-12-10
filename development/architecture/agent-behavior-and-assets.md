---
title: Agent behavior and asset architecture
status: current
updated: 2026-09-15
---

# Agent behavior and asset architecture

## 1. Purpose

The current implementation composes agent behavior from inspectable layers,
rather than treating it as one large system prompt or as a synonym for tool
access. This document records that composition; it does not claim that every
underlying implementation boundary is clean or independently modular.

The architecture distinguishes three questions:

1. What infrastructure lets an agent session run?
2. What can the agent do in the current context?
3. What stance and interpretive behavior should guide what it does?

Only the third question is the Alt Theory behavior layer.

## 2. Overall composition

```text
Application infrastructure
  session, continuity, approvals, safety mediation, subagents and communication

Action context
  tools, working folders, readable and writable boundaries, model capabilities

Behavior composition
  harness base
  + application invariants
  + optional Soul
  + optional Role
  + optional Custom Instruction
  + selected knowledge declaration
  + generated current facts
```

The layers are intentionally unequal:

- **Application invariants** define the stable non-Pi behavior that makes an
  agent an Alt Theory agent. They include how the agent relates local progress
  to the wider problem, handles evidence, and avoids both passivity and
  unilateral route selection.
- **Soul** supplies a durable stance toward uncertainty, inquiry, and the
  co-evolution of problem and solution.
- **Role** shapes situated interpretation and expression for a recurring kind
  of relationship or task. It does not create new tools or permissions.
- **Custom Instruction** is an explicit user or experimental intervention. It
  remains conceptually separate because its authority comes from that choice,
  not from the product's default behavior.
- **Knowledge declaration** tells the model what selected body of material is
  available and how to locate it. Knowledge content is not itself a behavior
  layer. An Alt Theory session starts with its selected knowledge base. If the
  selection changes, the next model turn receives a single appended context
  message with the effective library or the disabled state. The earlier turns
  keep their original context. Native Pi omits this Alt Theory update.
- **Generated current facts** describe the actual session: paths, available
  resources, communication relations, and hard constraints. They are generated
  because an asset cannot truthfully know them in advance.

## 3. Authority and interpretation

Prompt order is not sufficient to explain authority. A later layer may make a
role more specific without overruling application invariants; generated safety
facts may constrain every behavioral preference; a Custom Instruction may be
the object of an experiment and therefore intentionally alter the result.

Conflicts should be interpreted by source:

- hard runtime and safety facts constrain action;
- explicit user instructions govern the current task;
- Custom Instruction governs its declared experiment or preference;
- application invariants govern Alt Theory behavior across roles;
- Soul and Role specialize stance and expression without inventing capability.

The current code resolves action capability and behavior separately. Changing
what tools are active must not silently change the agent's values, and changing
Role must not silently broaden filesystem reach.

## 4. Global and current reasoning

Long conversations form a branching problem space. Nodes may be needs, tasks,
methods, or findings; the architecture does not require the model to classify
them. The agent must retain how the current node relates to earlier
commitments, alternative branches, and the wider purpose. It must also
distinguish branches for the present session from useful discoveries worth
preserving for a future session. A compact tree in the application invariant
asset is a cognitive cue for these relationships and horizons, not a required
output template.

The same architecture governs ambiguous conversational moments. When the user
offers a correction or analysis that is not an instruction, a useful response
neither stops at acknowledgement nor treats agreement as authorization. It
moves half a step: at most a small reversible information-gathering action to
ground two or three real next directions, while leaving route selection with
the user.

Situational controls such as future buttons should be interpreted in this
frame. They express a current need inside the existing problem, not a new
identity, permanent mode, or mechanical response macro.

## 5. Runtime and permission

The application has one runtime choice:

```text
Application runtime
├─ Native Pi
└─ Alt Theory
   └─ each session: permission (Read-only | Ask for approval | Full access)
```

### Native Pi

Native Pi is the subtractive form. It retains the application infrastructure,
the conversation's permission,
the Pi harness behavior, full working capability, and explicit Custom
Instruction. It omits Alt Theory application invariants, Soul, Role, and the
Alt knowledge declaration.

The application may still make Alt Theory's bundled skills discoverable. Skill
discovery is not equivalent to injecting Alt Theory behavior, and the user can
turn that scan off.

Bundled skills use `at-` technical names; discovery supplies source-aware
short display names for menus and Steer. Skill choice in Alt Theory sessions
is governed by `skillPrecedenceGuidance`, generated from the existing global
setting: overlap means both skills fit the current task, and an explicit user
request wins. Individual bundled skills do not define a second priority policy.
External same-name loading keeps Pi's first-found behavior; Alt's later
user/project merges remain unchanged. There is no per-name source selector.

### Alt Theory

Alt Theory adds the behavior composition described above. Every Alt Theory
session assembles the same composition — application context, Soul, Role,
skills, and the project's context — whatever its permission. The permission
changes what the agent may do on its own, not its personality: Read-only
removes the shell, asks before every file write or edit, and adds a short
permission note to the prompt (mechanics in
[`workspace-files-and-action-safety.md`](workspace-files-and-action-safety.md#permission)).
The former Understand and Work modes, which also switched the prompt, skills,
and project context, were retired on 2026-09-25.

Switching the application to Native Pi does not rewrite a session's Alt
selections; it makes the Alt behavior inactive, and switching back restores
it.

`/advisor` opens a related conversation with the bundled
`role-advisor` Role (`agent-assets/role-presets/role-advisor.md`, a
placeholder until its content is written); the Role is an ordinary
selection, so the user can change it like any other.

## 6. Role selection for managed subagents

Spawned conversations default to completing their assigned task themselves.
Their Subagent Role prompt permits further `spawn_agent` use only when explicitly
requested by the user or the lead agent. The tool remains available; this is a
behavior instruction, with no new delegation-depth cap or approval mechanism.

`spawn_agent` may name an existing Role independently of its agent execution
preset, model override, and permission. Omitting `role` inherits the
parent conversation's Role. A named Role is validated before the child session
is allocated; an unknown Role returns the shared `not_found` failure envelope
and creates no partial child. A known Role enters the ordinary session-selector
and prompt-assembly path, so the child receives the same Role behavior as a
user-selected conversation rather than a parallel subagent-only prompt path.

Role and agent type remain separate concepts. Role shapes interpretation and
expression; `subagentExecution.agentType` records the execution preset and its
model chain. Selecting one does not redefine the other or create a new Role.

## 7. Persistence and research interpretation

Session records preserve the permission (mode and Full Access) and asset references. Assembly
records preserve enough provenance to interpret which assets and current facts
formed a run. A managed subagent additionally records its execution preset and
model chain separately from those selectors. The application-wide runtime is a
current application setting, not a per-session identity.

Stable concepts belong in this document and in the corresponding agent assets.
Volatile skill catalogs, UI labels, endpoint names, and implementation
procedures belong in code or narrower technical documents. This boundary keeps
the behavior architecture suitable for cumulative research use without making
it a duplicate implementation manual.
