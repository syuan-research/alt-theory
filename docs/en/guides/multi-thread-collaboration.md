# Multi-thread collaboration: comparison, subagents, and cross-conversation messaging

When a research question is still taking shape, piling discussion, literature lookup, and iterative drafting into a single thread makes it unwieldy fast. Alt Theory treats every conversation as an independent line of work, so you can compare directions, delegate subtasks, and pass results between threads inside one window.

## Why branch and compare instead of repeatedly correcting one thread

Picture the answer you actually need as a region. Any single reply from a model covers only part of that region; the overlap between the two is what you can use.

When you stay inside one conversation and keep pushing back, a common pattern emerges: the model follows your new critique into another useful corner, while quietly undoing a sensible part of its previous answer. Several rounds in, you have been moving the whole time, yet what sits on screen is still just the latest narrow slice.

Changing how you ask, or switching to a model with a different temperament, behaves differently. Models with similar habits tend to cover nearly the same ground and add little to each other. Models with distinct tendencies—or prompts entering from different angles—land on different parts of the region you need. Because every attempt stays intact beside the others, you can combine what works from each instead of losing earlier gains every time you change direction.

![Coverage differences across model tendencies and prompt framings](../assets/model-prompt-overlap.png)

![Branched comparison preserving useful overlap versus in-place correction](../assets/branch-vs-correction.png)

In Alt Theory, running these comparisons takes no window-juggling or re-uploading:

- **Switch models in place**: pick another model below the composer; your draft and conversation history stay intact.
- **Branch for side-by-side comparison**: click the edit pencil on a sent message to revise your framing (or choose **Adjust model or role…** to switch models before resending), or enter `/branch` at the current turn. The original stays as it is while the new branch opens in **Related conversations** in the right pane for side-by-side reading. Reserve the retry icon for cases where you want to replace the latest reply in place.
- **Pick thinking effort to match the task**: everyday discussion, framing, and prose revision usually work best at Low or Medium thinking effort. Higher effort rarely improves judgment in open-ended research discussion; instead it makes the model agonize over phrasing and write longer replies. Save high thinking effort for tasks with clear constraints and verifiable criteria, such as tricky debugging or programming.

![Switching models, branching to compare, and sending points between conversations](../assets/multi-model-actions.png)

See Models and Coordination in Features for the full breakdown of branches, promoting a branch to the main conversation, and model configuration.

## When to delegate to subagents

You can always branch, rewrite context, and switch models by hand, yet once work gets busy, manual coordination is hard to sustain. Subagents handle that division of labor.

In everyday research, subagents do four practical jobs:

- **Independent perspectives and independent review**: when you want genuinely separate angles on a problem, or a draft checked against an explicit writing standard, spawning an independent subagent works better than pressing the main thread harder. An agent that just wrote a passage rarely catches its own flaws; a fresh subagent without that prior baggage reviews against your criteria far more reliably.
- **Parallel progress**: deciding what to do next often requires seeing several things at once—checking notes from an earlier project, searching recent literature, and rerunning a script on the data. Running those sequentially inside one thread keeps you waiting and forces constant topic switching. Splitting them across parallel subagents brings the full picture back together before you decide.
- **Protecting the main conversation's context**: reading a dozen papers, searching the web, or running data-analysis scripts all share one trait: massive inputs and noisy intermediate steps, yielding only a few paragraphs that actually shape your decision. Dumping all of that into the main conversation makes the thread hard to scan later and burns through the context window. Once compaction triggers, the shared understanding you built up degrades. Sending noisy work to subagents keeps the main thread lean and focused on direction and trade-offs.
- **Saving quota**: well-scoped reading, extraction, or routine analysis runs well on lower- or mid-tier models instead of spending your primary model's quota on everything.

Configuring and using subagents in Alt Theory stays lightweight. Rather than splitting into an elaborate catalog of coding personas, subagents use three built-in tiers based on task complexity and how much implicit judgment is required: low, medium, and high. You do not need to configure anything to begin—all three inherit the main conversation's model by default. To save quota or speed up routine work later, assign models to the low and medium tiers under **Settings → Subagents**.

![Low, medium, and high subagent tiers and typical tasks](../assets/subagent-tiers.png)

Delegating requires no special syntax; state what you want in plain language in the main conversation—for example, *"Help me map out the Discussion section structure, and spin up two subagents: one to check the literature folder for method details on spatial perception, and another to rerun Table 2's regression in R and save the output to a file."* The main agent writes the needed context into each subagent's brief. Every subagent is an ordinary conversation: its name and live status appear right in the main thread, and you can click in to read its output or message it directly.

## Messaging between conversations

Once branches and subagents each make progress on their own, the next question is how to bring their findings together without copying and pasting blocks of text by hand.

In Alt Theory, conversations can message each other directly and read each other's contents on demand. Three patterns come up most often:

- **Sending strong points back to the main line**: suppose two models explore the same research design in sibling branches, and the second model's first and third points expose a blind spot in the first. Rather than transcribing them yourself, tell the second thread: *"Your first and third points are solid—send them to the main conversation and ask it to reconsider the overall design with those in mind."* The main thread receives the message and continues from there.
- **Consulting a long-lived specialist conversation**: some threads are worth keeping around—an agent that has thoroughly read a core batch of literature, or a review thread calibrated over several rounds to your exact prose standards. Later in the project, or even in a different project, drag that older conversation from the left rail, right pane, or **Desks** into the current composer (or give the current agent its Session ID). The active agent can then message the specialist directly without re-explaining the background.
- **Handing off prior work**: when an exploratory phase or literature pass finishes and you open a fresh conversation for writing or preparing a talk, drag the earlier conversation into the composer. The new agent can read that thread—including your bookmarks and marks—and pull in only what it needs.

## Keeping the interface calm during parallel work

Running several threads at once can quickly turn into tab clutter and lost focus. Two features keep it manageable:

- **Group active threads in Desks**: place the two or three conversations you are actively switching between into **Desks** at the top of the left rail, much like browser tabs. A few dozen seconds after you enter a conversation, the rest of the list outside Desks dims automatically and returns to full contrast when you hover over it, keeping attention on the work in front of you.
- **Handle quick detours with `/btw`**: when a side question pops up mid-discussion—checking what a statistical term means, or verifying a small detail—type `/btw` to open a temporary side conversation carrying the current context. Close it when you are done: the main thread stays unbroken, and `/btw` threads stay out of the left conversation list by default.

For full details on branch management, subagent permission inheritance, cross-conversation authorization, and the **Related conversations** panel, see [Coordination](../features/coordination.md) and [Models](../features/models.md) in Features.
