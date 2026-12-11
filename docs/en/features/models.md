# Models

Large language models differ widely in ability and temperament: some are rigorous and thorough but never proactively branch out; some write beautifully but tend to echo whatever you say.

With a single fixed model, many obstacles come from the model's own temperament, and prompt-tweaking rarely removes them. Alt Theory connects models from several providers at once: you can switch at any time within a conversation, and put the same question to different models side by side.

## Connecting models

Under Settings → Models, click "Add provider"; three ways to connect:

- **Subscription sign-in**: OpenRouter, Grok, ChatGPT (Codex), GitHub Copilot, and Kimi For Coding — sign in and authorize in the browser (Claude subscription sign-in is not offered).
- **Quick setup**: connect with an API key to the DeepSeek platform, OpenCode Go (four API modes), or OpenRouter. The note beside quick setup carries the October 2026 everyday advice: ChatGPT Sol 6.1 or later at Low or Medium effort; OpenCode Go and OpenRouter offer more model choices.
- **Custom**: any other provider with a compatible API (including model services running locally). Pick the API type (most common is `openai-completions`), enter the base URL and key.

After configuring, "Fetch model list" pulls the provider's models for you to pick, and "Test connection" checks the key. The saved model list is entirely yours; fetching only proposes candidates and never overwrites what you have.

With no usable model configured, the app still opens and browses — you just cannot send messages yet. The models page offers "Let a chatbot write the config": copy the prompt there and hand it to a web chatbot or a local Agent tool to finish the setup with you.

## Default model and per-conversation model

At the top of the models page you set the global default model and thinking effort; every new conversation starts from it.

Within a conversation, each one can switch models: click the model chip under the composer to see the current provider's models first (with a quick text filter). The thinking-effort menu lists only the levels the model actually supports. Some models think on and off with no effort levels; tick "No thinking effort levels" in the model's settings and the menu stops offering efforts for it.

Switching mid-generation takes effect from the next reply; your draft in the composer is untouched.

To compare two models, enter `/branch`, switch models in the branch, and ask again; or edit the last message and choose "Adjust model or role…". Both conversations list under "Related conversations" in the right pane for back-and-forth comparison.

## Models used elsewhere

Four features have their own model choice:

- **Subagents**: Settings → Subagents gives each tier a primary model and fallbacks (see Coordination).
- **Smart approval**: Settings → General → Smart approval reviewer. "Auto" uses the current conversation's model at low effort; you can also pin a model with fallback order. The page lists suggested reviewers and marks which are already configured on this machine.
- **Auto-naming**: Settings → General lets you pin a model for generating titles, or turn auto-naming off.
- **Compaction model**: Settings → General lets you pin a dedicated model for context compaction and import summaries; when unset, the conversation's own model is used.

These jobs suit a fast, lightweight model; the settings page says so.

## Images

When the chosen model supports vision, you can paste images into the conversation or attach them as files.

Whether a model sees images follows its configured input types; a model that cannot read images will say so in its reply when support is unclear.

If you are unsure, just ask Alt in the conversation: the help skill consults the provider's documentation and updates the model configuration.

Signed in with a ChatGPT subscription, Alt can also generate or modify images, saved as PNG files in the working folder. Saving follows the conversation's permission as usual — see Permissions and safety.

## Per-model reminders

For a few models with entrenched bad habits, Alt Theory attaches a short corrective reminder to every turn (currently GPT-5 and GPT-6 series, DeepSeek V4 Flash, and MiniMax 3.1 Flash). The reminder texts are in System prompt.
