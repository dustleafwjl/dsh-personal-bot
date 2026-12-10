# dsh-personal-bot

> English: [README.en.md](README.en.md)

一个 DeepSeek Harness（dsh）插件包，新增 **Personal Bot**：一个协调者型 Agent 预设，以及围绕它的 Web 界面。目标用法是一条长期单线对话，而不是一堆会话标签：你说清目标，Personal Bot 把它记成一个「事项」，把真正的活派给子 Agent（可以跨项目），独立核对回传结果，并把长期结论落到磁盘。右侧抽屉显示现在在跑什么、在等你什么。

它提供：

- **Personal Bot** Agent 预设（id `personal-bot`），带协调者人设与工具集；
- 左侧栏入口和「新会话式」启动页；
- 对话头操作项和右侧 **工作台** 抽屉；
- 22 个 `personal_bot_*` 工具和 `/personal-bot` 命令；
- 一条隐藏的跨会话回执通道：续接已有会话后，结果回到协调者上下文，但不显示在聊天里。

所有状态都在本机。这个包本身不上传任何数据；只有发布工具会针对你指定的项目执行外部命令（`npm view`、`git push`、`gh` 等）。

## 目录

- [运行环境](#运行环境)
- [安装与启用](#安装与启用)
- [界面](#界面)
- [输入框里的 `@` 项目](#输入框里的--项目)
- [待决问题状态机](#待决问题状态机)
- [协调者工具](#协调者工具)
- [跨会话回执](#跨会话回执)
- [存储与数据](#存储与数据)
- [已知限制](#已知限制)
- [本仓库未验证项](#本仓库未验证项)
- [开发与测试](#开发与测试)
- [许可证](#许可证)

## 运行环境

| | |
|---|---|
| dsh | `>=0.2.2-rc.1 <0.3.0`（`engines.dsh`） |
| Node.js | `>=22.19.0`（`engines.node`） |
| 客户端 | Web；`dsh.client.platform` 为 `"web"`，模块以 `immediately: true` 注入 |
| 系统 | Windows 使用 `pwsh` 工具与 `npm.cmd`；其他平台使用 `bash` 与 `npm` |

### 最低支持版本：dsh 0.2.2-rc.1

`engines.dsh` 声明 `>=0.2.2-rc.1 <0.3.0`。下限不是估的，而是本包用到的能力里**首次出现最晚的那一项**决定的：

| 能力 | 提供方 | 首次可用版本 |
|---|---|---|
| 预设声明（`id` / `plugins` / `name` / `description` / `order`） | `@deepseek-ai/dsh-agent-preset` | `0.1.7-alpha.1` |
| 派活时的预设置（`agentPreset` + `allowedAgentPresets`）与 `modelSelection` / `modelDiscovery` | `@deepseek-ai/dsh-tool-subagent` | `0.2.2-rc.1` |
| 会话控制 `sessionController.create` / `prompt` | `@deepseek-ai/dsh-api-session-controller` | `0.1.2-alpha.2` |
| 客户端槽位注册 `ctx.slots.inject` / `register` | `@deepseek-ai/dsh-client-ui-renderer` | `0.2.2-rc.1`（已核对类型声明） |
| 右侧栏抽屉、`present`、`@` 输入触发等客户端包 | `dsh-client-ui-sidebar-right` / `dsh-tool-present` / `dsh-client-ui-input-trigger` | `0.1.5-alpha.1` / `0.1.5-alpha.2` / `0.0.1-rc.3` |
| bundle 安装与 `dsh.bundle` | `@deepseek-ai/dsh-plugin-manager` | `0.1.6-alpha.2` |

其中最高的一项是 `@deepseek-ai/dsh-tool-subagent` 的预设置字段，因此下限取 `0.2.2-rc.1`。**不要往更低版本降**：`0.2.1-rc.5` 及更早版本的 `dsh-tool-subagent` 只有 `modelSelectionSettings`，没有 `agentPreset` / `allowedAgentPresets` / `modelSelection` / `modelDiscovery`；这些配置要么被拒绝、要么被忽略，子 Agent 会退回继承协调者预设（本包刻意避免的行为），派活语义不再受控。

`peerDependencies` 为空是有意的：本包不在运行时 import 任何 `@deepseek-ai/*` 包，客户端模块由 Host 扫描注入，Host 侧只用 `ctx.get(...)` 取服务，所以没有可以写死范围的 peer 依赖。

预发布语义按实际验证结果处理：`>=0.2.2-rc.1 <0.3.0` 能匹配 `0.2.2-rc.1` … `0.2.2-rc.5` 和 `0.2.2` 正式版（node-semver 实测），但**不会**匹配 `0.2.3-alpha.x`——这是有意的：本包只在 0.2.2 系列上验证过，0.2.3 的 alpha 是未验证的下一版本线。等 0.2.3 出 rc 并验证通过后，再追加显式分支（`|| >=0.2.3-rc.1 <0.3.0`）。

## 安装与启用

1. 把本包目录作为 bundle 安装到需要 Personal Bot 的 profile。两种等价方式：
   - **Plugins（插件）→ Add plugin（添加插件）**，选择本地目录；或
   - 用 `plugin_manager` 工具，`action: install_bundle`，`target` 填本包的绝对目录。

   本包已发布到 npm 官方源（`dsh-personal-bot@0.1.1`），也可以继续从本地目录安装。

2. bundle patch（`package.json` 的 `dsh.bundle.patch` → `cordis.patch.yml`）插入两条 Loader 行：

   | 行 id | 插件 | 作用 |
   |---|---|---|
   | `personal-bot-ui` | `dsh-personal-bot`（包根 `index.js`） | 锚定 `dsh.client`，让 Web 客户端扫描器能把模块和某一行关联起来；同时挂载 Host 快照/回答路由 |
   | `preset-personal-bot` | `@deepseek-ai/dsh-agent-preset` | 声明 **Personal Bot** 预设 |

   包根这一行是必需的：Web 客户端扫描器只会把包的 `dsh.client` 声明绑定到 specifier 恰好是包名的 Loader 行。

3. 预设声明为 `id: personal-bot`、`name: Personal Bot`、`order: 5`。它挂载：

   - persona（`@deepseek-ai/dsh-persona`），承载下文的协调者契约；
   - agent-instructions（`maxBytes: 65536`）和 time-context；
   - shell：`tool-bash`（Windows 上 `disabled`）与 `tool-pwsh`（其他平台 `disabled`）；
   - `tool-fs`（`applyPatch: false`）、`tool-fs-search`（`sampleOverCapGlobResults: false`）、`tool-jobs`、`tool-schedule`、`tool-ask-user`、`tool-todo`（`allowParallelInProgress: true`）、`tool-web`（`fetch: true`、`searchTimeoutMs: 60000`）、`tool-present`；
   - 派发分组：`tool-subagent-control`（`interrupt: true`）与 `tool-subagent`（`provider: spawn`、`toolName: subagent`、`modelSelection: true`、`modelDiscovery: true`，默认 `agentPreset: standard`，允许 `standard`、`minimal`、`cordis`、`ptc`）；
   - 压缩分组（`isolate: {compaction, toolResultPruner}`）：`compaction-basic`、`command-compact`、`tool-result-pruner`（`thresholdChars: 8192`、`headChars: 4096`、`tailChars: 1024`）；
   - `personal-bot-memory`，即 `dsh-personal-bot/tools`。

4. 开始使用：点左侧栏的 **个人助手 / Personal Bot**，或在新会话里选择 **Personal Bot** 预设。左侧入口打开的是启动页，它本身不会创建会话。

### 什么改动需要什么操作

| 改动 | 需要的操作 |
|---|---|
| `client.js`（抽屉、启动页、`@` 输入源、应用内文案） | 刷新 DSH 窗口 |
| Host 代码（`index.js`、`ui-host.js`、`tools.js`、`lib/`）、预设组成、工具集 | 重启 DSH |
| 替换已安装包的版本 | 重启；需要加载新的 JavaScript 模块代际 |
| 首次安装 | 可能通过 HMR 直接生效；以安装结果里的 `application` 为准，不要凭猜测 |

重启后，**新建**的 Personal Bot 会话才会组成更新后的插件集；已经打开的会话保留它启动时的插件版本，所以改完请在新会话里验证。

停用或移除 bundle 会移除预设、左侧入口、抽屉和工具；数据目录里的文件保留。

## 界面

Web 部分注册到这些 DSH 槽位：

| 槽位 | 注册内容 |
|---|---|
| `main` | 启动页，key `personal-bot` |
| `sidebar.panellist` | 入口 id `personal-bot`，`order: -1` |
| `conversation.session.header.actions` | 操作项 id `personal-bot-status`，`order: 5` |
| `sidebar.right.pane.tab` | 抽屉主体，key `dsh-personal-bot-status` |
| `sidebar.right.pane.tab.title` | 抽屉标题 |
| 右栏标签类型 | id `dsh-personal-bot-status`，kind `personal-bot-status` |

### 左侧入口

注册在 `sidebar.panellist`：id `personal-bot`、`order: -1`，多语言标签 **个人助手** / **Personal Bot**，图标为机器人图标（同时是包图标）。点它挂载下面的启动页。

### 助手空间里的新建会话

DSH 不支持「把默认预设绑定到工作区」：工作区自带的新建会话按钮只用部署默认预设建一个空白会话。所以本包在客户端监听会话列表——**在「助手空间」里用 DSH 自带按钮新建的空白会话，会在你发送第一条消息前自动切换为 Personal Bot 预设**（`remote.agentPresets.select`，只对空白会话生效；已经开始对话的会话不会被改写）。从左侧「个人助手」入口新建的会话仍然落在助手空间并直接带 Personal Bot 预设，这条没有变。

这是 `client.js` 里的逻辑，**刷新页面**即可生效，不需要重启；如果切换完成前就发送了消息，该会话会保持普通预设——从「个人助手」入口重新建一个即可。

### 启动页

一个「新会话式」界面，仅仅打开它不会创建会话。

- 工作区/会话清单还在加载时显示 loading。
- 如果已有 Personal Bot 会话，它会直接打开该会话，并在 250 ms 后打开工作台抽屉。选择顺序是：`localStorage['personal-bot.session']` 里记录且仍然存在的会话 id；否则最近更新的 Personal Bot 会话。
- 如果没有 Personal Bot 会话，停留在 hero + 输入框。
- 输入框：四行文本域，Enter 发送，Shift+Enter 换行；空内容或发送中时发送按钮禁用；发送失败显示在提示行里。
- 首次发送：如果存在工作区，就在标题匹配 `/默认|default/i` 的工作区（没有则第一个）以 `agentPreset: "personal-bot"` 建会话，把文本发进去、打开它并打开抽屉；如果没有任何工作区，则在当前作用域以该文本作为 prompt 启动会话。界面不提供选项目——助手自己从清单里判断目标项目。

### 对话头操作项

注册在 `conversation.session.header.actions`（id `personal-bot-status`，标签 **工作台**）。**只有** Agent 预设为 `personal-bot` 的会话才渲染（先读 `agentPreset` projection，读不到再回退到会话 store）；其他会话什么都不显示。点击切换抽屉：如果右栏已展开且当前正是这个抽屉，就隐藏；否则打开抽屉标签。

### 工作台抽屉

它是右侧栏里的一个标签页，不是独立页面：id `dsh-personal-bot-status`，kind `personal-bot-status`，标题 **工作台**。

内容分三块：

1. **概览** —— 三个数字：运行中会话数、活跃事项数、待决策数。
2. **正在运行 / Running now** —— 实时状态为 running 的会话。每行显示工作区标题、会话标题和已运行时长（取实时状态的 `startedAt`，没有则用会话的 `updatedAt`）。点击打开该会话。空状态："当前没有运行中的会话"。
3. **待决策 / Pending decisions** —— 实时状态带 `pendingInteraction` 的会话，加上所有活跃事项简报里 `open` 的待定问题。显示不要求绑定会话：即使事项没有带 `sessionId` 的任务，open 问题也会显示。会话行可点击打开；问题标题用**问题本身**（单行省略，悬停看全文），事项名降为小号灰字；长问题默认三行，可展开/收起。问题行有「回复」；就地提交后写回简报、以内部隐藏消息交给协调者、问题从未答列表消失。下方“历史决策”区默认收起，展开后列出已答/搁置/过期的问题、答案或原因、时间、所属事项；长答案同样可展开。空状态："当前没有待决策事项"。

等待区的数据来自 `/state` 快照。Host 路由发现某个 `spaces/<id>.md` 比 `state.json` 新时，会先导入可识别的手改内容再返回；没有文件监听器，但 5 秒轮询会拉到。过滤条件是有意的：`space.status === 'active'`、`question.status === 'open'`，且问题必须出现在解析后的简报里。

就地回答：`POST /answer`，请求 `{spaceId, question, questionId?, fallbackSessionId?, answer}`。它把问题改为 `answered`、保存原始答案、重写简报，然后把答复作为 `personal-bot/notification` 类型的 **内部 followup** 交给协调者；这条消息进入模型上下文，但被与跨会话回执相同的独占聊天定义隐藏，不会在对话里出现用户气泡。抽屉刷新后该项移入“历史决策”并给出已记录提示。没有在线 agent 接收时返回 `delivered: false`；投递失败明确返回错误，不假装成功。答复文本不会被执行成命令。

头部操作：刷新（`↻`）、设置（`⚙`）、关闭（`×`）。页面可见时每 5 秒重新拉取一次 Host 快照。抽屉唯一的写操作是回答未决问题；归档、删除、重命名仍在左侧栏手动操作。

宽度：浏览器里第一次加载时，客户端调用一次布局动作 `setRightbar(300)`，并在 `localStorage` 里记下 `personal-bot.drawer-width-initialized`；之后不再设置宽度。拖拽由 DSH 右栏自己负责，宽度归 DSH 管理，不属于本插件。通过「显示」路径（启动页/自动打开）在窄于 900 px 的视口打开抽屉时，还会请求布局把右栏以浮层方式打开；对话头切换只打开标签页。

### 设置（齿轮）

齿轮点击后打开**居中模态对话框**（遮罩、Esc/点遮罩/关闭按钮关闭；关闭后焦点回到齿轮，抽屉滚动位置不变）；窄屏下变为全屏 sheet。弹窗保留现有分组：助手与通知、接入渠道、助手工作区、数据与诊断。

| 分组 | 内容 | 状态 |
|---|---|---|
| 助手与通知 / Assistant and notifications | 「回执在聊天中显示」勾选框 | 有效；存于 `localStorage['personal-bot.show-receipts']` |
| | 「提醒时间偏好」下拉：不提醒、每天 09:00、每天 18:00 | 存于 `localStorage['personal-bot.reminder']`；本包没有任何代码读取它 |
| 接入渠道 / Channels | 微信、邮件、其他 IM | 全部禁用并标「尚未接入」；没有任何渠道代码 |
| 数据与诊断 / Data and diagnostics | 数据目录路径与复制按钮 | 路径来自 `/state` 快照 |
| 助手工作区 / Assistant workspace | 「使用专属工作区」或「指定已有项目目录」；项目目录会先检查存在且可写 | 存于 `localStorage['personal-bot.workspace-mode']` / `['personal-bot.workspace-id']`；仅影响新建会话，已有会话不移动 |

专属工作区位于 dsh 数据主目录下的 `personal-bot-workspace`；插件加载或首次打开工作台时就会幂等创建并注册，不需要先新建会话。左侧标题为「助手空间 / Assistant space」。DSH 当前没有自定义工作区图标或独立分组 API，因此用名称和专属目录作区分，不参与项目语义；指定目录不存在/不可写时回退到专属工作区并在设置里报错。

打开「回执在聊天中显示」等于关闭隐藏通道：勾选期间，那个独占的聊天定义不再认领 `personal-bot/notification` 消息，回执不再隐藏，而是由 DSH 自带输入定义渲染成可见的上下文条目（user 角色但 source kind 非 user），不是普通用户气泡；默认关闭时，它们不进聊天，只进模型上下文。

这些偏好存在浏览器 `localStorage` 里，不写数据目录，也不跨浏览器共享。

### 这些界面不做的事

- 不改会话/工作区的归档、删除、重命名；这些仍由用户手动操作。抽屉唯一的写入是回答未决问题。人设也要求助手不要代做归档/删除/重命名。
- 不接渠道、不编辑 cron、没有完整记忆页（未使用的页面组件见[开发与测试](#开发与测试)）。
- 启动页的标记里确实有状态栏和「查看工作台」按钮，但样式表把两者都隐藏了（`.pb-launch-rail{display:none!important}`、`.pb-launch-top{display:none}`）。所以在启动页上，抽屉只能靠「打开已有 Personal Bot 对话时自动打开」或对话头操作项进入。

## 输入框里的 `@` 项目

`client.js` 额外注册了一个输入触发源：

```js
{ trigger: '@', name: 'personal-bot-project', order: -1, showGroupTitle: false }
```

- **作用范围** —— 只在预设 projection 为 `personal-bot` 的会话里参与；其他会话调用 `candidates()` 直接得到 `[]`。
- **候选来源** —— Host 的工作区清单。查询串先 trim 再转小写；工作区标题或完整路径包含查询串即命中；空查询列出全部。每行标签是工作区标题（缺失时用路径最后一段），描述是路径最后一段，使用 folder 图标，分组标题为「项目 / Projects」。
- **无匹配** —— 只返回一行不可插入的行，标签为「没有匹配的项目 / No matching project」（value 为空；选中不会产生 token）。
- **token 形态** —— 选中时发出一次原子插入：`{ source: 'personal-bot-project', ref, label, appearance: 'folder', clipboardText: '@<标题>' }`，其中 `ref` 是 JSON `{kind: 'project', path, title}`。codec 把 token 序列化成消息里的 `@project <标题> (<路径>)`；复制 chip 得到 `@<标题>`。
- **多项目** —— 每次选择插入一个独立 token，同一条消息里可以有多个，顺序即插入顺序；单次选择不支持多选。
- **与文件/会话补全的关系** —— 这是**额外**的 `@` 源。本插件不注册、不替换、也不重排 DSH 自带的文件/会话源；DSH 在输入框弹层里合并已注册的源。分组之间的具体排序是 Host 行为，本包不做保证。

单元测试覆盖候选列表、仅 Personal Bot 会话生效、无匹配行、选中载荷和序列化。

## 待决问题状态机

需要用户回答的问题**不是**对话里的一句话，而是活跃事项简报里的一行持久记录；抽屉只是这行记录的视图：

```text
personal_bot_ask_user
        │  一次原子操作：记录 + 发出
        ▼
      open ── 抽屉 POST /answer ──▶ answered（+ answer、answeredAt）
        │
        ├── personal_bot_question_update ──▶ shelved（+ reason）
        ├── personal_bot_question_update ──▶ expired（+ reason）
        └── 再次追问（≤ 3 次）──▶ open，askedCount + 1，lastAskedAt
```

行结构：`{id, question, status, askedCount, lastAskedAt, sessionId?, answer?, answeredAt?, reason?}`。`id` 对同一问题稳定；简报镜像会显示 `askedCount`、`lastAskedAt` 和 `id`，用户能看出是否被反复追问。

约束：

- **单一事实源**：只存在简报。抽屉过滤活跃事项和 `status === 'open'`，不维护自己的问题列表；`/state` 返回前会导入手改简报，所以手动补的 open 问题也能显示。
- **提问原子化**：`personal_bot_ask_user` 一次调用写入 open 行并在抽屉出现；写入失败则调用失败，不允许只在对话里问。
- **追问上限**：同一 open 问题最多追问 3 次，第 4 次直接拒绝；必须回答、搁置或过期。
- **结项闸门**：事项还有 open 问题时，任务不能标 `completed`/`canceled`/`closed_verified`；工具会拒绝，直到问题 answered/shelved/expired 或明确继续等。
- **软自检**：`personal_bot_question_audit` 扫描草稿里的问句（要不要/是否/建议你等），没有对应 open 行就告警；只提醒，不误杀普通陈述。
- **就地回答**：`POST /answer` 走同一条写回路径：状态变 answered、保存原文、重写简报，并以内部隐藏 followup 交给协调者（不在聊天里显示）；抽屉把该项移入“历史决策”并显示已记录。

`ask_user_question` 仍适合不需要长期跟踪的临时交互，但不能替代这套机制。

## 协调者工具

预设里的 `personal-bot-memory` 行加载 `dsh-personal-bot/tools`；`apply()` 把工具注册到该 Agent 的工具注册表，并返回有长度上限的 Markdown `text`（模型看到的就是这段文本）。它们不提供给其他预设。参数错误会抛成 `参数 <字段> ...`，便于模型读懂并修正。

| 工具 | 主要参数（`*` 为必填） | 结果 |
|---|---|---|
| `personal_bot_space_create` | `name*`、`goal*`、`projects[]`、`conventions[]` | 建立事项（含七节简报），返回 id 与修订号 |
| `personal_bot_space_list` | `includeArchived`、`limit`（1–50，默认 20） | 活跃事项、一句话进展与任务计数 |
| `personal_bot_space_get` | `spaceId*`、`taskLimit`（1–200，默认 20） | 完整简报、最近任务、最近 6 条核对记录、修订号 |
| `personal_bot_space_update` | `spaceId*`、`revision*`、`name`、`goal`、`projects[]`、`progress`、`suggestions[]`、`conventions[]`、`decisions[]`、`log[]`、`openQuestions[]`、`nextSteps[]`、`appendLog`、`status` | 写简报；返回新修订号，或带最新简报的冲突结果 |
| `personal_bot_task_add` | `spaceId*`、`title*`、`description*`、`doneWhen[]`、`agentName`、`sessionId`、`userWords`、`status` | 在事项下记录一次派发 |
| `personal_bot_task_update` | `taskId*`、`status`、`agentName`、`sessionId`、`title`、`description`、`doneWhen[]`、`report`、`note` | 更新任务；会跨所有事项查找该任务；事项还有 open 待决问题时拒绝 completed/canceled/closed_verified |
| `personal_bot_ask_user` | `spaceId*`、`question*`、`sessionId` | 原子记录并发出 open 问题（id、问过次数、最近提问时间），抽屉可见；同一 open 问题最多追问 3 次 |
| `personal_bot_question_update` | `spaceId*`、`questionId*`、`status*`（open/answered/shelved/expired）、`answer`、`reason` | 生命周期更新；answered 必须带答案，shelved/expired 必须带原因 |
| `personal_bot_question_audit` | `text*`、`spaceId` | 软自检：扫描草稿里的问句，与 open 列表比对；只告警，不阻断正常陈述 |
| `personal_bot_ledger_add` | `kind*`、`text*`、`replaces`（`correction` 必填）、`scope`、`expiresAt`（仅约束可用）、`note`、`askedCount` | 追加跨事项账本条目 |
| `personal_bot_ledger_list` | `kind`、`status`、`includeClosed`、`includeExpired`、`limit`（1–100，默认 40） | 按类型分组的现行条目 |
| `personal_bot_ledger_update` | `entryId*`、`text`、`replaces`、`scope`、`note`、`askedCount`、`expiresAt`、`status`（`active`/`shelved`） | 就地改写一条条目 |
| `personal_bot_ledger_close` | `entryId*`、`reason*`、`answer` | 置 `status: done`、`closeReason`、`closedAt`；答复会追加到 `note` |
| `personal_bot_verify_record` | `spaceId*`、`verdict*`、`taskId`、`sessionId`、`evidence[]`、`outstandingIssues[]`、`deliverables[]` | 记录一次独立核对 |
| `personal_bot_verify_amend` | `verificationId*`、`verdict`、`evidence[]`、`outstandingIssues[]`、`deliverables[]` | 修正已有记录，而不是删除重记 |
| `personal_bot_verify_list` | `spaceId*`、`limit`（1–20，默认 8） | 最近的核对记录 |
| `personal_bot_create_session` | `project*`、`task*`、`agentPreset`（standard/minimal/cordis/ptc）、`timeoutMinutes` | 在目标工作区新建**可见**会话，发送首条任务，返回 `sessionId`；创建后回读 cwd，与请求路径不一致则报告实际落点且不投递任务 |
| `personal_bot_session_send` | `sessionId*`、`text*`、`mode`（`queue`/`steer`，默认 `queue`）、`timeoutMinutes`（1–240，默认 15） | 向已有会话投递消息，并登记回执等待 |
| `personal_bot_ask_project` | `project*`、`question*`、`excludeSessionIds[]`、`timeoutMinutes` | 把进展问题路由到该项目最相关的已有会话 |
| `personal_bot_release_check` | `project*` | 只读的 npm/git 发布预检，返回 planToken |
| `personal_bot_release_apply` | `planToken*`、`confirmation*`、`confirmed*` | 执行已确认的发布序列并验证 |
| `personal_bot_dsh_inventory` | `includeEmpty`（默认 true） | 工作区及其会话（标题、id、在线标记、预设） |

### 事项与七节简报

事项是一件委托工作的容器：目标、可选的项目目录、固定简报、任务与核对记录。

| 章节 | 字段 | 内容 |
|---|---|---|
| 最新进展 | `progress` | 一句话进展（更新工具限制 30 字以内） |
| 推进建议 | `suggestions` | 建议，最多 2 条（工具校验每条 ≤120 字） |
| 约定 | `conventions` | 长期有效的规则 |
| 已定事项 | `decisions` | 影响整个事项的决策 |
| 进展 | `log` | `{date, summary, reportPath?}` 流水 |
| 待定问题 | `openQuestions` | `{question, status: open/answered/shelved, askedCount, answer?}` |
| 下一步 | `nextSteps` | 尚未派发的步骤 |

- `space_create` 从修订 1 开始，默认进展是「刚建立，尚未派发任务。」。
- `space_update` 必须带当前 `revision`。列表字段整体替换，`appendLog` 追加一条。修订过期时不会写入：工具返回 `conflict: true` 和最新简报，并提示模型先合并再用新修订重写。导入用户手改的镜像也会提升修订号，所以拿着旧修订的写入会输给用户的修改。
- `space_list` 默认只列 `active` 事项（`includeArchived` 可放开）；列出的每个事项都会先同步镜像。
- `space_get` 返回七节简报，外加最近 `taskLimit` 条任务（新的在前）和最近 6 条核对记录。

### 任务

`personal_bot_task_add` 保存标题、自包含的描述、`doneWhen`、可选的 `agentName`（子 Agent 的激活名，续派时用 `send_message`）、可选的 `sessionId`、`userWords` 和状态。状态集合：`queued`、`running`、`awaiting_user`、`completed`、`canceled`、`closed_takeover`、`closed_verified`（默认 `queued`）。`personal_bot_task_update` 可以改上述字段并附加 `report`/`note`；它会在所有事项里查找任务 id，找不到就报错。

### 账本

账本保存跨事项的长期记忆。类型：`correction`（纠正）、`constraint`（约束）、`open_question`（待答问题）、`context_gap`（待写决定）。代码强制的约束：

- `correction` 必须带 `replaces`（被否定的旧做法），新增和更新时都如此——丢掉它会被拒绝，坏规则不会落盘；
- `expiresAt` 只允许用于 `constraint`；
- `open_question` 的 `askedCount` 默认 0；
- 状态有 `active`、`superseded`、`done`、`shelved`；更新只接受 `active`/`shelved`，`ledger_close` 会置 `done`。

`ledger_list` 即使传了 `includeClosed`，也只会包含 7 天内关闭的条目；已过期的约束需要 `includeExpired` 才会列出。

### 核对记录

`verdict` 为 `pass`、`pass_with_issues`、`rework`、`unverified` 之一。除 `unverified` 外必须有证据；`rework` 还必须至少有一条 `outstandingIssue`。`deliverables` 是 `{path, role}`，role 为 `deliverable` 或 `evidence`。记录结论时也会移动关联任务：`pass`/`pass_with_issues` → `closed_verified`，`rework` → `running`（已取消或已被接管的任务除外）。每个事项最多保留最近 100 条记录；`verify_amend` 就地修改并保留原 id。

### 项目路由：盘点、续接、问进展

- `personal_bot_dsh_inventory` 列出每个工作区及其会话：标题（没有标题时用会话 cwd）、id、在线标记、预设。每个工作区最多列 30 个会话，超出的只给数量；不属于任何工作区的会话归到「未分组会话」。它依赖 `workspaceRegistry`，不做任何写操作。
- `personal_bot_session_send` 向**已有**会话投递（绝不新建）。它依赖 `sessionController`；`mode: queue` 追加到当前轮之后，`mode: steer` 打断当前轮。投递前先登记回执等待；如果 Host 没装通知监听，工具会在结果里说明。
- `personal_bot_ask_project` 先按规范化后的精确路径或标题解析项目，否则按路径后缀/包含或标题包含匹配。候选来自该工作区的会话，并排除：调用方会话、`excludeSessionIds` 里的 id、header origin 为 `subagent` 的会话。只要存在非 `personal-bot` 预设的候选，就只在这些里选。每个候选按**标题 + 最近 12 条 surface 事件 + 工作区路径**做确定性关键词打分，返回命中词；相关性优先，运行中/更新时间只用于同分排序。工具会最多自动问 3 个候选，并判断回答质量（空、拒绝、过短、缺少问题的核心关键词都算不合格）；不合格时用“原问题 + 上次回答”重新排序剩余候选，而不是机械取列表下一条。结果会报告选中会话、命中/运行/活跃理由、回答和尝试记录；全部失败时列出每条已问会话及回答。没有通知监听器时退回单次非阻塞投递并说明。没有匹配工作区时列出可用项目标题；没有候选会话时明说无人能答。协调者不应改为自己扫项目文件。

### 子 Agent 派发与续派

`subagent` 来自预设里的 `tool-subagent` 行，不是本包提供的工具。Personal Bot 派活时把 `cwd` 设为项目路径、`agent_preset` 设为允许的随附预设之一（`standard`、`minimal`、`cordis`、`ptc`，默认 `standard`），**永远不会**用 `personal-bot`，避免子 Agent 继承协调者人设和记忆工具。续派用 `send_message` 发给子 Agent 的激活名；停止用 `interrupt_agent`。`personal_bot_task_add` / `personal_bot_task_update` 记录派了什么、回了什么。

### 上下文纪律

人设要求 Agent 先读摘要（`space_list`、`ledger_list`），而不是每轮把所有简报都读进上下文；预设挂载了压缩和工具结果裁剪（超过 8192 字符的结果裁剪为 4096 头 + 1024 尾）。

### `/personal-bot` 命令

在可用时注册到 Host 命令服务（预设作用域内）。它输出一份总览：活跃事项及其进展与待答问题数、最多 4 条待答问题、最多 6 条现行账本条目（带类型标签）、状态文件损坏时的恢复提示，以及简报目录路径。

### 发布检查与发布执行

`personal_bot_release_check` 是只读的。给定项目路径或工作区名，它解析包目录（项目根 `package.json`，否则 `containers/` 或 `packages/` 下第一个 `package.json`），读取 name/version，然后执行 `npm config get registry`、`npm whoami`、`npm view <name> version`、`npm view <name>@<version> version`、`git status --porcelain`、`git rev-list --count` 的领先/落后、`git tag --list`、`git remote get-url origin`，并查找 `CHANGELOG.md`。它返回计划、下一步、一次性 `planToken`（20 分钟过期）和精确确认串：

```text
PUBLISH <name>@<version> -> <registry>
```

`canApply` 为真的条件只有四个：npm 已登录、该版本未被占用、git 工作区干净、registry 是 `https://registry.npmjs.org`。

`personal_bot_release_apply` 需要该 `planToken`、完全一致的确认串，以及 `confirmed: true`。它会重新校验包名/版本、npm 登录、registry 仍是同一个官方源、工作区干净、`v<version>` tag 不存在；token 在任何不可逆步骤之前就被消耗。随后按情况执行：`npm run build`（仅当 `package.json` 有 build 脚本）、`git tag v<version>`、`git push origin HEAD`、`git push origin v<version>`、`npm publish --access public`、`gh release create v<version>`。结束后用 `npm view`、`git ls-remote --tags`、`gh release view` 验证；`gh` 失败会报告，但不会撤销已完成的发布。npm/git 失败会翻译成可执行建议（未登录/OTP/403/版本冲突/404/网络/镜像）。

必须由用户本人完成、工具绝不代做的动作：`npm login`、OTP/2FA 验证、保存 Access Token、确认不可逆发布、安装并登录 `gh`。工具不读取、不打印、不保存 token，并拒绝非官方 registry。

## 跨会话回执

`lib/notifications.js` 安装一个全局 `session/event` 监听（由包根 Host 行 `personal-bot-ui` 安装），并按目标会话在内存里维护等待者。当目标会话的那一轮结束——且只针对投递之后发生的轮次——等待者结算，并通过 `agent.followup(...)` 向发起会话注入一条消息：

```js
{
  role: 'user',
  source: { kind: 'personal-bot/notification', form: 'notice', summary: '跨会话回执' }
}
```

`client.js` 为这种 source kind 的 `user/message` 注册了一个**独占**聊天定义，且不返回视图节点，所以回执不出现在对话里。事件本身仍会进入模型上下文，并唤醒协调者去回复。打开「回执在聊天中显示」后，该定义不再匹配，回执不再隐藏，而是由 DSH 自带输入定义渲染成可见的上下文条目（user 角色但 source kind 非 user），不是普通用户气泡。

三种结果：

| 结果 | 消息 |
|---|---|
| 完成 | 「目标会话已完成」+ 结束原因 + 该轮最后一条非空助手消息的文本（拼接其中的 text 部分，最多 6000 字符；没有文本时是「（目标会话没有返回文本结论）」） |
| 失败 | 「目标会话结束，但未成功」+ 原因标签：`失败：<message>`、`被中断`、`被阻塞`、`达到输出上限`、`被中断（恢复时补记）` 或 `结束（<kind>）` |
| 超时 | 「目标会话仍在运行」——已等待约 N 分钟，并明确说明**不是**成功。等待者仍然保留：如果目标之后才结束且仍在等待，还会再收到一条最终完成/失败回执 |

如果发起会话的 Agent 已经不存在，回执会被静默丢弃——本包绝不会退化成可见的用户气泡。等待者存在 Host 进程内存里，重启会丢失未结算的回执。要让模型看到回执，`sessionController`（用于投递）和包根监听（用于回传）都必须存在；缺任意一个，`session_send` 都会在结果里说明本次不会自动回传。

## 存储与数据

全部在本机，每个 DSH home 一个目录：

| 路径 | 内容 |
|---|---|
| `state.json` | 版本、时间戳、`spaces`（简报、任务、核对记录）、`ledger` |
| `spaces/<spaceId>.md` | 人类可读的七节简报，一个事项一个文件 |
| `activation.json` | 工具半注册全部成功后写的健康标记：`version`、`activatedAt`、`pid` |
| `client.json` | Web 模块在浏览器里加载时写入（`loadedAt`） |
| `client-action.json` | 最后一次页面动作（路由存在，但当前客户端只 POST `client-loaded`，见下） |
| `state.json.corrupt-<timestamp>` | 无法解析的状态文件备份 |
| `spaces/<id>.md.user-edit-<timestamp>.md` | 无法识别的简报文件备份 |

路径解析：工具半优先用预设行里的 `config.dataDir`，否则 `$DSH_HOME/personal-bot`，再否则 `~/.dsh/personal-bot`。Web Host 半始终解析 `$DSH_HOME`/用户目录，不读那个配置，所以除非同时改页面，不要设 `dataDir`。数据按 home 共享，不按 profile 隔离。

### 简报镜像

每次写事项都会渲染成下面这种固定形状：

```markdown
# <事项名>

目标：<目标>

## 最新进展
- <进展>

## 推进建议
- ...

## 约定
- ...

## 已定事项
- ...

## 进展
- 2026-12-09 <摘要>（报告：<reportPath>）

## 待定问题
- <问题>（answered）（答：<答复>）（问过 N 次）

## 下一步
- ...
```

空章节保留标题但不带条目。解析器会忽略不认识的 `##` 标题；一个七节标题都没有的文件不算简报。

### 手工编辑与合并行为

- 只有 Agent 工具经由 `syncSpaceEdits` 读写时才会导入——即 `space_list`、`space_get`、`space_update`、`verify_list` 和 `/personal-bot` 总览。没有文件监听。
- 文件内容哈希与存储的 `briefHash` 不同时，解析出的字段替换对应章节，修订号 +1，写入 `updatedAt` 和 `userEditedAt`，并重写规范镜像。
- 只改 CRLF 会先规范化为 LF 再算哈希，所以仅换行符变化不算编辑。
- 无法识别的文件按内容哈希只备份一次（`spaces/<id>.md.user-edit-<timestamp>.md`），然后用 `state.json` 修复；被拒绝的哈希会被记住，反复读取不会产生更多备份。
- 因为导入会提升修订号，拿着旧修订的 Agent 写入会得到带最新简报的冲突结果，而不是覆盖用户的修改。在 Agent 合并并重试之前，用户的修改始终优先。

### 并发与持久化

- 所有写入都走 `MemoryStore.mutate`，每个 store 实例用 promise 链串行化「读-改-写」；操作失败不会提交。
- `state.json` 原子替换：先写 `state.json.<pid>.tmp`，再 rename（Windows 上失败则先删后 rename）。
- 状态解析一次后缓存在内存；Host 运行期间别的进程改 `state.json`，工具不会感知。Web Host 半每次请求都重读文件，所以页面能反映工具写入。
- 无法解析的 `state.json` 会被改名成 `state.json.corrupt-<timestamp>`，store 以空状态重启并带上 `recovered` 标记（由 `/personal-bot` 呈现）。
- 一个数据目录只跑一个 DSH 进程。两个 Host 指向同一个 home 会互相覆盖 `state.json`。

### Host HTTP 路由

`personal-bot-ui` 行注册前缀路由 `/plugins/dsh-personal-bot`：

| 路由 | 方法 | 行为 |
|---|---|---|
| `/state` | GET/HEAD | 快照：`ok`、`generatedAt`、`dataDir`、`missing`、`recovered`、`spaces`（活跃在前，再按 `updatedAt` 倒序）、`ledger`（按 `updatedAt` 倒序）；若某个简报文件比 `state.json` 新，先导入可识别的手改内容；镜像簿记字段会被剥离 |
| `/version` | GET/HEAD | `{ok, apiVersion, capabilities: ['state','answer','brief-sync']}`；客户端加载抽屉时探测；Host 较旧则提示重启并禁用内联回复 |
| `/answer` | POST | `{spaceId, question (或 questionId), answer, fallbackSessionId?}`；把 `answered` 与答案写回简报，有绑定任务会话（或 fallback Personal Bot 会话）时投递答复，并返回 `delivered`/`deliveryError`；body 上限 64 KiB |
| `/client-loaded` | POST | 写 `client.json` |
| `/client-status` | GET/HEAD | `{ok, known, clientPath, marker}`，Web 模块的诊断信息 |
| `/client-action` | POST | 写 `client-action.json`（请求体上限 16 KiB） |

来自其他 origin 的请求返回 403（缺少 `Origin` 视为本地工具，放行）；`/state` 上的非 GET/HEAD 返回 405；`/answer` 只接受 POST；未知路径返回 404。所有响应都是 `Cache-Control: no-store`。

旧 Host 没有 `/answer` 路由：`POST /answer` 会落到通用 GET-only handler，返回 405 和内部文本 `GET only`。前端把 404/405（或 `GET only`）视为版本不匹配，显示 **界面与后台版本不一致，请重启应用后再试**，不把内部字符串露给用户。`/version` 缺失或不匹配时，回复控件置灰，抽屉会列出其他依赖后台的能力（内联回复、发布执行、新建可见会话、按项目问话）需要重启恢复。

## 已知限制

- 启动页的状态栏和顶部状态按钮被 CSS 隐藏，所以全新用户只能通过对话头操作项进入抽屉；抽屉只在从入口打开已有 Personal Bot 对话时自动打开。
- 抽屉宽度：插件只在首次加载时把宽度设为 300 px，之后完全交给 DSH 右栏；拖拽和宽度持久化是 DSH 行为，通过本插件也到不了更窄的宽度（例如 260 px）。
- 提醒时间偏好只被保存，没有任何代码消费；本包不会据此定时提醒。
- 渠道行只是占位，无法接入。
- 设置和记住的 Personal Bot 会话 id 都在 `localStorage`，按浏览器 profile 隔离。
- 回执是 Host 进程内存：重启会丢未结算的回执；发起会话不存在时回执被丢弃。
- `@` 项目源是单选源，不提供多选。
- `personal_bot_ask_project` 和 `personal_bot_session_send` 只负责路由，不会替目标会话总结或核对答案。
- 发布工具在 Host 进程里同步执行 `npm`/`git`/`gh`（`execFileSync`），执行期间会阻塞（build/publish 超时 300 秒，push 180 秒，`npm view`/`npm whoami` 检查 30 秒）。
- 只接受 npm 官方 registry；其他源会被拒绝，而不是做兼容翻译。
- 包发现只查项目根或 `containers/`、`packages/` 下的第一个包；其他 monorepo 布局找不到。
- 任务在 `state.json` 里无上限；核对记录每事项上限 100 条。目前未挂载的记忆页只渲染有限切片：最近 30 个任务、8 条核对、60 条账本。
- 抽屉与启动页默认是只读视图；抽屉唯一的写操作是回答未决问题，归档/删除/重命名仍需用户手动操作。
- 当前客户端不再写 `client-action.json`：`recordAction` 辅助函数还在，但没有任何调用点，页面只会 POST `client-loaded`。

## 本仓库未验证项

以下行为在代码里实现、并有基于桩的单元测试，但写这份 README 时没有在真实 DSH 会话里跑过：

- 完成、失败、超时三种情况的真实端到端回执（模型看得到、聊天里看不到）；
- `personal_bot_ask_project` 和 `personal_bot_session_send` 对真实运行中会话的投递，包括 `steer` 模式；
- `personal_bot_create_session` 对真实工作区新建可见会话并投递首条任务；
- 抽屉里的就地回答（`POST /answer`）对真实 open 问题：简报写回与真实会话投递；
- `personal_bot_ask_user` / `personal_bot_question_update` / 结项闸门对真实运行中的 agent（含最多 3 次追问与软自检）；
- `/state` 在运行中的 Host 上导入真实手改 `spaces/<id>.md`；
- 真实输入框里的 `@` 项目弹层（与文件/会话候选的相对位置、chip 编辑、删除）；
- 窄于 900 px 视口下的抽屉浮层，以及 980/760 px 以下的视觉布局；
- 勾选「回执在聊天中显示」后，已经收到的回执是否无需刷新就可见（match 函数在事件发生时读取存储的偏好，但消息渲染时机属于 Host 行为）；
- `personal_bot_release_apply` 对真实 registry、真实 tag push 和真实 `gh release` 的执行；目前只测了确认串和失败翻译；
- 「哪类改动必须重启」的精确边界：本包自己的进度记录写着新增 Host 工具需要重启一次，而安装结果里的 `application` 状态才是权威信号。请在新会话里验证。

## 开发与测试

| 文件 | 作用 |
|---|---|
| `index.js` | 包根锚点；从 `ui-host.js` 重新导出 `apply`、`inject`、`name` |
| `ui-host.js` | Host 行：前缀路由、快照 + 回答端点、安装通知监听 |
| `client.js` | 浏览器模块：词典、CSS、启动页、抽屉、对话头操作、`@` 源、隐藏回执定义、槽位注册 |
| `tools.js` | 预设工具半：22 个工具、`/personal-bot` 命令、激活标记 |
| `lib/store.js` | 状态结构、简报 Markdown 格式化/解析、串行写入、摘要渲染 |
| `lib/notifications.js` | 跨会话等待者与内部回执 |
| `lib/release.js` | 确认串、确认校验、失败翻译 |
| `cordis.patch.yml` | bundle patch：锚点行 + 预设声明 |
| `locale/{zh,en}.json` | 插件管理器的标题/描述/detail 元数据 |
| `docs/DETAIL.md`、`docs/DETAIL.zh.md`、`docs/preview.svg` | 插件管理器里的详情页图片 |
| `test/*.test.js` | 单元测试 |

应用内文案**不是**从 `locale/*.json` 读的：运行时词典在 `client.js` 里（`const zh = {...}` / `const en = {...}`）。`locale/*.json` 只用于插件管理器元数据。

`client.js` 是通过 `window.__ModuleLoader__` 注册的普通浏览器脚本；Host 两半是 ESM。没有构建步骤。

### 命令

```sh
npm test        # node --test "test/*.test.js"
npm run check   # node --check index.js && node --check lib/store.js
```

`npm test` 目前运行 7 个文件、37 个测试：

| 文件 | 覆盖内容 |
|---|---|
| `test/store.test.js`（21） | 事项创建/列表/读取/更新、修订冲突、字段上限、手改镜像导入、无法识别简报的备份、状态损坏恢复、账本约束与回滚、核对规则、任务挂载、`/personal-bot`、激活标记与 `package.json` 版本一致性、盘点、`session_send`、`ask_project`、`create_session`（含 cwd 回读不一致）、持久提问/生命周期/结项闸门 |
| `test/hitl.test.js`（2） | 问句式识别、未落简报的告警、已覆盖问句与普通陈述不误报 |
| `test/client.test.js`（1） | 用桩 React/slots/locale 启动客户端工厂：词典注册、左侧入口（`order -1`）、启动页、抽屉标签与标题、对话头按预设门控、隐藏回执定义（`exclusive`、无视图节点）、`@` 源的作用范围/候选/无匹配/选中/序列化 |
| `test/notifications.test.js`（2） | 完成回执、失败回执、超时「仍在运行」、超时之后迟到的最终回执、隐藏 source kind |
| `test/release.test.js`（2） | 精确确认串与校验、未登录/OTP/403/409/网络失败翻译 |
| `test/ui-host.test.js`（7） | 快照过滤/排序与簿记字段剥离、客户端标记、origin/方法/路由拒绝、状态文件缺失、手改简报导入 + 就地回答写回/投递、版本/能力握手与非 POST answer 拒绝、助手工作区创建与项目目录校验 |
| `test/routing.test.js`（2） | 相关性压过运行中、可解释关键词命中、拒绝/npm 局部回答被拒、真实进度通过 |

如果你的环境不允许测试运行器派生进程（受限沙箱下常见的 `spawn EPERM`），可以逐个文件在进程内运行，例如 `node test/store.test.js`。

### 代码债

- `client.js` 里仍保留完整的记忆页（`MemoryPage`，带工作区/会话/事项/账本/设置五个标签）及其辅助组件（`WorkspaceGrid`、`SessionGroups`、`CommandBox`、`SuperChats`）。当前模块没有注册它，所以永远不会渲染；抽屉取代了它。
- `STATUS_TAB_IDS`/`statusTabIds` 描述的就是这个未使用的页面。
- 两个运行时词典都缺少 `verifications` 标签键，那个组件若重新挂载会直接打印原始 key。
- `recordAction` 没有调用点（见「已知限制」）。

## 许可证

MIT，见 [LICENSE](LICENSE)。
