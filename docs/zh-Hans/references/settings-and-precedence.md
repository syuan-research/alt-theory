---
title: 设置与优先顺序
description: app-settings.json 中各项设置的作用、默认值与界面入口，修改后的生效时机，以及多处设置互相覆盖时的优先级规则。
---

# 设置与优先顺序

权威来源：`alt-theory-app/web-server/app-settings.ts`（定义设置的数据类型、默认值及读取时的规范化逻辑）。对应的前端界面代码位于 `frontend/src/components/shell/SettingsView.tsx`。

## 配置文件与读取规则

应用设置保存在 `<数据目录>/app-settings.json` 中，采用标准 JSON 格式。在界面「设置」页中所做的修改会写入该文件，用户也可以直接手动编辑它。

- 若文件不存在，应用将全部采用默认值。
- 读取文件时，系统只会保留已知的配置键，拼写错误或无法识别的键会被静默丢弃。因此手动修改后，建议回到界面「设置」页或重新打开文件，确认所填的值是否已被正常保留。
- 若文件解析失败，或者其中的 `schemaVersion` 不是 `1`，应用会继续沿用上一次成功读取的设置，并在设置页显示提示，请用户修复或删除该文件。在修复文件之前，请勿在界面「设置」页中修改其他选项，以免覆盖原文件。
- 手动修改前请先备份原文件。编辑时只需修改目标键，并确保保留 `"schemaVersion": 1`。

## 修改生效时机

- 新建对话会立即使用修改后的新设置。
- 已经打开的对话在启动时已经读取并缓存了一份设置，因此大部分改动需要等重新打开该对话后才会生效。
- 例外情况：「项目与文件夹」（`workingFolders`）在每次校验路径权限时都会实时读取配置文件，因此修改后对当前已打开的对话也会立即生效。
- `<Pi 目录>/settings.json` 与 `models.json` 的生效时机，请参见「模型与服务商配置」一页。

## 设置一览

| 键 | 作用 | 默认值（键不存在时） | 界面入口 |
|---|---|---|---|
| `defaultPermission` | 新对话默认开启的权限档位：`read-only`、`ask`、`smart`、`full` | `smart`（「智能审批」） | 设置 → 通用 → 新对话默认权限 |
| `showAllApprovalModes` | 在权限菜单中额外显示「严格智能审批」选项 | `false` | 设置 → 通用 → 全部审批方式（高级） |
| `commandAllowlist` | 在「询问」和「智能审批」模式下无需审批即可直接运行的命令前缀（字符串数组）。可填写完整命令、`前缀 …` 或 `前缀*`。受保护的高危动作依然会受到限制 | 无 | 设置 → 通用 → 无需批准即可运行的命令 |
| `approvalReviewer` | 智能审批所使用的评估模型：`{"model": "<服务商>/<模型>", "fallbackModels": [...]}` | 自动（使用当前对话的模型，并设为低思考强度） | 设置 → 通用 → 智能审批模型 |
| `autoTitle` | 自动命名配置：`{"enabled": true, "model": {"provider": ..., "modelId": ..., "thinkingLevel": ...} 或 null, "fallbackModels": [...]}` | 开启，使用当前对话自身的模型 | 设置 → 通用 → 自动命名对话 |
| `compactionModel` | 上下文压缩与导入摘要专用模型：`{"provider": ..., "modelId": ...}` | 自动（沿用当前对话自身的模型） | 设置 → 通用 → 压缩模型 |
| `runtimeMode` | 运行模式，可选 `alt-theory` 或 `native-pi`。后者不会加载 Alt Theory 的应用上下文、Soul、角色与知识库说明，但安全权限控制照常生效 | `alt-theory` | 设置 → 通用 → 智能体行为 |
| `nativePiScanAltSkills` | 在 `native-pi` 模式下，是否同时扫描并发现 Alt Theory 内置的技能 | 不扫描 | 设置 → 通用 → Native Pi：扫描 Alt Theory 内置技能 |
| `modelHooks` | 针对特定模型（GPT-5/6、DeepSeek V4 Flash、MiniMax 3.1 Flash）的系统行为提醒 | 开启 | 无，只能手动修改文件 |
| `lang` | 界面语言：`auto`、`en`、`zh-Hans`、`zh-Hant-HK`。对话回复的语言始终跟随用户的输入语言，不受此项影响 | `auto`（跟随系统） | 设置 → 通用 |
| `skillPrecedence` | 当内置技能与用户自定义技能功能重叠时的优先级偏向：`prefer-bundled`、`prefer-user`、`ask` | `prefer-bundled` | 设置 → 技能与提示词 → 当两个技能重叠时 |
| `skills.work.enabledPaths` | 已启用的外部技能路径列表。设为 `null` 表示启用全部已发现的技能。键名中的 `work` 是旧版模式遗留的命名，目前对所有对话生效 | `null` | 无 |
| `extraRolePresetDirs` | 额外扫描的自定义角色文件夹路径 | 无 | 设置 → 角色与知识 |
| `extraKbDirs` | 额外扫描的自定义知识库文件夹路径 | 无 | 设置 → 角色与知识 |
| `extraPromptDirs` | 额外扫描的常用提示词文件夹路径（其中的 `.md`/`.txt` 文件会被发现为提示词） | 无 | 设置 → 技能与提示词 → 提示词文件夹 |
| `steer` | 引导栏（Steer）固定按钮与布局：`{"buttons": [...], "layout": "single" 或 "two-row"}`。`buttons` 按显示顺序保存技能名和 `prompt:<名字>` 形式的提示词项 | 首次使用时固定 4 个自带技能按钮（`at-adaptive-aligning`、`at-show-working-understanding`、`at-clear-misunderstanding`、`at-guided-next-steps`）；`layout` 缺省为 `single` | 输入框上方「引导」的齿轮（管理引导栏按钮） |
| `workingFolders` | 包含 `projects`（每个项目的 `id`、`name`、主文件夹 `primaryDir`、配套文件夹 `secondaryDirs`）和 `global`（`path` 与 `writable`，对应界面上的「编辑」勾选框） | 无 | 设置 → 项目与文件夹 |
| `pinnedSessions` | 置顶的对话列表，按置顶顺序排列 | 无 | 对话行菜单「置顶」 |
| `autoWorkspace` | 点击列表中的对话时，若它已在某个工作位打开，就转到该工作位。否则按设置决定是否另用工作位：`always`（每个对话）、`family`（跨对话家族时）、`project`（跨项目时，默认）、`never`（不自动另用）。⌘/Ctrl 点击可为尚未打开的对话新开工作位 | `project` | 设置 → 通用 → 新工作位 |

