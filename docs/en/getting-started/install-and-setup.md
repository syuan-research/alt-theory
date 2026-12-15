# Download, install, and connect a model

Download the app and connect at least one model to get started. You do not need Node.js or any command-line tools installed. Alt Theory itself is free; model usage is billed through whatever provider subscription or API account you connect.

## Step 1: Download and launch

Go to the [Alt Theory Releases page](https://github.com/syuan-research/alt-theory/releases) and download the archive for your operating system.

<details open>
<summary>Windows x64</summary>

1. Extract the entire archive before running anything.
2. Open the extracted folder and launch `AltTheory.exe`.
3. If Windows SmartScreen appears, verify that the package came from the official releases page, then click **More info → Run anyway**.

If extraction fails with a path error, extract to a shorter path such as `D:\Apps\AltTheory`.

</details>

<details>
<summary>macOS (Apple Silicon)</summary>

1. Extract the full `AltTheory` folder inside your Downloads folder.
2. Right-click `Fix-Open.command` inside that folder, choose **Open**, and confirm.
3. Launch `AltTheory.app`. If macOS warns that the developer cannot be verified, open **System Settings → Privacy & Security**, click **Open Anyway**, and confirm.

After the first launch succeeds, you can move the app into `/Applications`.

</details>

## Step 2: Connect a model provider

When you first open the app, a banner above the composer notes that no usable model is configured yet. Click **Open Settings → Models** in that banner, or open **Settings** at the bottom of the left rail and select **Models**.

Click **Add provider**. You can connect either by signing in with an existing account or with an API key—either one is enough to begin.

Account sign-in reuses a subscription you already pay for and takes the fewest steps. API keys bill per use; they feel less familiar at first, yet they make it easier to mix models across providers and often face fewer network restrictions.

![Add provider view in Settings → Models](../assets/settings-models.png)

### Option 1: Sign in with an official account (OAuth)

Under **Sign in with an official account (OAuth)**, pick your provider—for example, **ChatGPT (Codex)**—open or copy the authorization link to sign in through your browser, then return to Alt Theory.

Providers currently supporting account sign-in are OpenRouter, Grok, ChatGPT (Codex), GitHub Copilot, and Kimi For Coding. Claude subscription sign-in is not offered.

### Option 2: Connect with an API key

If your provider appears in the quick-setup list (such as **DeepSeek**, **OpenCode Go**, or **OpenRouter**), select it directly. Otherwise choose **Configure a custom provider** and fill in the base URL and API type from your provider's documentation (most commonly `openai-completions`).

1. Enter your provider's API key.
2. Click **Fetch model list** and check the models you want available.
3. Click **Test connection** to verify the setup, then click **Save provider**.

If you have no working model yet and are unsure how to fill in a provider's parameters, click **Let a chatbot write the config** on the Models page. Paste the prepared prompt from that dialog into any web chatbot you already use, then paste the resulting configuration back into Alt Theory.

## Step 3: Set the default model and thinking effort

In the top-right corner of **Settings → Models**, use **Session default model** to set the default model and thinking effort for new conversations. Inside any conversation, you can still switch the model and thinking effort independently below the composer.

One primary model is enough to start, with Low or Medium thinking effort for everyday discussion and writing. When convenient, adding a second provider with different model habits makes side-by-side comparison much more useful. Auxiliary models for auto-naming, smart approval, and context compaction can wait until you know the app; they live under **Settings → General**.

## Common setup issues

<details open>
<summary>No models appear in the menu after setup</summary>

Return to **Settings → Models** and check that your account shows as connected, or that you clicked **Save provider**. For API-key providers, you need to click **Fetch model list**, check at least one model, and save before it appears in the conversation model menu.

</details>

<details>
<summary>ChatGPT sign-in or connection fails</summary>

First confirm your network can reach ChatGPT normally. If you use a local proxy tool, make sure its rules cover desktop applications and not only the browser. After changing proxy settings, quit and reopen Alt Theory before trying again.

Keep the exact error text when something fails. If the error points to account permissions or quota limits, check your account status directly rather than repeatedly changing network settings.

</details>

<details>
<summary>An error occurs in use, or something behaves unexpectedly</summary>

Open the question-mark menu in the left rail and click **Ask Alt**. That opens a new conversation prefilled with the built-in help skill; describe what you did, what you expected, and paste the error text or a screenshot.

If the active model itself cannot connect, switch to another configured model to ask. If no model is connected yet, sending the same description and error message to a web chatbot you already use works as a fallback.

</details>

For full provider setup details, auxiliary models, and per-model reminders, see [Models](../features/models.md) in Features and [Models and providers](../references/models-and-providers.md) in References.
