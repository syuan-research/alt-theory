---
title: 文件与目录说明
description: Alt Theory 在本机读写的各个文件与文件夹的位置、作用及归属，以及按「配置目标」反查应该修改哪个文件。
---

# 文件与目录说明

权威来源：路径解析逻辑位于 `alt-theory-app/core/data-dir.ts`（数据目录）、`alt-theory-app/web-server/local-mode-paths.ts` 与 `electron/main.cjs`（桌面版补充的默认值），以及 `alt-theory-app/web-server/resource-discovery.ts`（技能扫描与发现路径）。当本页内容与代码不一致时，请以代码为准，并在回答中说明具体哪一处不一致。

## 常见配置操作索引

| 配置目标 | 修改位置 | 界面入口 | 详见 |
|---|---|---|---|
| 添加模型服务商、更换密钥 | `<Pi 目录>/models.json`、`<Pi 目录>/auth.json` | 设置 → 模型 | 模型与服务商配置 |
| 修改新对话默认使用的模型和思考强度 | `<Pi 目录>/settings.json` 的 `defaultProvider`、`defaultModel`、`defaultThinkingLevel` | 设置 → 模型顶部 | 模型与服务商配置 |
| 修改某一个对话的模型 | 该对话 `records/session.json` 中的 `modelOverride` | 输入框下方的模型标签 | 模型与服务商配置 |
| 修改新对话默认开启的权限档位 | `<数据目录>/app-settings.json` 的 `defaultPermission` | 设置 → 通用 | 设置与优先顺序 |
| 让某些命令不经审批直接运行 | `app-settings.json` 的 `commandAllowlist` | 设置 → 通用 | 设置与优先顺序 |
| 更换智能审批使用的模型 | `app-settings.json` 的 `approvalReviewer` | 设置 → 通用 → 智能审批模型 | 设置与优先顺序 |
| 为子代理更换模型、增加档位 | `<数据目录>/subagents.json` | 设置 → 子代理 | 模型与服务商配置 |
| 关闭针对特定模型的系统提醒 | `app-settings.json` 的 `modelHooks: false` | 无 | 设置与优先顺序 |
| 置顶对话、设置点击列表何时切换工作位 | `app-settings.json` 的 `pinnedSessions`、`autoWorkspace` | 对话行菜单「置顶」；设置 → 通用 → 新工作位 | 设置与优先顺序 |
| 安装所有对话都能使用的技能 | `~/.agents/skills/<技能名>/SKILL.md` | 无需操作，或通过「设置 → 技能 → 技能文件夹」添加 | 技能、角色、Soul、知识库 |
| 安装仅在某个项目中使用的技能 | 项目文件夹下的 `.agents/skills/<技能名>/` 或 `.pi/skills/<技能名>/` | 无 | 同上 |
| 添加自定义角色 | `<数据目录>/role-presets/`，或在设置中添加的角色文件夹 | 设置 → 角色与知识 | 同上 |
| 添加自定义知识库 | 含 `at-kb.md` 的文件夹，路径记录在 `app-settings.json` 的 `extraKbDirs` 中 | 设置 → 角色与知识 | 同上 |
| 为项目编写常驻说明 | 项目主文件夹（或其上层目录）的 `AGENTS.md`，以及各配套文件夹各自的 `AGENTS.md` | 无 | 本页「项目里的文件」 |
| 管理项目、配套文件夹、全局文件夹 | `app-settings.json` 的 `workingFolders` | 设置 → 项目与文件夹 | 设置与优先顺序 |
| 找回或彻底删除一个对话 | 回收站；对话文件位于 `<数据目录>/sessions/<Session ID>/` | 设置 → 回收站；左栏「对话文件」 | 本页「每个对话的文件」 |
| 排查应用出错的原因 | `~/.alt-theory/logs/bundle-debug.log` | 无 | 排错 |

## 应用数据目录

