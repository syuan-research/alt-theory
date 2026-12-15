# Comprehension debt

Working with AI agents speeds many things up. Scripts run in minutes, literature reviews reach a draft fast, and parallel subagents return several reports at once. Spend enough time working this way, however, and a familiar feeling creeps in: the material looks clean and fluent, yet if someone presses you on why a method was chosen or what assumptions hold up a conclusion, you are not actually sure.

Two related findings from recent research on AI-assisted writing and engineering name this problem clearly. In 2025, Nataliya Kosmyna and colleagues at the MIT Media Lab (*Your Brain on ChatGPT*) recorded EEG during writing tasks and found that sustained reliance on LLMs lowered brain engagement, memory retention, and writers' sense of ownership over their text. They called this long-term erosion traded for short-term ease **cognitive debt**.

In early 2026, work from Anthropic—Judy Hanwen Shen and Alex Tamkin's controlled study on how AI affects skill formation, alongside engineer Addy Osmani's discussion of keeping critical thinking intact in the agent era—traced the same issue in software and knowledge work. Tasks move quickly and outputs look polished, yet participants perform worse afterward when asked to understand or debug what was built. The widening gap between what the system has produced and what the human actually understands is **comprehension debt**.

When a script throws an error or a regression fails to converge, the breakdown is obvious right away. Comprehension debt hides behind smooth outputs. Progress looks impressive in the short run; the bill arrives all at once when the direction has to pivot, a reviewer probes the details, or an assumption fails deep inside the work.

Parallel multi-agent work sharpens that contrast. Running several agents at once removes waiting time, while multiplying the volume of material you have not digested yet. If you only check whether the surface reads smoothly, you quietly hand away judgments that only the researcher should own.

## The human side and the agent side

Comprehension debt is not purely human laziness. Looking at real research workflows, more than half comes from the human side, and a sizable share—roughly forty percent—comes from the agent itself.

On the human side, the hardest failure to notice is not knowing where your own blind spots sit. You may not realize your initial framing left out half the territory, or how wide the problem's real boundary is. Because a model explains one local patch with clarity and confidence, it is easy to mistake that well-lit patch for the full landscape while the surrounding terrain stays in fog.

When working with an unfamiliar method, subfield, or technique, you are still learning how to judge quality in the first place. If an agent moves fast and outputs narrowly—handing over conclusions without showing the evidence, reasoning, or exact steps taken—you have little chance of understanding the work, let alone verifying whether it is right.

The agent side is just as real. An agent can easily miss nuances in what you asked for, dropping unspoken soft constraints and the goal you actually care about. Even more common is the "blind men and the elephant" pattern: after reading one or two snippets or a single sentence from you, the agent locks onto an interpretation and runs straight ahead without suspending judgment first.

An experienced qualitative researcher reading interview transcripts starts with a provisional hunch, revises the codebook after each new batch of passages, and restructures the framework when new evidence refuses to fit. Most models rarely work that way. Touch the tail and they write an entire report about a rope; touch an ear and they build a framework around a fan. When the agent itself has not grasped the whole picture, its recommendations and outputs steadily pull you off course.

## Reducing comprehension debt on the agent side

Alt Theory builds epistemological reminders into its system prompt and bundled skills—reminding the agent that it sees only local slices, that finding no literature does not mean nothing exists, and that conflicting evidence calls for stating assumptions before acting. Even so, models differ dramatically in capability and carry strong ingrained habits; prompts alone only take you partway.

**The single most important step is choosing the right model when you need to think a problem through.** "Right" here does not mean the highest benchmark score. Four qualities matter far more:

- **Ability to suspend judgment**: it does not jump to a verdict from the first piece of evidence, and it revises prior conclusions when new facts arrive instead of forcing new evidence into an old frame.
- **Genuine comprehension**: it picks up nuances, unspoken constraints, and the broader objective rather than executing literal wording mechanically.
- **Neither hiding behind disclaimers nor flattering blindly**: it does not bury real judgment under hypothetical risks and bureaucratic caveats, and it does not cheerlead your premise in ways that seal your blind spots tighter.
- **Readable, transparent output**: it lays out the reasoning and basis for a choice—why this route, what assumptions it rests on, and how it connects to your goal—instead of tossing out bare conclusions or jargon.

