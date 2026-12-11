---
title: 模型与服务商配置
description: models.json、auth.json、settings.json 与 subagents.json 的结构及修改方法，订阅登录与快捷配置支持的服务商清单，思考强度与图片输入能力的判定规则，以及配置后的验证方式。
---

# 模型与服务商配置

权威来源：架构说明见 `development/architecture/provider-model-configuration-and-selection.md`；底层实现代码位于 `alt-theory-app/web-server/config-store.ts`（读写配置）、`provider-auth.ts`（订阅登录）、`thinking-level.ts`（思考强度）和 `subagent-config.ts`（子代理）。前端配置界面位于 `frontend/src/pages/ModelConfigPage.tsx`。

凡是能通过界面「设置 → 模型」完成的操作，建议优先使用界面：界面会自动校验服务商与接口名称、以原子写入方式安全保存文件，并在保存后立即重新加载。下文列出的文件格式说明，主要供界面无法满足需求、或需要手动核对底层配置文件时参考。

## 三种接入方式

### 1. 订阅登录

可在「设置 → 模型 → 添加服务商」中选择，目前支持：OpenRouter、Grok（xAI）、ChatGPT（Codex）、GitHub Copilot、Kimi For Coding。

点击后，应用会尝试将登录链接自动复制到剪贴板，也可以手动复制。将链接贴到浏览器中完成授权。若服务商提供设备码作为备选方式，可以切换到设备码登录。授权凭据保存在 `auth.json` 中。应用未提供 Claude 的订阅登录方式，这是有意设计的限制。完整支持清单以 `web-server/provider-auth.ts` 中的 `PROVIDER_AUTH_NAMES` 为准。

### 2. 快捷配置（使用 API 密钥）

系统内置了常用服务商的预设配置，包括：

- **DeepSeek 官方平台**（`https://api.deepseek.com`）。
- **OpenCode Go**（提供 Chat Completions、Anthropic 兼容、Responses、Gemini 四种接口模式，在列表中各自作为一个独立的服务商预设）。
- **OpenRouter**。

小米 MiMo 的三个预设已在 2026 年 10 月 22 日移除。此前添加过的 `xiaomi-mimo-token-plan-cn`、`xiaomi-mimo-api-cn`、`xiaomi-mimo-api-global` 服务商仍可使用，但它们不提供在线获取模型列表，需要手动添加模型。

完整支持清单以 `ModelConfigPage.tsx` 中的 `PROVIDER_PRESETS` 为准。

这些快捷预设不仅包含接口地址和接口类型，还预置了模型 ID 与必要的接口兼容字段（`compat`）。例如 DeepSeek 旗下的两个模型（`deepseek-flash`、`deepseek-v4-pro`）就带有 `"compat": {"thinkingFormat": "deepseek", "requiresReasoningContentOnAssistantMessages": true}`，如果缺少该字段会导致调用出错。因此，凡是能用快捷配置接入的服务商，请勿手动编写配置；如果确需手动编写，请务必从 `PROVIDER_PRESETS` 中完整复制这些附加字段。此外，预设中的 `keyUrl` 字段记录了前往该服务商申请 API 密钥的网页地址。

### 3. 自定义接入

适用于接入任何兼容主流协议的第三方接口，包括在本机运行的本地模型服务。添加时需从以下四种接口协议类型中任选其一：`openai-completions`（通用性最广）、`openai-responses`、`anthropic-messages`、`google-generative-ai`。

## models.json

文件位置：`<Pi 目录>/models.json`。基本结构如下：

```json
{
  "providers": {
    "<服务商 id>": {
      "baseUrl": "https://…",
      "api": "openai-completions",
      "apiKey": "MY_PROVIDER_API_KEY",
      "models": [
        {
          "id": "<模型 id>",
          "reasoning": true,
          "input": ["text", "image"],
          "contextWindow": 200000,
          "maxTokens": 8192,
          "thinkingLevels": ["low", "medium", "high"]
        }
      ]
    }
  }
}
```

- `apiKey`：如果在此处填写环境变量名称（如示例中的 `MY_PROVIDER_API_KEY`），Pi 会在运行时自动从系统环境变量中读取实际密钥。如果在图形界面中直接填入明文密钥，密钥会被安全转存至 `auth.json`，不会保留在 `models.json` 中。此处不支持填写 `!命令` 形式的动态脚本。
- `models`：最终生效的模型列表以用户保存的内容为准。界面上的「获取模型列表」按钮仅用于拉取候选模型供勾选，不会自动覆盖用户已保存的模型列表。
- `input`：可填 `["text"]` 或 `["text", "image"]`，用于声明该模型是否支持接收图片。当系统无法确定模型是否支持图片时，默认不会拦截图片发送。若需核实某个模型是否支持图片输入，请按照帮助技能 `references/model-image-procedure.md` 中的流程查阅服务商当前的官方文档，不要仅凭模型名称自行推断。
- `compat`：接口兼容字段，用于告知 Pi 该服务商在返回思考过程内容等细节上与标准协议存在哪些差异。使用快捷配置时由预设自动写入；自定义服务商通常无需填写。
- `thinkingLevels`：用于手动指定或纠正该模型可选的思考强度档位。在界面保存配置时，应用会尽可能补全缺失的 `reasoning` 和 `thinkingLevelMap`。可选档位的解析顺序见「设置与优先顺序」。
- 在模型编辑区勾选「没有思考强度档位」，会写入 `reasoning: true` 和 `thinkingLevels: []`。如果应用知道该模型的思考开关格式，界面会提供开关；否则请求会省略思考参数，由服务商决定默认行为。
- 不含敏感密钥的配置示例，可参考资源目录下的 `agent-assets/models.example.json`。

