import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { EXTERNAL_AI_SETUP } from "./externalAiSetup";
import { PRODUCT_TIPS } from "./productTips";
import zhHans from "../i18n/zh-Hans";
import zhHant from "../i18n/zh-Hant-HK";

test("external-AI setup prompts stay well-formed and reference bundled docs", () => {
  const root = process.cwd();
  // App-internal invariants stay hard.
  assert.ok(EXTERNAL_AI_SETUP.en.chatPrompt.includes("API key"));
  assert.ok(EXTERNAL_AI_SETUP.en.agentPrompt.includes("models.json"));
  assert.ok(EXTERNAL_AI_SETUP["zh-Hans"].chatPrompt.includes("AI 服务商"));
  assert.ok(EXTERNAL_AI_SETUP["zh-Hans"].agentPrompt.includes("models.json"));
  assert.ok(EXTERNAL_AI_SETUP["zh-Hant-HK"].chatPrompt.includes("AI 服務商"));
  assert.ok(EXTERNAL_AI_SETUP["zh-Hant-HK"].agentPrompt.includes("models.json"));
  assert.ok(EXTERNAL_AI_SETUP["zh-Hant-HK"].safety.length > 10);

  // The injected path suffix must name docs files that actually ship.
  // Forward slashes: the server root is platform-native, and Windows agents
  // accept / fine — backslashes would break on macOS/Linux.
  const expected: Array<[keyof typeof EXTERNAL_AI_SETUP, string]> = [
    ["en", "/en/references/models-and-providers.md"],
    ["zh-Hans", "/zh-Hans/references/models-and-providers.md"],
    ["zh-Hant-HK", "/zh-Hans/references/models-and-providers.md"],
  ];
  for (const [lang, suffix] of expected) {
    assert.ok(
      EXTERNAL_AI_SETUP[lang].agentDocsLine.endsWith(suffix),
      `${lang} agentDocsLine should end with ${suffix}`,
    );
    const rel = suffix.replace(/^\//, "");
    assert.ok(
      existsSync(resolve(root, "docs", rel)),
      `bundled doc referenced by ${lang} externalAiSetup is missing: docs/${rel}`,
    );
  }
});

test("every shipped run tip has stable id and all three locale texts", () => {
  assert.equal(new Set(PRODUCT_TIPS.map((tip) => tip.id)).size, PRODUCT_TIPS.length);
  for (const tip of PRODUCT_TIPS) {
    assert.ok(tip.text);
    assert.ok(zhHans[tip.text]);
    assert.ok(zhHant[tip.text]);
    assert.notEqual(zhHans[tip.text], tip.text);
    assert.notEqual(zhHant[tip.text], tip.text);
  }
});
