---
title: 技能、角色、Soul、知识库的放置与格式
description: 工具和技能的区别，Alt Theory 的内置工具；技能、角色、Soul、知识库各放在哪里、文件格式、怎样被发现、重名时谁生效，以及加入后怎样确认。
---

# 技能、角色、Soul、知识库的放置与格式

权威来源：发现逻辑在 `alt-theory-app/web-server/resource-discovery.ts`（技能）和 `web-server/asset-registry.ts`（角色、Soul、知识库）；知识库卡片在 `alt-theory-app/core/kb-metadata.ts`。行为分层见 `development/architecture/agent-behavior-and-assets.md`。资产的版本约定见 `agent-assets/README.md`。

## 工具和技能

两者常被混用，回答用户时要分清：

- **工具**是模型能直接调用的功能，由程序提供，例如读文件、运行命令、派出子代理。有哪些工具取决于权限和运行方式，模型自己不能增加。
- **技能**是一份说明（`SKILL.md`，可带参考文件和脚本），告诉模型怎样完成某类任务。技能本身不提供新能力，它通过已有的工具做事。例如网页检索技能靠命令行工具运行搜索程序，所以「只读」下它不出现。

用户问「你能不能做某事」时，先看这一轮实际有哪些工具，再看有没有相关的技能，必要时试一下命令（例如 `R --version`）。

### Alt Theory 的工具

| 工具 | 来源 | 作用 | 说明 |
|---|---|---|---|
| `read`、`ls`、`grep`、`find` | Pi | 读文件、列目录、搜索 | 所有档位 |
| `edit`、`write` | Pi | 改文件、写文件 | 「只读」下每次都问 |
| `bash` | Pi | 运行命令 | 「只读」下没有 |
| `spawn_agent`、`send_to_agent`、`check_agent`、`wait_for_agents`、`interrupt_agent`、`list_agents` | Alt Theory | 派出和管理子代理，给其他对话发消息、查看和等待它们 | 主代理和子代理都有 |
| `message_parent` | Alt Theory | 子代理给主代理发消息 | 只在子代理里 |
| `read_conversation`、`find_conversations` | Alt Theory | 读取和搜索对话历史，包括压缩前的内容、收藏和标记 | 读别的对话需要授权，见 Features「代理分工」 |
| `convert_document` | Alt Theory | 把 PDF、Word 等转成文本文件 | 兜底用；优先用 `doc-convert` 技能 |
| `imagegen` | Alt Theory | 生成或修改图片，保存为 PNG | 需要 ChatGPT 订阅登录；写入与引用读取照常走审批 |

这张表按 2.2 的代码列出。回答用户时，以这一轮实际可用的工具为准。

代码里另有 `web_search` 和 `fetch_content` 两个工具（`core/web-access-tools.ts`），已注册但默认关闭，用户用不到。联网检索靠技能。

Native Pi 运行方式下的工具集，见 `agent-behavior-and-assets.md` §5。

## 技能

### 格式

一个技能是一个文件夹，里面有 `SKILL.md`。文件开头的 front matter 至少要有：

```markdown
---
name: my-skill
description: 一两句话，说明这个技能做什么、什么时候该用。
---

正文：具体的做法。
```

- `description` 始终在模型的上下文里，模型据此决定什么时候调用；正文在调用时才读取。所以 `description` 要写清楚适用的场合。
- 技能可以带 `references/` 下的参考文件和脚本，正文里用相对路径指向它们。
- 用户在斜杠面板里选技能时，会以 `/skill:<name>` 放进输入框。

### 放在哪里

| 位置 | 范围 | 说明 |
|---|---|---|
| `agent-assets/skills/` | 所有对话 | 应用自带，只读，升级时整体替换。不要往里装 |
| `~/.agents/skills/<name>/` | 所有对话 | 推荐的个人技能位置 |
| 「设置 → 技能 → 技能文件夹」里加的路径 | 所有对话 | 记在 `<Pi 目录>/settings.json` 的 `skills`；文件留在原处 |
| `<Pi 目录>/skills/` | 所有对话 | 应用私有，会被发现，但不推荐 |
| 项目文件夹里的 `.agents/skills/` 或 `.pi/skills/` | 这个项目的对话 | 文件夹加入对话时生效 |

自带技能在界面上显示为去掉 `at-` 前缀、加「(Alt Theory)」，例如 `adaptive-aligning (Alt Theory)`。自带技能永远启用。外部技能默认全部启用（`skills.work.enabledPaths` 为 `null`），界面上没有逐个开关。

### 重名和重叠

- 用户在对话里点名的技能最优先。
- 自带技能和用户技能功能重叠时，按 `skillPrecedence`（默认偏向自带）。
- 两个外部技能同名，先发现的生效。
- 自带技能和用户技能同名，用户的生效。

### 加入后怎样确认

- 新开一个对话，输入 `/`，看技能是否在列表里。已经打开的对话要重新打开才能发现新技能。
- 不在列表里时，依次检查：文件夹里是否有 `SKILL.md`、front matter 是否完整、技能是否放在当前对话能用到的位置（项目技能只在那个项目里）、当前权限是否「只读」而技能需要命令行。

