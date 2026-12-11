# Coordination

A research problem often needs several directions pushed at once. Try a different phrasing of the question, chase a side issue that only appeared mid-way, have one agent read the literature while another runs the data, or ask an agent familiar with your writing style to review a draft.

In Alt Theory, every "conversation" can be such an agent, advancing one direction of the work, like a team. Conversations can also read each other's content and exchange messages.

This leaves the main conversation free for higher-level work: discussing the overall approach, or steering the paper as new results come in. Execution details stay in their own conversations and never crowd the main conversation's context.

## Branches

When you want to try another direction from where you are, there are two ways to create a branch, and the original conversation is preserved either way:

- **Type the command**: enter `/branch` in the conversation to start a new one from the current point and explore the other direction.
- **Edit a past message**: modify any sent message and send it again; this also produces a new branch. The original conversation stays as it was, and the edited version runs independently beside it. While editing, choose "Adjust model or role…" to switch model or role before sending.

You can edit messages or create branches at any time, even while a reply is still being generated.

A branch and its original can each continue, be compared, or be deleted; deleting one never affects the others. When a branch becomes the main line you actually want to follow, choose "Make this the main conversation" from the conversation menu, and it takes the original's place in the left list; you can switch back at any time.

Branches are ideal for comparison. Rephrase the same question, or try a different model, or take the same reviewer comment and attempt "a strictly local fix" and "a revision that also adjusts the surrounding parts" in parallel.

## BTW side conversations

Enter `/btw` to open a temporary side branch carrying the current context, handy for a quick question (explaining a term, checking a detail) after which the main line continues as before.

BTW conversations do not enter the left conversation list by default. To keep one long-term, choose "Show in conversation list" from its menu.

## Subagents

You can tell Alt directly in the conversation to hand part of the work to a subagent — "open two subagents, one to find the last five years of empirical work on this topic, one to rerun Table 3's analysis in R" — and Alt also dispatches subagents on its own when it judges it appropriate. Several subagents can run at the same time.

Every subagent is itself an ordinary conversation. Once spawned, its name and running status appear directly in the main conversation's messages; click the name to open its conversation. It also appears in "Related conversations" in the right pane, where you can watch what it is doing and message it directly to follow up. Choose "Show in conversation list" from its menu and it becomes an independent conversation in the left list, easy to return to later.

Subagents have three built-in tiers, divided by the depth of judgment the task needs:

- **general-low**: for work executed against clear criteria or producing independent candidates. Editing text, summarizing material, answering knowledge questions, brainstorming, data analysis, and information exploration.
- **general-medium** (default): for work that requires weighing trade-offs against the task's overall goal while executing.
- **general-high**: for hard, complex judgments — structural decisions, deep root-cause analysis, strategy planning.

Alt picks the tier by the judgment the whole task needs, and tends to reuse an existing subagent for similar work.

By default all three tiers use the main conversation's model, with thinking effort at low, medium, and high respectively. Under Settings → Subagents you can give each tier its own model, an ordered fallback list (the next model is used automatically when the previous one is unavailable), and you can add custom tiers with a description of when to use them.

On permissions and roles:

- **Permission inheritance**: a subagent starts with the main conversation's permission but never inherits Full access. When the main conversation is on Full access or smart approval, new subagents start at smart approval. Changing the main conversation's permission afterwards does not affect existing subagents.
- **Levels of derivation**: subagents finish their own work by default; they spawn further levels only when you or the lead agent explicitly ask.
- **Role assignment**: a subagent can be given a role when spawned (for example your own copy-review role); by default it follows the main conversation's role.

## Messaging between conversations

Every conversation has a Session ID; choose "Copy Session ID" from the conversation row's menu to get it. Give it to an agent in another conversation and the two can talk directly.

The first contact needs your approval; subagents spawned by the current conversation do not. Agents can also watch and wait for the progress of the conversations they can reach.

This lets specialized agents be kept and reused. An agent that has read a batch of literature thoroughly, or one that reviews writing style to your standard, can be messaged by you or the main conversation at any time, across stages and projects. Agents exploring in parallel can supplement and follow up with each other the same way.

A typical use: when two conversations (say two different models) have each given an answer and both have merit, tell one of them — "your points one and three are sound; send them to conversation [Session ID] and ask it to combine them into broader principles and new options."

Besides the Session ID, you can also drag a conversation from the left list or the right pane into the composer; it becomes a conversation reference the receiving side can use for handoff or consultation.

Alt Theory also exposes a local interface that other Agent tools on your computer can use to create and drive these conversations; see the reference documentation.

## Reading other conversations

Agents can read and search other conversations, including early content that was already compacted. Choose "Copy reference" on a message to get a `conversation:<Session ID>#<location>` marker; paste it into another conversation and the agent can jump straight to that spot. You can also write a conversation's Session ID into the conversation and ask the agent to read it.

Reading another conversation needs authorization: writing the target's Session ID yourself in the current conversation counts as granted; under Full access no extra question is asked; under Read-only every read is asked about.

While reading, the agent can see the bookmarks and marks you added in that conversation, and can also save a passage of it as a Markdown file in the working folder.

## Advisor conversations (/advisor)

Enter `/advisor` in an existing conversation to open an advisor conversation beside it; the command can be followed by a sentence saying what you want the advisor to focus on. Starting from the original conversation, the advisor reads the original and its whole conversation family, and discusses with you on the side. What comes out of the discussion is yours to bring back to the original.

The advisor defaults to the built-in `advisor` role, and you can switch it like any other role.

## Related conversations in the right pane

"Related conversations" in the right pane lists the current conversation's whole family: branches, BTW conversations, and subagents. Titles carry a numbered prefix — `br1` for a branch, `sa1` for a subagent. The list sorts by recent activity, creation order, or name, and can filter to conversations that are running.

Click open a running conversation and you see its output as it streams. Running, finished-unread, and needs-your-attention conversations carry the same status marks in the right pane and the left list.
