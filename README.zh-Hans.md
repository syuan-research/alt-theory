# Alt Theory

[![Release](https://img.shields.io/github/v/release/syuan-research/alt-theory?include_prereleases&label=Release)](https://github.com/syuan-research/alt-theory/releases)
[![License](https://img.shields.io/badge/License-MIT%20%2B%20CC%20BY%204.0-59636e)](LICENSE.md)
[![Windows x64](https://img.shields.io/badge/Windows-x64-59636e?logo=windows11&logoColor=white)](https://github.com/syuan-research/alt-theory/releases)
[![macOS Apple Silicon](https://img.shields.io/badge/macOS-Apple%20Silicon-59636e?logo=apple&logoColor=white)](https://github.com/syuan-research/alt-theory/releases)

[English](README.md) · **简体中文** · [繁體中文（香港）](README.zh-Hant-HK.md)

> 「效率是把事情做对，有效性是做对的事情。」
> — Peter Drucker

**Alt Theory 是一款面向社会科学研究与严肃知识工作的免费桌面 AI 工作台。**

随着 AI 代理的执行速度越来越快、成文越来越流畅，真正的难点已经不在速度，而在如何把研究者自己的理解和判断留在中心，分清哪些不确定性需要靠证据核实，哪些要随项目阶段持续跟踪，哪些又恰恰是新问题与新理论的起点。

Alt Theory 基于 [Pi 编码代理运行时](https://pi.dev) 构建，可以同时连接多家厂商的模型，直接读写本机项目文件夹中的文献、数据脚本与文稿。在代理能力之外，它内置了面向研究协作的系统原则、可复用的提示词与技能、可供人直接阅读的本地知识库，以及专门为分叉比较、批注改稿和跨周延续设计的桌面界面。

![Alt Theory 主界面](docs/assets/readme/alt-theory-main.png)

## 解决哪些实际问题

Alt Theory 针对的是研究者长期使用 AI 时反复碰到的几处瓶颈：

- **单一模型容易过早收敛**：守着一个模型讨论，开放性问题很快会被收窄成一个单薄结论。在 Alt Theory 中，可以随时切换模型、把原消息编辑成对照版本并列运行、分叉探索多条路线，或者用 `/btw` 单独追问支线问题而不打断主线。
- **聊天与本地文件脱节**：不必在网页中反复上传文件、下载结果和重述背景。应用直接面向本机项目文件夹工作，右栏集中了文件树、多页签阅读器、交互式 HTML 与 CSV/TSV 表格预览，支持在 Markdown 草稿中直接写行内括号批注后交由代理修改。
- **隐含约束容易丢失，上下文越聊越偏**：通过内置原则（Soul）、整场常驻的「角色」、按需加载的「技能」以及输入框上方的「引导」栏，先对齐目标和假设再推进，减少模型照着字面意思一路跑偏的情况。
- **压缩之后或隔周回来容易从头开始**：把高噪音的文献检索和脚本运行分派给子代理，推迟主对话触发上下文压缩。压缩前的原始消息可随时回读，「收藏夹」留住关键解释与取舍，「产物中心」跨项目汇总计划与过程记录，新开对话也能迅速衔接原有脉络。
- **防范理解债**：产出越快、汇报越窄，人越容易说不清结论背后的依据与前提。Alt Theory 降低了核对证据、用可读文献总结筛选核心原文以及在 `/btw` 中随时质疑追问的门槛。

## 核心能力

### 多线探索与多模型配合

| 功能 | 用途 |
|---|---|
| **编辑并比较 / 分叉** | 保留原有回复不动，换一种提问角度或换一个模型并列对照 |
| **子代理（低 / 中 / 高三档）** | 独立审稿、并行查资料或运行 R/Python 脚本，不占满主对话上下文 |
| **跨对话交流与拖入** | 把另一条对话中有价值的要点送回主线、交接前序工作，或把专职对话拖进当前输入框请教 |
| **工作位与 `/btw`** | 把正在推进的几条对话留在左栏顶部，其余列表自动变淡，临时插曲在旁侧解决不占列表 |

![切换模型、分叉比较与跨对话交流流程](docs/zh-Hans/assets/multi-model-actions.png)

### 项目文件、右栏工作区与可见权限

- **命名项目与全局文件夹**：每个项目绑定一个主文件夹与若干配套文件夹。跨项目资料可在「全局文件夹」中按需设为「仅产物中心索引」、「对话只读」或「对话可读写」。
- **右栏工作区**：集中管理「文件」、「打开的文件」多页签、按代理归类的「更改」、「相关对话」与「收藏夹」。你在右栏亲自编辑任意文本文件，不受代理侧权限边界限制。
- **四档权限与删除保护**：输入框旁可随时切换「只读」、「需要确认」、「智能审批」（默认）与「完全访问」，并对主目录、桌面、文档及项目根目录等关键路径提供程序级删除保护。

### 固定常用做法：提示词、技能、角色与知识库

- **常用提示词与引导栏**：从任意已发消息、收藏夹条目或右栏 `.md` 文件点击「存为提示词」（也可请 Alt 精简为通用版本），或直接将 `.md` / `.txt` 文件拖到输入框上方的单行或两行「引导」栏，点击即可原样随本轮消息发出。
- **内置与个人技能**：内置面向研究协作、对齐与写作的技能（`adaptive-aligning`、`show-working-understanding`、`clear-misunderstanding`、`adaptive-planning`、`readable-prose`、`academic-writing`、`prompt-and-skill-writing`、`knowledge-base`、`doc-convert`、`alt-theory-help` 等）。支持只读扫描本机其他工具的技能目录，并在设置页右侧直接查看和编辑个人技能。
- **角色（Role）**：当整条对话都需要保持统一的互动立场、输出解释习惯或默认技能搭配时，可按对话选用或自定义角色。
- **可读的本地知识库**：通过内置的 `knowledge-base` 技能，将论文整理为保留核心发现、方法细节、省略说明与原文链接的 Markdown 总结（篇幅约压缩至原文八分之一），存放在便于分享的普通文件夹中。

### 跨天积累与跨工具延续

- **产物中心**：集中查看按项目分组的「计划与过程记录」（汇总 `.md` / `.txt` 计划、路线图、复盘与重构记录，支持自定义匹配规则与让代理协助编写规则）和全部「对话文件」，点选即可在右侧展开预览与编辑。
- **收藏夹与阅读标注**：收藏关键消息或划选文字添加备注和多选标签，可直接把单条或整组收藏拖进新对话引用、汇成附有原文链接的 Markdown 笔记，或让代理以低上下文开销直接读取。
- **跨工具导入**：支持从 Codex、Claude Code、Antigravity、OpenCode、MiniMax Code、Pi Coding Agent、Grok Build 与 DeepSeek Harness 只读导入已有对话，包括受支持的历史记录、压缩断点、图片与工具调用记录。

![产物中心的计划与过程记录列表及右侧预览](docs/zh-Hans/assets/assets-center.png)

## 适用人群

Alt Theory 首先面向社会科学领域的学生与研究者，覆盖选题构思、理论与方法讨论、文献整理、R/Python 数据分析、文稿修改和审稿回复，同样适用于需要结合大量材料并反复判断的其他知识工作。

不需要具备 Agent 工具经验。如果初期只想围绕问题讨论和做记录，把权限设为「只读」即可。熟悉 Agent 工具的用户可以直接接入现有项目目录、扫描本机技能文件夹，并导入其他工具中尚未结束的对话继续推进。

## 一个随 AI 演进的研究产品

Alt Theory 从社会科学研究者的视角出发，并随着 AI 能力的变化持续演进。它长期关注的问题一直没有变，那就是当 AI 承担越来越多研究执行甚至部分探索工作时，研究者如何继续主导问题、运用判断、发展理论，并保存各自领域的知识传统。

这种连续性也体现在产品自身的演进路径上。2025 年，它最初只是一个环境心理学知识库，以及用于理论创新讨论的思考伙伴。2026 年，随着代理开始能够直接操作本地文件与研究工具，Alt Theory 扩展为支持连续研究循环的桌面工作台，让研究者可以在同一个窗口里理解问题、处理证据与文件、分叉探索不同方向，并在不丢失脉络的前提下回到主线。

到了近期，随着模型与多代理执行越来越快、自主性越来越强，产品的重心又往前推了一步，转向帮助研究者在压缩和跨周工作后保住已经对齐的判断，把日常规范整理为可复用的提示词、技能与可读知识库，并防范顺滑产出背后的理解债。界面与具体做法还会随模型能力继续调整，但背后关心的问题始终未变。

## 下载与启动

Alt Theory 是面向 Windows x64 和 macOS Apple Silicon 的免费桌面应用，无需安装 Node.js 或命令行工具。模型费用由你所连接的服务商按其订阅或 API 规则直接结算。

| 平台 | 状态 |
|---|---|
| Windows x64 | **[下载最新版本](https://github.com/syuan-research/alt-theory/releases)** |
| macOS Apple Silicon | **[下载最新版本](https://github.com/syuan-research/alt-theory/releases)** |
| Linux、Intel Mac 与其他架构 | 当前暂不支持 |

### Windows x64

1. 前往 [GitHub 发布页](https://github.com/syuan-research/alt-theory/releases) 下载 Windows 压缩包。
2. 完整解压 `AltTheory` 文件夹（免安装绿色目录，若解压触及路径长度上限，请换用较短路径，例如 `D:\Apps\AltTheory`）。
3. 运行文件夹内的 `AltTheory.exe`。

当前版本尚未进行代码签名。若 Windows SmartScreen 弹出未知应用提示，请确认文件来自本仓库发布页（页面附有 SHA-256 校验值），随后点击「更多信息 → 仍要运行」。

### macOS（Apple Silicon）

1. 前往 [GitHub 发布页](https://github.com/syuan-research/alt-theory/releases) 下载 macOS 压缩包。
2. 在「下载」目录中完整解压 `AltTheory` 文件夹（内含 `AltTheory.app` 与 `Fix-Open.command`）。
3. 右键点击 `Fix-Open.command`，选择「打开」并确认。
4. 运行 `AltTheory.app`，随后前往「系统设置 → 隐私与安全性」，点击「仍要打开」完成验证并确认打开。需要时可移至「应用程序」。

也可在终端运行 `xattr -dr com.apple.quarantine "$HOME/Downloads/AltTheory/AltTheory.app"`（仅限本仓库发布页下载的压缩包，SHA-256 校验值见 `BUILD-INFO-mac.txt`）。

## 首次启动与配置模型

打开应用后会直接进入对话界面。发送第一条消息前，前往「设置 → 模型」，通过**官方账号登录（OAuth）**（支持 OpenRouter、Grok、ChatGPT (Codex)、GitHub Copilot、Kimi For Coding）或 **API 密钥**（内置快捷配置或自定义接口）接通至少一家服务商即可。

后续升级版本时，先退出当前应用，将新版本解压到新文件夹再启动即可。对话记录、设置、常用提示词与收藏夹都保存在应用文件夹之外的独立本地目录中，升级不会覆盖原有数据。

## 文档与帮助

完整的中英文用户文档随桌面应用一起打包，也可直接在本仓库阅读：

- **入门**：[Alt Theory 简介](docs/zh-Hans/getting-started/overview.md) · [下载、安装与配置模型](docs/zh-Hans/getting-started/install-and-setup.md) · [快速开始与界面概览](docs/zh-Hans/getting-started/quickstart.md)
- **使用指南**：[多线协作](docs/zh-Hans/guides/multi-thread-collaboration.md) · [项目、文件与右栏工作区](docs/zh-Hans/guides/projects-files-and-right-pane.md) · [提示词、技能与知识库](docs/zh-Hans/guides/prompts-skills-and-kb.md) · [积累、找回与延续](docs/zh-Hans/guides/continuity-and-reuse.md) · [理解债](docs/zh-Hans/guides/understanding-debt.md)
- **功能与参考**：[简体中文完整文档](docs/zh-Hans/README.md) · [Full English documentation](docs/en/README.md) · [重要更新历史](docs/zh-Hans/major-updates.md) · [故障排查](docs/zh-Hans/references/troubleshooting.md)

在应用内，可以从左栏问号菜单打开「帮助中心」浏览功能、使用提示与内置技能，也可以点击「询问 Alt」，开启一条预填好 `alt-theory-help` 技能的对话直接提问。

## 本地数据与隐私

所有对话、收藏、提示词和配置均保存在本机独立数据目录中。你所配置的模型服务商只会收到生成回复所需的对话内容，联网搜索也仅连接你启用的搜索服务。所有文件读写与命令执行均保持可见，并受所选权限档位约束。

## 从源代码构建

面向希望自行检查代码或本地打包的开发者（Windows 环境基于 Node.js 24 与 npm 11 测试，根目录依赖通过 `npx` 调用 pnpm 安装）：

```bash
git clone https://github.com/syuan-research/alt-theory.git
cd alt-theory
npx pnpm@10.34.5 install --frozen-lockfile
npm --prefix alt-theory-app/frontend ci
npm run build:electron
```

Windows 下构建出的未打包目录位于 `dist/win-unpacked/`。完整打包检查与 macOS 构建命令见 [development/releases/release-standard.md](development/releases/release-standard.md)。

```bash
npm run dev:web:local
npm run test:backend
npm run test:frontend
```

## 仓库结构

- `alt-theory-app/`：会话引擎、本地 Web 服务与桌面端前端界面。
- `agent-assets/`：运行时原则（Soul）、角色、内置技能与知识库资产。
- `electron/` 与 `scripts/`：Electron 桌面外壳与打包脚本。
- `docs/en/` 与 `docs/zh-Hans/`：中英文用户文档与配图。
- `development/architecture/`：技术架构与关键设计记录。
- `development/releases/`：发布标准与打包说明。

## 许可协议

Alt Theory 软件代码采用 MIT License，原创文档与代理资产采用 CC BY 4.0 协议。具体路径范围与第三方声明见 [LICENSE.md](LICENSE.md)。