Once the model fits the job, pairing it with the **Steer** bar and bundled skills works noticeably better:

- When direction is still unsettled, use `adaptive-aligning` so the model lays out its assumptions and uncertainties before acting.
- After a dozen turns when things feel slightly off-track, use `show-working-understanding` to have it put on the table what it thinks your goal is and which links are still guesses.
- When it has clearly misread you, use `clear-misunderstanding` so it stops defending its previous reply, realigns first, and moves only half a step forward.

If you have your own recurring probing questions, save them as custom prompts and pin them to **Steer** for quick reuse.

## Reducing and repaying comprehension debt on the human side

On the human side, the most consequential step happens outside the chat.

When a project's direction, method, feasibility, and workload collide, resist handing all the raw material straight to an agent to synthesize a compromise for you. Spend time working through those constraints and trade-offs yourself first—in rough notes or by talking them out into a voice memo—then take that thinking into the conversation to stress-test, and digest the result yourself afterward. Only after walking through that loop yourself, knowing why you chose this path and what you gave up, can you spot when an agent's next suggestion is wrong or quietly pulls your study off course.

Reading literature works the same way. Agents are well suited to wide retrieval and initial screening, yet once you locate the handful of core papers that anchor your theoretical frame or methodology, read the originals yourself. The judgment and ideas you form from reading directly are not the same thing as a model's averaged-out summary.

During close revision, key passages are also worth drafting yourself—or marking up with dense inline annotations—so the substance and tone are settled before handing the surrounding cleanup to an agent. When you are short on ideas for a section, ask the agent for several distinct angles so you choose among them rather than letting it decide for you. Once you hand off a task after losing your own grip on where things stand, the agent fills in the blanks on its own terms, drifting off direction and wasting both of your time.

On top of those habits, four workflows in Alt Theory lower the friction of inspecting evidence, questioning reasoning, and digesting results:

- **Screen with the knowledge-base skill, then read core papers yourself**: facing dozens of papers, reading every one cover to cover is rarely feasible, while relying solely on agent paraphrases piles up comprehension debt. Alt Theory's built-in `knowledge-base` skill distills papers into human-readable Markdown summaries that preserve substantive findings, method details, and boundary conditions—open text for you to read, rather than an opaque retrieval index. You can scan those summaries quickly, let an agent narrow the field, and invest your own reading time in the few papers that truly matter.
- **Use interactive HTML and diagrams to make complex relationships visible**: dense statistical outputs, multi-option comparisons, and long processes are hard to absorb as walls of prose. Ask the agent to generate an HTML page with charts, structural diagrams, or interactive views that opens directly in the right pane, or add clarifying diagrams inside the reply so scattered pieces and their relationships sit in one view.
- **Question and challenge immediately in `/btw`**: when a method, term, or claim feels shaky, do not gloss past it to protect momentum. Type `/btw` to open a side conversation carrying the current context and press on what assumptions the approach depends on, what breaks if they fail, and what alternative explanations exist. If the main model's explanation still feels thin, switch models inside `/btw` to one that explains more clearly.
- **Save hard-won explanations and decisions in Bookmarks**: once you have spent effort working through a statistical method or a key trade-off, mark it into **Bookmarks** in the right pane with a short note. Weeks later—or in a future project facing the same question—pull it back up instead of paying the same debt twice.

## Where tools stop

Current AI agents cannot reliably judge when to pause and tell you to read something yourself before going further. Even when explicitly told to warn you, they interrupt when you do not need it and plow straight ahead right when they should have stopped.

What Alt Theory can do is lower the friction of stopping to check the evidence, comparing alternatives, filtering down to core material, and reading with your own eyes—so thinking does not get derailed by clerical overhead. Deciding when to slow down and truly understand the work still rests with you.