应用数据全部存放在 `<数据目录>` 下。桌面版默认路径为 `~/.alt-theory/data`；如果设置了环境变量 `ALT_THEORY_DATA_DIR`，则会优先使用该变量指定的路径。可以在「设置 → 关于 → 您的数据文件夹」中查看实际生效的路径。

| 位置 | 作用 | 写入方 |
|---|---|---|
| `app-settings.json` | 应用设置，包含默认权限、免审批命令、智能审批模型、自动命名、置顶与工作位行为、运行方式、界面语言、项目与文件夹、额外的角色、知识库与提示词文件夹、引导栏（Steer）按钮与布局、技能重叠时的优先级偏向、特定模型提醒开关、更新检查缓存 | 设置页；也可手动修改 |
| `subagents.json` | 子代理档位及每个档位的模型调用链。若文件不存在，则使用内置的三个档位 | 设置 → 子代理；也可手动修改 |
| `sessions/<Session ID>/` | 单个对话的全部数据，详见下一节 | 应用 |
| `role-presets/` | 在设置中上传的角色文件，应用启动与运行时会始终扫描该目录 | 设置 → 角色与知识 |
| `instance.json` | 本机 Agent 接口的实际地址和令牌，应用启动监听后写入；其他本机程序凭它连接 | 应用 |
| `prompts/`、`prompts-trash/` | 用户保存的常用提示词（`.md` / `.txt` 文件）与提示词回收站 | 设置 → 技能与提示词；产物中心；快捷保存弹窗；设置 → 回收站 |
| `record-index.json` | 产物中心「计划与过程记录」的关键词、正则、额外扫描目录、固定与排除配置 | 产物中心 → 计划与过程记录 → 匹配规则 |
| `record-index-cache.json` | 计划与过程记录的最近一次扫描缓存，用于秒开产物中心 | 应用（自动维护） |
| `electron-gpu.json` | 桌面版硬件加速的状态与偏好（含自动回退记录） | 设置 → 通用 → 硬件加速 |

## 单次对话的数据文件

位于 `<数据目录>/sessions/<Session ID>/` 下：

- `workspace/`：对话未绑定项目时的默认工作文件夹。用户上传的附件以及代理在该对话中生成的文件也都存放在这里。
- `history/`：Pi 格式的对话历史记录。
- `records/`：应用运行记录。其中 `session.json` 保存该对话所选的模型、角色、知识库、权限和项目等配置；`marks.json` 保存阅读标记与收藏；`security-audit.jsonl` 逐条记录安全审批决定（在「完全访问」权限下直接跳过的操作不作记录）；此外还包含运行日志与事件日志。

可以在对话列表项菜单中点击「复制 Session ID」获取该对话的 ID，或点击「打开 session 文件夹」直接打开上述目录。

在界面中删除对话时，系统会先将其移入回收站，并在 30 天后自动清除；即便执行永久删除，也不会删掉对话中的附件和工作文件。注意，直接从文件系统删除 `sessions/` 下的文件夹会绕过回收站机制，请勿替用户执行此操作。

## 模型配置（Pi 目录）

Alt Theory 使用 Pi 的配置文件格式来管理模型，并将这些文件存放在独立的 Pi 目录中。桌面版默认路径为 `~/.alt-theory/pi-agent`；如果设置了环境变量 `PI_CODING_AGENT_DIR`，则会使用该变量指定的路径。

| 文件 | 作用 |
|---|---|
| `models.json` | 配置服务商（接口地址、接口类型、密钥或存放密钥的环境变量名）以及每个服务商旗下的模型列表 |
| `auth.json` | 保存已输入的 API 密钥和订阅登录凭据。请勿读取其中内容并展示给用户 |
| `settings.json` | 记录默认服务商、默认模型、默认思考强度，以及在「设置 → 技能 → 技能文件夹」中添加的自定义路径（`skills`） |
| `skills/` | 应用私有的技能目录，虽然会被系统扫描发现，但更推荐将技能统一安装在 `~/.agents/skills/` 下 |
| `AGENTS.md` | 若该文件存在，将作为所有对话的全局常驻说明加载 |