**模型引用的书写格式**（适用于 `approvalReviewer`、`autoTitle.fallbackModels` 以及 `subagents.json`）：

- 基本格式为 `<服务商 id>/<模型 id>`，末尾可附加 `:<思考强度>`，例如 `openai-codex/gpt-6.1:low`。
- 填写 `inherit` 表示直接沿用当前对话自身的模型；填写 `inherit:low` 表示沿用当前对话的模型，但将思考强度设为低。
- 思考强度的可选值包括：`off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`。如果模型引用格式书写有误，整条设置项会被系统丢弃。

此外，`workingFolders` 中各个项目的 `id` 由应用自动生成，请勿手动修改或自行编造；添加项目和配套文件夹请直接通过界面「设置」页操作。

## 计划与过程记录索引（record-index.json）

产物中心的「计划与过程记录」读取 `<数据目录>/record-index.json`。它与 `app-settings.json` 分开保存；文件不存在或不是合法 JSON 时回退到默认值。界面入口在「产物中心 → 计划与过程记录 → 匹配规则」。

| 键 | 作用 | 默认值（键不存在时） |
|---|---|---|
| `schemaVersion` | 配置版本，固定为 `1` | `1` |
| `keywords` | 匹配文件名的关键词（不区分大小写，对去掉扩展名的文件名做包含匹配） | 内置的一组中英文计划/记录类关键词，例如 `plan`、`plan-record`、`roadmap`、`复盘`、`交接` |
| `regexes` | 额外正则表达式，每行一条，不区分大小写；写错或不合法的一条会被忽略，不影响其余条目 | 空 |
| `extraScanDirs` | 额外只读扫描的文件夹；只用于这里的索引，不改变代理的读写权限 | 空 |
| `pinnedPaths` | 固定收录的文件路径；即使不在扫描根目录内也会列出（除非同时被排除） | 空 |
| `excludedPaths` | 排除的文件路径 | 空 |
| `excludedDirs` | 忽略的文件夹；其本身和子文件夹都不扫描 | 空 |

扫描范围涵盖每个项目的主文件夹与配套文件夹、全局文件夹、各对话的 `workspace/`、`extraScanDirs` 以及手动固定的文件。系统只索引 `.md` 和 `.txt` 文件，最多向下扫描 6 层，并自动跳过构建、缓存和编辑器目录。

保存配置时，系统会自动去除关键词、正则表达式和路径中的多余空格与重复项，并将路径规范化为绝对路径。扫描结果会缓存在 `<数据目录>/record-index-cache.json` 中，当配置或项目文件夹发生变化时自动重新扫描。

## 配置冲突与优先级

### 模型选择