## 角色

### 格式

角色是一个普通的 Markdown 文件，没有必需的 front matter。文件名（去掉 `.md`）就是角色的标识，界面显示名由它生成。自带角色以 `# role` 开头、按小节写，这只是惯例。

角色写的是 Alt 在某类场景里的语气、关注点和思维方式，也可以写默认用或不用哪些技能和工具。角色不增减工具，不改变权限，也不覆盖 Soul。

### 放在哪里

按这个顺序扫描，子文件夹也会扫描：

1. 自带：`agent-assets/role-presets/`（只读；`snapshots/` 和 `experimental/` 不随应用发布）。
2. 上传的：`<数据目录>/role-presets/`。「设置 → 角色与知识 → 添加角色文件」把文件复制到这里。直接把 `.md` 文件放进这个文件夹也会被发现。
3. 用户加的文件夹：`app-settings.json` 的 `extraRolePresetDirs`，在「设置 → 角色与知识」里添加。

标识相同时，先扫描到的生效。也就是说，用户角色如果和自带角色同名，会被自带的盖住，看不到。给自己的角色起一个不同的文件名即可。

默认角色是 `role-conceptual-theory-companion-latest`。`/advisor` 用 `role-advisor`。

### 加入后怎样确认

打开输入框上方的「角色/知识库」菜单，看角色是否在列表里。对话中途换角色，从下一轮开始生效。

## Soul

Soul 是所有角色共用的立场，默认是 `agent-assets/soul/soul-latest.md`。界面上没有更换 Soul 的入口，也没有用户的 Soul 文件夹。用户想调整 Alt 的行为时，用角色或技能来做。

## 知识库

### 格式

一个知识库是一个文件夹，根目录有一张卡片 `at-kb.md`：

```markdown
---
name: 城市绿地研究文献
description: 城市绿地与居民健康的实证研究总结，用于讨论这一领域的理论和方法。
summaries_dir: summaries
---

（可选）这批总结的写法说明，只在写法和知识库技能不同时需要。
```

- 卡片的 `name` 和 `description` 随对话携带，模型据此判断什么时候查这个知识库。
- `summaries_dir` 可选，声明后总结可以收在这个子文件夹里。
- 文件夹里的 Markdown 总结，以及索引 `at-kb-index.tsv`，在用到时才读取。
- 设置了 `summaries_dir` 时，索引核对将该子文件夹内的 Markdown 视为总结。未设置时，则用 front matter 中的 `at-kb-entry: summary` 标记识别总结。
- `at-kb-index.tsv` 每个总结一行，第一列 `file` 是总结相对于知识库的路径，后面的列由表头定；论文总结用 `title`、`author`、`year`、`content-tags`（多个标签用 `; ` 连接）。
- 索引和磁盘对不上时（有总结没进索引，或索引指向的文件不存在），模型会被告知具体是哪一种，并主动提出更新索引。没有索引时，模型会提出写一份。

知识库技能（`at-knowledge-base`）按这个格式写总结、维护索引、建卡片，并带有 `scripts/check-kb.cjs` 用于核对索引。

### 放在哪里

1. 自带：`agent-assets/kb/`（目前是 `ep-core`）。
2. 用户加的文件夹：`app-settings.json` 的 `extraKbDirs`，在「设置 → 角色与知识 → 添加知识库文件夹」里添加。

在加入的位置下，应用会往下找最多四层，找到的每个含 `at-kb.md` 的文件夹都是一个知识库。加入的位置下一张卡片都没有时，这个位置本身被当作一个知识库，名字取文件夹名。所以可以加一个装着多个知识库的上层文件夹。

知识库的标识是文件夹名。标识相同时，先找到的生效（自带的在前）。

在设置里移除知识库文件夹，只是停止扫描，文件夹本身不会被删除。添加过的知识库文件夹如果位置变了，可以直接在「设置 → 角色与知识」里编辑路径更新。

### 选择和读写

- 每个对话在「角色/知识库」菜单里选一个知识库，或选「All」（全部知识库都可用），或「无知识库」。新对话默认是「无知识库」。
- 选中的知识库对代理是只读的。要让 Alt 往知识库里写总结，知识库文件夹还要在它能写入的位置：项目的主文件夹或配套文件夹，或勾选了「编辑」的全局文件夹。
- 应用还没列出的新知识库，可以由代理把文件夹（或装着几个知识库的上层文件夹）加进 `extraKbDirs`。

### 加入后怎样确认

打开「角色/知识库」菜单，看知识库是否在列表里，名字是否是卡片里的 `name`。

## 本文未涵盖的内容

- 资产的版本约定（`-latest` 和 `snapshots/`，旧对话记录的 sha256）：`agent-assets/README.md`。
- 自定义指令（Custom Instruction）：后端有这一层，界面上没有入口，用户不需要。
- `agent-assets/kb/KB-v0.2-Field-Spec.md`：早期知识库总结的字段规范，现在的格式以知识库技能为准。