Alt Theory 不会读取 `~/.pi/agent/` 目录，也不会与它保持同步。如果用户希望沿用原生 Pi 中已有的配置，可由帮助技能一次性复制经用户确认的部分，具体步骤见帮助技能的 `references/setup-procedure.md`。

## 技能目录与扫描路径

Alt Theory 会从以下几个位置扫描并发现技能（每个技能都是一个包含 `SKILL.md` 的文件夹）：

1. 应用内置目录：`agent-assets/skills/`（随应用发布，为只读目录，请勿往里面安装或修改内容）。
2. 个人技能目录：`~/.agents/skills/`（推荐的技能安装位置）。
3. 自定义技能目录：在「设置 → 技能 → 技能文件夹」中添加的路径（保存在 `<Pi 目录>/settings.json` 中）。
4. 应用私有目录：`<Pi 目录>/skills/`。
5. 项目技能目录：当前对话所关联的工作文件夹下的 `.agents/skills/` 和 `.pi/skills/`。

当不同位置的技能出现重名或功能重叠时，具体的生效优先级请参见「设置与优先顺序」一页。

## 项目目录中的配置文件

对话关联的项目主文件夹及其上层文件夹中的 `AGENTS.md` 或 `CLAUDE.md`，都会作为常驻说明加载；而项目的各个配套文件夹则只读取各自根目录下的那一份说明，不会向上层目录查找。这些说明文件会在对话打开时读入。

项目专属技能的存放位置请参见上一节。

## 随应用发布的只读资源

桌面版的应用资源目录中包含以下内容：

- `agent-assets/`：内置技能、Soul、角色、知识库、模型推荐清单，以及 `ALTTHEORY.md`。
- `docs/en/` 与 `docs/zh-Hans/`：中英文用户文档。
- `development/architecture/`：架构设计文档，其中 `reference/local-agent-api.md` 是本机 Agent 接口的权威说明。

应用升级时会整体替换该目录，因此请勿在此处修改任何文件。用户自定义的技能、角色和知识库应当存放在前文列出的个人或项目位置。

## 浏览器本地存储

桌面版界面的部分交互状态保存在内置浏览器的本地存储（Local Storage）中，并不写入上述任何配置文件，具体包括：每个对话中尚未发送的草稿、深色模式开关、思考过程块是否展开、引导按钮的选择状态、面板布局，以及输入框折叠状态。打开了哪些工作位只在本次运行期间保留，重启应用后会重置。

## 日志

桌面版的调试日志位于 `~/.alt-theory/logs/bundle-debug.log`。

## 程序强制约束与软性提示词

`app-settings.json` 中配置的权限档位和免审批命令，以及程序内置的受保护文件夹，均由底层程序直接校验并强制执行，与模型自身的判断无关。而 `AGENTS.md`、技能、角色和 Soul 则是提供给模型阅读的行为说明，模型会参照这些说明行事，但不具备底层强制力。

因此，如果用户希望确保某项操作一定执行或绝对禁止，只有依靠前一类程序级配置才真正可靠。

## 本文未涵盖的内容

- 开发环境运行时的路径（未设置 `ALT_THEORY_MODE=local` 时，可能会落在 Windows 的 `%APPDATA%/alt-theory` 或 `~/.alt-theory` 下）：详见 `web-server/local-mode-paths.ts`。
- 会话导入功能读取其他工具历史对话的路径及对应环境变量（如 `CODEX_SESSIONS_DIR` 等）：详见各 `web-server/*-session-import.ts` 文件。
- 本机 Agent 接口的路由与请求字段（其他程序凭 `instance.json` 连接后调用）：详见 `development/architecture/reference/local-agent-api.md`，路由实现在 `web-server/external-agent-routes.ts`。
- `records/` 目录下各个文件的内部字段格式：详见 `development/architecture/session-lifecycle-and-turn-continuity.md` 与 `workspace-files-and-action-safety.md`。