单个对话自己选择的模型（记录在 `records/session.json` 的 `modelOverride` 中）优先于全局默认模型。如果该对话此前选择的模型已经从全局配置中删除，重新打开对话时会自动回退到默认模型，并向用户给出提示。

### 思考强度的可选档位

系统按以下先后顺序确定某个模型支持哪些思考强度档位：

1. 用户在 `models.json` 中为该模型手动填写的非空 `thinkingLevels`。
2. 已保存的 `thinkingLevelMap` 所对应的档位。应用补全映射时可依据手动填写的档位、Pi 自带的模型定义或 `models.dev`。勾选「没有思考强度档位」时，写入的空 `thinkingLevels` 通过这个映射生效。
3. 本地的 `models.dev` 缓存数据（处于离线状态时，使用随应用打包的快照）。
4. Pi 内置的模型元数据。

如果用户选择的档位不被当前模型支持，系统会就近切换到模型支持的一个档位并在界面上标出，不会在后台静默替换。如果用户未指定档位，系统默认选取该模型支持档位中居中偏低的一档；若无法获知模型支持的档位列表，则默认使用 `medium`。

### 权限继承与限制

- **新对话起点**：`defaultPermission` 仅决定新建对话时的初始权限，创建后每个对话都可以独立修改各自的权限档位。
- **分支继承**：分支创建时原样沿用父对话当时的权限，包括「完全访问」。
- **派生对话继承**：BTW 对话和子代理在创建时会沿用父对话当时的权限，但绝不会继承「完全访问」权限。也就是说，当父对话处于「完全访问」时，派生出的子对话统一从「智能审批」开始。子对话创建之后，父对话权限的后续改动不再影响已存在的子对话。
- **外部导入对话**：从外部导入的对话一律从全局默认权限开始，不会带有「完全访问」权限。
- **底层安全底线**：在 `native-pi` 模式下，权限控制照常生效。无论处于哪一档权限（包括「完全访问」），任何试图删除或移动用户主目录、桌面、文档、下载等系统主要文件夹、磁盘根目录、项目文件夹本身，以及修改操作系统目录的操作，都会被程序直接拒绝。

### 技能重名与重叠

- 用户在当前对话中明确点名调用的技能，优先级最高。
- 若未点名，当内置技能与用户技能出现功能重叠时，按 `skillPrecedence` 的设置决定偏向哪一方。
- 当两个外部技能同名时，系统按扫描顺序采用先被发现的那一个；当内置技能与用户自定义技能同名时，始终以用户的技能为准（该逻辑已在 v1.11.0 中修复）。

### 行为说明的层级

在不同层级的提示词与规则之间，约束力从高到低依次为：

1. 程序底层强制执行的安全边界与运行环境事实，约束一切动作。
2. 用户在当前对话中给出的明确指令，主导当前具体任务。
3. 应用上下文（App Context），规范跨角色的 Alt Theory 通用行为。
4. Soul 与角色设定，仅用于细化沟通立场与表达风格，不会赋予模型额外的工具能力（详见 `development/architecture/agent-behavior-and-assets.md` §3）。

## 配置修改验证方法

- 界面「设置」页中显示的值，就是经过系统读取并规范化之后实际生效的值；手动修改配置文件后，可以打开「设置」页进行核对。
- 验证默认权限：新建一个对话，查看输入框旁边的盾牌图标状态。
- 验证免审批命令：在「询问」权限档位下让代理运行该命令，观察是否还会弹出审批提示。
- 验证置顶与工作位行为：在对话行菜单点「置顶」，看列表上方是否出现「置顶」分组；点开另一个项目的对话，观察是否切换工作位。
- 验证特定模型提醒与运行模式：这两项没有直接的界面状态标识，修改后需重新打开一个对话才会生效。

## 本文未涵盖的内容

- `sessionListSort`、`updateCheck`（含 `lastNotifiedVersion`、`snoozeUntil`、`releaseNotes` 等缓存字段）、`smartApprovalHintDismissed`、`experimentTrimmedPiPrompt`、`knownWorkspaces`：这些键仅用于保存界面排序状态、更新检查缓存、实验开关或旧版数据迁移，用户无需手动修改。
- 环境变量（如 `ALT_THEORY_DATA_DIR`、`PI_CODING_AGENT_DIR`、`ALT_THEORY_PORT` 等）：桌面版仅在环境变量未设置时补充默认值，用户显式设置的环境变量始终优先。完整变量清单请参见 `web-server/server.ts` 与 `electron/main.cjs`。
- 审批边界的具体细则（例如哪些操作在「询问」档位下会触发审批、「本对话允许」具体覆盖哪些范围）：见「权限规则与审批配置」一页，以及 `agent-assets/ALTTHEORY.md` 中的 Project and permission 一节和 `development/architecture/workspace-files-and-action-safety.md`。
