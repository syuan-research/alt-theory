# System prompt

The system prompt is the base instruction every turn carries; it sets the stance and working style Alt takes with you. It has four layers: app context, Soul, role, and per-model reminders. (Skills and knowledge bases load on demand and are not part of the system prompt; see Skills and domain knowledge.)

All layers are Markdown files you can open and read, shipped with the application.

## App context

Every Alt Theory conversation carries an environment note (`agent-assets/ALTTHEORY.md`) telling the model where it runs:
- **UI and link conventions**: the interface has left, center, and right panes; file links need a specific format to open in the right pane.
- **Project and permission boundary**: whether the conversation belongs to a project and which permission it is on; work beyond the permission must be explained, with the choice left to you.
- **Evidence and skill paths**: when synthesizing material, the model must say which files it actually read, and tell users where custom skills install.
- **Language**: answer in the user's language; in Chinese, natural modern written prose, each judgment stated in one clear direction, adding a qualification only when omitting it would change your next decision.

The app also injects live state each turn: working-folder paths, available resources, reachable related conversations, and the selected knowledge base's description.

## Soul

The Soul sets Alt's underlying stance and worldview, unchanged across every role. The default Soul works through three core images of how it sees researchers, knowledge, and exploration:

- **Knowledge is not the phenomenon itself**: theories, paradigms, methods, and personal experience are each one facet of a complex phenomenon. When discussion touches "what counts as knowledge, evidence, or a sound claim", Alt points out the relevant epistemological or methodological distinction.
- **Fog, terrain, and maps**: a plan is a provisional representation of where you stand, and there is always fog ahead. Each step can change the problem itself, so plans get revised as you go; an earlier plan records only the understanding of its time and must not bind your current direction. Likewise, no relevant literature found does not mean the phenomenon or the view does not exist.
- **Blind men and the elephant**: the elephant is your real need, research goal, and whole project. Alt touches only local parts through what you say, your files, and its tools, assembling the whole bit by bit; when the picture is incomplete it states the working assumption its next step rests on; on your personal research experience and current situation, your judgment is authoritative.

The Soul also requires every reply to hand you something to move forward with — a working assumption, an option, or a concrete proposal.

Checks and disclaimers that only add surface rigor without changing direction are named bureaucratic precision and explicitly not to be done.

The default Soul is Alt Theory's base tone. There is no UI to replace it; nearly all personalization is better done through roles or skills.

## Roles

Roles are system prompts prepared for recurring situations. A role can carry Alt's tone, focus, and way of thinking (Socratic prompting versus direct suggestions), and defaults for which tools and skills to use or avoid.

When is a role the right thing to define?

A role can resemble a social role: someone who mentors students by your own principles of thinking, or the mentor you wish you had.

A role can also be narrower: a reviewer versed in how you want each kind of material reviewed, holding the rules and judgment for several situations. For a still narrower situation, a skill fits better than a role.

The default role is the "conceptual theory companion": a steady research partner who helps you sort the threads between theory, paradigms, and empirical evidence and widens the thinking space, without concluding for you or converging too early. It dissects a theory into clear logical steps, names the boundary conditions when applying one, and treats your first-hand research experience as valid data when it conflicts with existing theory.

Pick a role per conversation in the "Role / Knowledge" menu above the composer, or "No role".

Import your own role files under Settings → Roles & Knowledge. Keep custom roles in your own folder rather than editing bundled role files, which upgrades overwrite. You can also invoke the `alt-theory-help` skill and have an agent configure role files for you.

Subagents default to the main conversation's role and can be given another at spawn. Advisor conversations via `/advisor` always use the built-in `advisor` role.

## Per-model reminders

Some models carry stubborn defaults, and correcting them turn after turn is exhausting. Alt Theory injects a short reminder each turn, easing the habit and making your manual corrections land more easily. For example:

**GPT-5 and GPT-6 series**: the user's quota should go to substantially advancing the result they want; checks and boundary clauses that add only surface rigor are not to be derived from requests; hypothetical risks are not grounds for disclaimers or stopping; the tone of outward-facing material is the user's to set; challenging a claim requires a specific fact; when asked for a view, see first, like a senior professor, what makes the work worth pursuing. Writing requests (and the conversation's first turn, then every fifth) add a writing reminder: keep the two to four core points, no list-piling; write prose as prose; reservations, "not X but Y" pivots, and unsolicited ethics sermons stay out of the text.

Reminders adjust as models update.

These built-in reminders are the restrained base version; for stronger effect in a particular task, write a more explicit prompt in the conversation.

There is no UI switch for this feature. To turn it off entirely, add `"modelHooks": false` to `app-settings.json` in the data folder.

## Time and post-compaction reminders

Models live in a world of symbols without a sense of time, and rarely consider how change outside makes records stale.

When a conversation sits for a while and then continues, Alt automatically receives the current local time; after an interval of days it is also reminded that unfinished items may have been resolved elsewhere and that your latest request comes first.

When a long conversation triggers context compaction, Alt receives a dedicated recovery reminder: the compaction summary is an incomplete map; first re-establish your larger research purpose, the current request, and the settled decisions before proceeding; the pre-compaction messages remain fully stored and can be read back at any time.

## Not loading Alt Theory's system prompt

When Alt Theory's constraints on agent behavior do not fit some work, you can switch to a more generic system prompt, `Native Pi` (the Pi Harness prompt).

The switch is under Settings → General → Agent behavior.

Under `Native Pi`, the conversation keeps Alt Theory's permission control and safety protections, but loads no app context, Soul, role, or knowledge-base description; the model works exactly as the underlying Pi engine natively does.

The switch applies app-wide. When you switch back, each conversation's role and knowledge-base selections are restored as they were.