## auth.json

文件位置：`<Pi 目录>/auth.json`，用于集中保存 API 明文密钥和订阅登录的授权凭据。

请勿读取该文件的内容并展示给用户，也不要手动编辑该文件。如果需要重新授权登录，请使用「设置 → 模型」中对应服务商下的「重新连接」按钮；如果需要更换 API 密钥，请直接打开该服务商的编辑区域进行修改。

当订阅登录的凭据过期或自动刷新失败时，该服务商在界面上会显示为不可用状态，但已有的服务商与模型配置不会被删除。

## settings.json（Pi）

文件位置：`<Pi 目录>/settings.json`。其中与模型选择直接相关的三个键为：`defaultProvider`、`defaultModel` 和 `defaultThinkingLevel`。当用户在「设置 → 模型」页面顶部选择全局默认模型时，所选结果就会写入此处。

如果默认模型所指向的服务商缺少可用凭据，或者该模型已从列表中被删除，应用会自动将默认模型改指到当前第一个可用的模型；如果系统中没有任何一个可用模型，则会清空默认值。此时应用依然可以正常打开，只是暂时无法发送对话消息。

## 每个对话的模型设置

用户在单个对话输入框下方专门选择的模型，保存在该对话 `<数据目录>/sessions/<Session ID>/records/session.json` 文件的 `modelOverride` 字段中：

```json
{ "modelOverride": { "provider": "<服务商 id>", "modelId": "<模型 id>", "thinkingLevel": "high" } }
```

其中的 `thinkingLevel` 字段仅在用户明确手动选择过思考强度时才会出现。如果在模型生成回复的过程中途切换模型，新模型将在当前这一轮回复结束或被手动停止后正式生效。

分支、BTW 和子代理在创建时会继承父对话当时的模型选择，创建完成之后则各自独立，互不影响。

## subagents.json

文件位置：`<数据目录>/subagents.json`。当该文件不存在时，系统使用以下内置默认配置：

```json
{
  "schemaVersion": 1,
  "defaultAgent": "general-medium",
  "agents": [
    { "id": "general-medium", "model": "inherit:medium", "fallbackModels": [] },
    { "id": "general-low", "model": "inherit:low", "fallbackModels": [] },
    { "id": "general-high", "model": "inherit:high", "fallbackModels": [] }
  ]
}
```

- 三个内置档位（`general-medium`、`general-low`、`general-high`）必须始终保留在列表中。用户可以在此基础上添加自定义档位：自定义档位的 `id` 仅允许使用小写字母、数字、`-` 和 `_`，并且需要编写 `description` 字段，向主代理说明在什么场景下应该调用该档位。内置档位若未填写 `description`，则会使用系统内置的默认说明。
- `model` 与 `fallbackModels` 均采用标准模型引用格式（详见「设置与优先顺序」一页）。当首选模型不可用时，系统会按 `fallbackModels` 列表中的先后顺序依次尝试切换备用模型。
- 如果该文件的格式存在任何一处不合规，整份文件都会被判定作废，应用将回退到内置的三个默认档位并给出警告。手动修改文件后，建议前往「设置 → 子代理」页面，确认界面是否已正常加载并显示您的自定义配置。
- 应用每次派出子代理时都会重新读取该文件，因此修改保存后，对随后派出的子代理会立即生效。

## 图片生成

用 ChatGPT 订阅（OAuth）登录后，代理获得 `imagegen` 工具，可以生成或修改图片并保存为 PNG 文件。该工具仅在对应的订阅登录有效时出现。它写入文件的路径与其他写入一样走权限审批；引用已有图片作为生成素材时，读取路径同样受审批约束。

## 怎样验证配置已生效

- 点击「设置 → 模型」中对应服务商卡片上的「测试连接」按钮，确认连接成功。
- 新建一个对话，确认在输入框下方的模型标签中能够找到并选中该模型，且发送一句话后能正常收到回复。
- 验证思考强度：点开模型标签菜单，里面列出的思考强度档位即为应用最终认定的可用档位。
- 手动修改 `models.json` 或 `settings.json` 后，可重新打开「设置 → 模型」页面查看新配置是否已被正确读取；对于修改前就已经打开的旧对话，需要重新打开该对话后才会应用新的配置。

## 本文未涵盖的内容

- 各个服务商在线获取模型列表的具体接口实现细节（例如 OpenCode Go 的接口分流逻辑、Codex 的账号参数传递等）：详见架构文档 §3「Provider fetch」。
- `models.dev` 本地离线快照的更新脚本与方式：详见 `scripts/refresh-models-dev-snapshot.ts`。
- 推荐模型与智能审批建议模型的具体清单：保存在 `agent-assets/model-presets/recommended-models.json` 与 `reviewer-models.json` 中，文件内带有更新日期。由于模型推荐信息容易随时间过时，在回答用户「用哪个模型好」这类问题时，请一并说明清单上的标注日期。
- 运行过程中的模型切换底层链路，以及子代理触发备用模型自动切换的内部机制：详见架构文档 §5、§6。
