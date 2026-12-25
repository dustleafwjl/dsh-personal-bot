# dsh-personal-bot

> English: [README.en.md](README.en.md)

一个 DeepSeek Harness（dsh）插件包，新增 **Personal Bot**：一个协调者型 Agent 预设，以及围绕它的 Web 界面。目标用法是一条长期单线对话，而不是一堆会话标签：你说清目标，Personal Bot 把它记成一个「事项」，把真正的活派给子 Agent（可以跨项目），独立核对回传结果，并把长期结论落到磁盘。右侧抽屉显示现在在跑什么、在等你什么。

它提供：

- **Personal Bot** Agent 预设（id `personal-bot`），带协调者人设与工具集；
- 左侧栏入口和「新会话式」启动页；
- 对话头操作项和右侧 **工作台** 抽屉；
- 28 个 `personal_bot_*` 工具和 `/personal-bot` 命令；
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
| dsh | `^0.4.0-alpha.1`（`engines.dsh`；当前安装版本 `0.4.0-alpha.1`） |
| Node.js | `^24.22.3 \|\| >=26.13.1`（`engines.node`，与 DSH 0.4 一致） |
| 客户端 | Web；`dsh.client.platform` 为 `"web"`，模块以 `immediately: true` 注入 |
| 系统 | Windows 使用 `pwsh` 工具与 `npm.cmd`；其他平台使用 `bash` 与 `npm` |

### 当前兼容范围：DSH 0.4.0-alpha.1

`engines.dsh` 声明 `^0.4.0-alpha.1`，下限就是本轮实测的当前安装版本；不再声明兼容 0.2.x 或 0.3.x。升级到 0.4 时，本包实际迁移了这些破坏性接口：

- Host 工作区实体不再有 `path`，改从 `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)` 读取默认环境主目录；Web `WorkspaceView.path` 仍由 DSH 提供；
- `tokenMeter.measure()` 不再携带窗口，改用 `tokenMeter.contextPressure(session).contextWindow`；最近活跃时间改用 `readSurface().events[].time`；
- 浏览器关联服务键改为 `remote:agentPresets`，属性访问仍为 `ctx.remote.agentPresets`；
- `compaction-basic` 显式设置 `retainTail: true`，否则 DSH 0.4 默认改为在检查点里引用近期对话，`retainRatio` 不生效；
- Cordis 4.2 要求插件 `apply` 返回 `void`；模型工具 schema 去掉了 DSH 0.4 JSON Schema 子集不支持的 `minimum`/`maximum`（边界仍由运行时代码校验）；
- `subagent` 模型工具不再接受 `cwd`：项目工作改由 `personal_bot_create_session` 投递到目标工作区的可见会话；模型工具参数仍叫 `agent_preset`（预设配置键是 `agentPreset`）。

Node.js 范围与 DSH 0.4 保持一致（本机实测 v26.14.0）。三个 `peerDependencies`（`dsh-agent`、`dsh-llm`、`dsh-session-projection`）均为 optional，并同步到 `^0.4.0-alpha.1`；按 DSH 的规则，manifest 同时有 `engines.dsh` 时由它单独决定插件版本兼容性。客户端模块仍由 Host 扫描注入，没有构建步骤。

## 安装与启用

1. 把本包目录作为 bundle 安装到需要 Personal Bot 的 profile。两种等价方式：
   - **Plugins（插件）→ Add plugin（添加插件）**，选择本地目录；或
   - 用 `plugin_manager` 工具，`action: install_bundle`，`target` 填本包的绝对目录。

   本包发布到 npm 官方源；当前版本为 `dsh-personal-bot@0.2.0`，本地目录安装同样使用 0.2.0。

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

内容（从上到下）：

1. **顶部与数据状态** —— 刷新（`↻`）、设置（`⚙`）、关闭（`×`）。Host 握手失败、请求超时、`state.json` 丢失/损坏、上下文过期/不可用、未迁移或全新安装都会显示横幅；其中状态文件错误会给出备份路径和 `state-errors.log` 路径。上下文行的 `stale` 只表示“从未采样”或“超过 10 分钟没有新采样”；`ledgerRevision` 变化显示为“台账有更新，下一轮会重新注入”，不再误报过期。`percent` 缺失显示 `—` + “尚无采样”，真实 `0%` 仍显示 `0%`。
2. **正在运行 / Running now** —— 运行中的任务和会话。任务时长优先用 `updatedAt` 估算，会话用实时 `startedAt`；点击任务/会话行打开对应会话。
3. **待处理 / Needs you** —— 待决策会话、简报里 `open` 的问题、未答复消息、待验收任务。超过 8 条折叠，可展开；问题显示等待时长，未答复可复制到输入框或忽略（忽略需二次确认）。
4. **决定 / Decisions** —— 候选和 active 决定。候选数量在标题旁单独显示；默认先显示 8 条，可展开；候选可确认/忽略（均需二次确认），active 可取代。展开后显示完整正文、来源、范围（空间名或项目路径）；不再只显示字面 `project` 或裸 space id。
5. **待办 / Todos** —— 排队的任务和简报里的 next steps，默认显示 8 条，可展开。
6. **空状态** —— 每个空区块都给出下一步提示，而不是只留一句话。

**历史决策区已从工作台移除。** 文档不再承诺它：v2 的 `/decisions` 是决定账本（active/candidate/retired），不是“已回答问题”的历史；`test/client.test.js` 也明确断言历史区已删除。回答后的反馈改为：成功只提示“已记录回答”；`delivered: false` 只提示“已写回简报、但未投递到会话”，不会再先成功再报错。简报里已有的问题会从“未答复”区按问题文本去重，避免同一问题以两个入口出现。

等待区的数据来自 `/state` 快照。Host 路由发现某个 `spaces/<id>.md` 比 `state.json` 新时，会先导入可识别的手改内容再返回；没有文件监听器，但 5 秒轮询会拉到。过滤条件是有意的：`space.status === 'active'`、`question.status === 'open'`，且问题必须出现在解析后的简报里。

就地回答：`POST /answer`，请求 `{spaceId, question, questionId?, fallbackSessionId?, answer}`。它把问题改为 `answered`、保存原始答案、重写简报，然后把答复作为 `personal-bot/notification` 类型的 **内部 followup** 交给协调者；这条消息进入模型上下文，但被与跨会话回执相同的独占聊天定义隐藏，不会在对话里出现用户气泡。没有在线 agent 接收时返回 `delivered: false`，界面只显示未投递提示，不假装成功。答复文本不会被执行成命令。

数据安全：`state.json` 不存在时先区分“全新安装”和“曾经有数据但读不到”。只有目录确实为空才允许初始化；有 `.state-initialized`、`.backup/*`、`spaces/*.md`、`state.json.*`、`context-log.jsonl` 或 `state-errors.log` 任一项，就抛 `STATE_MISSING`，停止读写并在工作台告警。损坏的 JSON 抛 `STATE_CORRUPT`，原文件保留并复制到 `state.json.corrupt-<hash>`。每次写盘前自动复制到 `.backup/auto-<时间戳>-<后缀>/state.json`，保留最近 10 份；备份失败则 `STORE_BACKUP_FAILED` 中止写入。需要恢复时先停止 DSH、保留整个数据目录，再把最近一份可用的 `.backup/auto-*/state.json` 复制回 `state.json` 后启动，不要用空状态覆盖原文件。

头部操作：刷新（`↻`）、设置（`⚙`）、关闭（`×`）。页面可见时每 5 秒重新拉取一次 Host 快照。抽屉的写操作包括回答、验收/返工、决定确认/忽略/取代、工作区设置；全部要求 Host 就绪，未迁移时禁用并显示迁移横幅。归档、删除、重命名仍在左侧栏手动操作。

宽度：抽屉按视口比例展开，宽度为 `clamp(360px, 32vw, 560px)`，即 32vw 被夹在 360–560 px 之间（1440 宽视口约 461 px，1920 宽视口 560 px）。每次页面加载都会重新写入该宽度（窄屏除外；旧实现只在浏览器首次加载时写一次，之后 DSH 右栏会回落到 45vw）；每次打开抽屉前，如果视口尺寸变了也会重新夹取，同一尺寸下用户拖拽的宽度保留到下一次视口变化。窄于 900 px 时不写像素宽度，仍沿用原有全屏浮层行为：通过「显示」路径（启动页/自动打开）打开时请求布局以浮层方式打开；对话头切换只打开标签页。

### 设置（齿轮）

齿轮点击后打开**居中模态对话框**（遮罩、Esc/点遮罩/关闭按钮关闭；打开时焦点进入关闭按钮，Tab 在对话框内循环，关闭后焦点回到齿轮，抽屉滚动位置不变）；窄屏下变为全屏 sheet。弹窗保留现有分组：助手与通知、接入渠道、助手工作区、数据与诊断。

| 分组 | 内容 | 状态 |
|---|---|---|
| 助手与通知 / Assistant and notifications | 「回执在聊天中显示」勾选框 | 有效；存于 `localStorage['personal-bot.show-receipts']` |
| | 「提醒时间偏好」下拉：不提醒、每天 09:00、每天 18:00 | 存于 `localStorage['personal-bot.reminder']`；本包不调度提醒，设置里已明确提示“仅保存偏好” |
| 接入渠道 / Channels | 微信、邮件、其他 IM | 全部禁用并标「尚未接入」；分组下明确提示“渠道接入尚未实现，以下仅为占位” |
| 数据与诊断 / Data and diagnostics | 数据目录路径与复制按钮 | 路径来自 `/state` 快照 |
| 助手工作区 / Assistant workspace | 「使用专属工作区」或「指定已有项目目录」；选项目时必须先在下拉框明确选择，不会自动绑定第一个项目 | 存于 `localStorage['personal-bot.workspace-mode']` / `['personal-bot.workspace-id']`；仅影响新建会话，已有会话不移动。保存失败保留原选择并报错，成功显示提示 |

专属工作区位于 dsh 数据主目录下的 `personal-bot-workspace`；插件加载或首次打开工作台时就会幂等创建并注册，不需要先新建会话。左侧标题为「助手空间 / Assistant space」。DSH 当前没有自定义工作区图标或独立分组 API，因此用名称和专属目录作区分，不参与项目语义；指定目录不存在/不可写时保留用户上次保存的选择并报错，不会静默改回专属工作区。

打开「回执在聊天中显示」等于关闭隐藏通道：勾选期间，那个独占的聊天定义不再认领 `personal-bot/notification` 消息，回执不再隐藏，而是由 DSH 自带输入定义渲染成可见的上下文条目（user 角色但 source kind 非 user），不是普通用户气泡；默认关闭时，它们不进聊天，只进模型上下文。

这些偏好存在浏览器 `localStorage` 里，不写数据目录，也不跨浏览器共享。

### 这些界面不做的事

- 不改会话/工作区的归档、删除、重命名；这些仍由用户手动操作。抽屉会回答、验收/返工、确认/忽略/取代决定、保存工作区设置，但不会代做归档/删除/重命名。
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
- **就地回答**：`POST /answer` 走同一条写回路径：状态变 answered、保存原文、重写简报，并以内部隐藏 followup 交给协调者（不在聊天里显示）；抽屉只显示“已记录回答”，不再移入已删除的历史区。`delivered: false` 时只显示“已写回简报、但未投递到会话”。

`ask_user_question` 仍适合不需要长期跟踪的临时交互，但不能替代这套机制。

## 协调者工具

预设里的 `personal-bot-memory` 行加载 `dsh-personal-bot/tools`；`apply()` 把工具注册到该 Agent 的工具注册表，并返回有长度上限的 Markdown `text`（模型看到的就是这段文本）。它们不提供给其他预设。参数错误会抛成 `参数 <字段> ...`，便于模型读懂并修正。

| 工具 | 主要参数（`*` 为必填） | 结果 |
|---|---|---|
| `personal_bot_space_create` | `name*`、`goal*`、`projects[]`、`conventions[]` | 建立事项（含七节简报），返回 id 与修订号 |
| `personal_bot_space_list` | `includeArchived`、`limit`（1–50，默认 20） | 活跃事项、一句话进展与任务计数 |
| `personal_bot_space_get` | `spaceId*`、`taskLimit`（1–200，默认 20）、`sections[]`、`sinceRevision`、`verificationLimit`（1–20，默认 6） | 只返回请求的节；`sinceRevision` 相同返回 `unchanged:true`；否则完整简报、任务与核对、修订号 |
| `personal_bot_space_update` | `spaceId*`、`revision*`、`name`、`goal`、`projects[]`、`progress`、`suggestions[]`、`conventions[]`、`decisions[]`、`log[]`、`openQuestions[]`、`nextSteps[]`、`appendLog`、`status` | 写简报；`decisions`/`conventions` 写入 ledger 后重新渲染，返回 `synced`；冲突时返回最新简报 |
| `personal_bot_task_add` | `spaceId*`、`title*`、`description*`、`doneWhen[]`、`agentName`、`sessionId`、`userWords`、`status` | 在事项下记录一次派发 |
| `personal_bot_task_update` | `taskId*`、`status`、`agentName`、`sessionId`、`title`、`description`、`doneWhen[]`、`report`、`note` | 更新任务；会跨所有事项查找该任务；事项还有 open 待决问题时拒绝 completed/canceled/closed_verified |
| `personal_bot_ask_user` | `spaceId*`、`question*`、`sessionId` | 原子记录并发出 open 问题（id、问过次数、最近提问时间），抽屉可见；同一 open 问题最多追问 3 次 |
| `personal_bot_question_update` | `spaceId*`、`questionId*`、`status*`（open/answered/shelved/expired）、`answer`、`reason` | 生命周期更新；answered 必须带答案，shelved/expired 必须带原因 |
| `personal_bot_question_audit` | `text*`、`spaceId` | 软自检：扫描草稿里的问句，与 open 列表比对；只告警，不阻断正常陈述 |
| `personal_bot_ledger_add` | `kind*`、`text*`、`sourceQuote*`、`sourceConversation*`、`replaces`、`supersedes[]`、`scope`、`evidenceRef`（`correction`/`constraint` 必填）、`expiresAt`（仅约束可用）、`note`、`askedCount` | 追加跨事项账本条目；重复 active 返回已有 id；active 上限 120 |
| `personal_bot_ledger_list` | `kind`、`status`、`scope`、`sinceRevision`、`includeCandidates`、`includeClosed`、`includeExpired`、`limit`（1–100，默认 40） | 按类型分组的现行条目；`sinceRevision` 相同返回 `unchanged:true` |
| `personal_bot_ledger_update` | `entryId*`、`text`、`replaces`、`scope`、`rationale`、`evidenceRef`、`note`、`askedCount`、`expiresAt`、`status`（`active`/`shelved`） | v2 下改 `text` = 新增 + 取代旧条目；其他字段可原地改并 `revision+1` |
| `personal_bot_ledger_close` | `entryId*`、`reason*`、`answer` | 置 `status: done`、`closeReason`、`closedAt`；答复会追加到 `note` |
| `personal_bot_verify_record` | `spaceId*`、`verdict*`、`taskId`、`sessionId`、`evidence[]`、`outstandingIssues[]`、`deliverables[]` | 记录一次独立核对 |
| `personal_bot_verify_amend` | `verificationId*`、`verdict`、`evidence[]`、`outstandingIssues[]`、`deliverables[]` | 修正已有记录，而不是删除重记 |
| `personal_bot_verify_list` | `spaceId*`、`since`、`verdict`、`limit`（1–20，默认 8） | 最近的核对记录与 `refs` |
| `personal_bot_decision_add` | `text*`（1–200）、`scope*`、`rationale`、`alternatives[]`、`sourceConversation`、`sourceQuote`、`sourceMessageId`、`evidenceRef`、`supersedes[]`、`origin` | 写一条权威决定；`scope` 只接受 `all`/`space:<id>`/`project:<绝对路径>`；重复 active 返回已有 id |
| `personal_bot_decision_supersede` | `entryId*`、`text*`、`reason*`、来源参数 | 新增决定并标记旧条目 `superseded` + `supersededBy`，不原地改写 |
| `personal_bot_decision_confirm` | `entryId*`、`text?`、`sourceQuote?`、`sourceMessageId?` | 把 miner 候选升级为 active |
| `personal_bot_recall` | `query`、`mode`（`state`/`history`）、`scope`、`kind`、`status`、`since`、`limit`（1–10，默认 5） | 带来源的检索结果；history 不可用时报 `RECALL_HISTORY_UNAVAILABLE` |
| `personal_bot_context_status` | 无 | 压力、状态包大小/哈希、注入与压缩次数；无 meter/usage 时报 `CONTEXT_METER_UNAVAILABLE` |
| `personal_bot_state_check` | 无 | 重复/孤儿/视图不一致/候选检查；只报告不删除 |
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
- `personal_bot_ask_project` 先按规范化后的精确路径或标题解析项目，否则按路径后缀/包含或标题包含匹配；DSH 0.4 下路径来自 `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)`，旧版 `workspace.path` 仅在缺少环境接口时作为回退。候选来自该工作区的会话，并排除：调用方会话、`excludeSessionIds` 里的 id、header origin 为 `subagent` 的会话。只要存在非 `personal-bot` 预设的候选，就只在这些里选。每个候选按**标题 + 最近 12 条 surface 事件 + 工作区路径**做确定性关键词打分，返回命中词；相关性优先，运行中与最近活跃时间只用于同分排序，最近活跃取 `readSurface().events[].time`。工具会最多自动问 3 个候选，并判断回答质量（空、拒绝、过短、缺少问题的核心关键词都算不合格）；不合格时用“原问题 + 上次回答”重新排序剩余候选，而不是机械取列表下一条。结果会报告选中会话、命中/运行/活跃理由、回答和尝试记录；全部失败时列出每条已问会话及回答。没有通知监听器时退回单次非阻塞投递并说明。没有匹配工作区时列出可用项目标题；没有候选会话时明说无人能答。协调者不应改为自己扫项目文件。

### 子 Agent 派发与续派

`subagent` 来自预设里的 `tool-subagent` 行，不是本包提供的工具。DSH 0.4 的模型工具已移除 `cwd` 参数，子 Agent 从调用方会话目录启动，因此依赖目标项目目录的工作改用 `personal_bot_create_session` 投到对应工作区的可见会话；`subagent` 只承担不依赖目标目录的独立分析。`subagent` 的模型工具参数仍叫 `agent_preset`，可选预设由补丁的 `agentPreset` 配置键默认设为 `standard`，允许 `standard`、`minimal`、`cordis`、`ptc`，**永远不会**用 `personal-bot`，避免子 Agent 继承协调者人设和记忆工具。续派用 `send_message` 的 `agent` 参数发回子 Agent 名称（任务记录字段叫 `agentName`）；停止用 `interrupt_agent`。`personal_bot_task_add` / `personal_bot_task_update` 记录派了什么、回了什么。

### 上下文纪律

人设要求 Agent 先读摘要（`space_list`、`ledger_list`），而不是每轮把所有简报都读进上下文；预设挂载了压缩和工具结果裁剪（超过 8192 字符的结果裁剪为 4096 头 + 1024 尾）。

### 上下文管理（state v2）

长期会话不再依赖压缩摘要来记住决定。状态文件升到 `version: 2`，事实层与视图层分开：

- **台账是唯一权威**：`decision` / `correction` / `constraint` 只存在于 `state.ledger`；简报的 `已定事项` / `约定` 是由 ledger 按 `scope=space:<id>` 渲染的视图，不再独立编辑。`open_question` 仍在 ledger；事项问题仍在 `brief.openQuestions`。
- **写穿**：用户拍板/否决/长期边界由 `personal_bot_decision_add`（或 `ledger_add` 写 correction/constraint）写入；同一 `scope+kind+normalize(text)` 的 active 只允许一条，重复写入返回已有 id；active 上限 120。
- **状态包**：`lib/context-pack.js` 生成 A–F 六节的 `<state-pack>`，目标 4,000 字符、硬上限 6,000 字符；A/B/C 的决定 id 与 D 的问题 id 不允许丢失。`lib/context-inject.js` 在 `agent/pre-step` 把它作为隐藏的 `user` 消息追加到请求末尾（`source.kind = personal-bot/state-pack`，message source 不被 pairs 识别为用户问题）。首轮、hash 变化的新 turn、以及每次 `compaction/end` 后强制注入；同 turn 后续 step 不重复。
- **压缩配置**：`compaction-basic` 使用 `thresholdRatio: 0.58`、`retainTail: true`、`retainRatio: 0.08`、`maxTokens: 8192`；DSH 0.4 默认不再保留原始尾部，这里显式保留旧语义，摘要只作为安全网，与包冲突时以包为准。
- **预算**：单条工具结果 ≤8,000 字符（头 6,000 + 中间标记 + 尾 1,500）；单轮工具输出 ≤20,000 字符（第 N 个调用在读取前返回 `budgetExceeded`）；请求压力稳态目标 ≤60% W。
- **检索**：`personal_bot_recall` state 模式查 ledger（带 `sourceQuote`/`sourceMessageId`/`evidenceRef`），history 模式查当前会话事件并返回 `msg:<seq>` ref；不可用时报 `RECALL_HISTORY_UNAVAILABLE`。
- **对账**：`lib/reconcile.js` 检查重复、孤儿取代链、视图不一致、缺失 `vr_` 证据和候选超 50；迁移后、每次压缩后运行，只报告，不自动删除。`personal_bot_state_check` 返回同一报告。
- **候选**：`lib/context-miner.js` 在空闲 10 分钟后用当前路由抽取至多 3 条 `candidate`；引文必须逐字匹配、敏感信息拒绝、候选只出现在 F 节，必须通过 `personal_bot_decision_confirm` 才能 active。`ctx.llm` 不可用时记 `MINER_UNAVAILABLE`，不阻塞请求。

新 HTTP 路由（`apiVersion: 3`，能力 `decisions`/`context`/`state-pack`/`reconcile`）：

| 路由 | 说明 |
|---|---|
| `GET /state` | 旧字段不变；新增 `decisions`、`context`、`reconcile`、`migrationRequired`、`ledgerRevision`、`capabilities` |
| `GET /context` | 轻量轮询：压力、包大小/哈希、压缩次数；服务未加载返回 `enabled:false`，无计量返回 503 `CONTEXT_METER_UNAVAILABLE` |
| `GET /decisions` | `status`/`scope`/`limit`；默认 active + candidate |
| `POST /decisions` | 只写 `kind=decision`；默认 `origin=user`；重复返回 200 + `duplicate:true` |
| `POST /decisions/confirm` | 候选确认 |
| `POST /decisions/supersede` | 新增 + 取代旧条目 |
| `POST /decisions/retire` | 关闭条目并写原因 |
| `POST /answer` | 新增 `answerSource` 与 `answeredBy:'ui'`；原有字段与行为不变 |

迁移与回滚（一次性、可 dry-run）：

```bash
node scripts/migrate-context.mjs --dry-run
node scripts/migrate-context.mjs --apply
node scripts/rollback-context.mjs --yes
node scripts/context-selftest.mjs            # 8 项端到端自检
node scripts/context-demo.mjs                # 决定 → 3 次压缩 → 下一轮状态包
```

迁移会备份 `state.json`、`spaces/*.md` 和 `cordis.patch.yml` 到 `<dataDir>/.backup/context-v2-<timestamp>/`，把简报的已定事项/约定导入 ledger（`origin=migration`），旧 `replaces` 保留为 `legacyReplaces`，并重写简报镜像。回滚恢复备份并把预设换回 `cordis.patch.yml.pre-context`，保留 `context-log.jsonl` 与新增代码；重启 DSH 后生效。

运行时若读到 `version<2`，上下文管理进入只读：不注入状态包，`decision_add`/`recall`/`context_status` 报 `MIGRATION_REQUIRED`，既有 `space_*`/`ledger_*` 仍按 v1 工作。快速关闭注入：把 `personal-bot-context` 的 `config.enabled` 改为 `false` 并重启。

监控日志是数据目录下的 `context-log.jsonl`（追加写，1 MB 轮转保留一个 `.1`）：只写数字、hash、id 列表和事件名，不写正文或用户原话。`/context`、`personal_bot_context_status` 与日志可查 `inject` / `compact` / `status` / `inject_failed` 事件。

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
| `state.json` | `version`（v2）、时间戳、`ledgerRevision`、`spaces`（简报、任务、核对记录）、`ledger`、`miner`、`reconcile` |
| `spaces/<spaceId>.md` | 人类可读的七节简报，一个事项一个文件；已定事项/约定是 ledger 的视图 |
| `context-log.jsonl` | 上下文事件日志（`inject`/`compact`/`status`/`inject_failed`），1 MB 轮转保留 `.1`；不写正文 |
| `.backup/context-v2-<timestamp>/` | 迁移前备份：`state.json`、`spaces/*.md`、`cordis.patch.yml.pre-context`、`meta.json` |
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
- `## 已定事项` / `## 约定` 按集合替换同步 ledger：文本未变的保留；新增文本写成 `origin=user-edit` 的 decision/constraint；被删掉的 active 条目标记 `superseded` + `closeReason='user-edit'`（`supersededBy=null`）；只改措辞按“新增 + 取代旧条目”处理，不猜是否同一件事。
- 只改 CRLF 会先规范化为 LF 再算哈希，所以仅换行符变化不算编辑。
- 无法识别的文件按内容哈希只备份一次（`spaces/<id>.md.user-edit-<timestamp>.md`），然后用 `state.json` 修复；被拒绝的哈希会被记住，反复读取不会产生更多备份。
- 因为导入会提升修订号，拿着旧修订的 Agent 写入会得到带最新简报的冲突结果，而不是覆盖用户的修改。在 Agent 合并并重试之前，用户的修改始终优先。

### 并发与持久化

- 所有写入都走 `MemoryStore.mutate`。锁按 `dataDir` 进程级共享（`globalThis[Symbol.for('dsh-personal-bot.store-lock')]`），所以 `personal-bot-memory`、`personal-bot-context`、`personal-bot-ui` 的多个 store 实例不会丢更新；`mutate` 在锁内从磁盘重读，操作失败不会提交。
- `state.json` 原子替换：先写 `state.json.<pid>.<ts>.tmp`，读回确认可解析后再 rename（Windows 上失败则先删后 rename）。
- 状态解析一次后缓存在内存；`mutate` 每次在锁内重读磁盘。Web Host 半每次请求都重读文件，所以页面能反映工具写入。
- 无法解析的 `state.json` 会被改名成 `state.json.corrupt-<timestamp>`，store 以空状态重启并带上 `recovered` 标记（由 `/personal-bot` 呈现）。
- 进程级锁不能替代跨进程协调：一个数据目录仍只应跑一个 DSH 进程。两个 Host 指向同一个 home 会互相覆盖 `state.json`。

### Host HTTP 路由

`personal-bot-ui` 行注册前缀路由 `/plugins/dsh-personal-bot`：

| 路由 | 方法 | 行为 |
|---|---|---|
| `/state` | GET/HEAD | 快照：`ok`、`generatedAt`、`dataDir`、`missing`、`recovered`、`spaces`（活跃在前，再按 `updatedAt` 倒序）、`ledger`（按 `updatedAt` 倒序）；v3 新增 `decisions`（active/candidate，最多 100）、`context`、`reconcile`、`migrationRequired`、`ledgerRevision`、`capabilities`；若某个简报文件比 `state.json` 新，先导入可识别的手改内容；镜像簿记字段会被剥离 |
| `/context` | GET/HEAD | `{ok, enabled, stale, context, at}`；`context` 含压力、状态包大小/哈希、注入次数、注入 turn、压缩次数；服务未加载返回 `enabled:false`，无 meter/usage/估算返回 503 `CONTEXT_METER_UNAVAILABLE` |
| `/decisions` | GET/HEAD | `status`（active/candidate/superseded/shelved/done）、`scope`、`limit`（1–100，默认 50）；默认 active + candidate |
| `/decisions` | POST | 只创建 `kind=decision`；body 上限 8 KiB；重复 active 返回 200 + `duplicate:true`；错误码 `DECISION_*`/`LEDGER_LIMIT` |
| `/decisions/confirm` | POST | `{entryId*}`；只接受 candidate |
| `/decisions/supersede` | POST | `{entryId*, text*, reason*}`；新增 + 取代 |
| `/decisions/retire` | POST | `{entryId*, reason*}`；关闭并保留原文 |
| `/version` | GET/HEAD | `{ok, apiVersion:3, capabilities:['state','answer','brief-sync','assistant-workspace','pairs','accept-task','decisions','context','state-pack','reconcile']}`；客户端加载抽屉时探测；Host 较旧则提示重启并禁用内联回复 |
| `/answer` | POST | `{spaceId, question (或 questionId), answer, fallbackSessionId?, answerSource?}`；把 `answered` 与答案写回简报，有绑定任务会话（或 fallback Personal Bot 会话）时投递答复，返回 `delivered`/`deliveryError`，并新增 `answerSource`/`answeredBy:'ui'`；body 上限 64 KiB |
| `/client-loaded` | POST | 写 `client.json` |
| `/client-status` | GET/HEAD | `{ok, known, clientPath, marker}`，Web 模块的诊断信息 |
| `/client-action` | POST | 写 `client-action.json`（请求体上限 16 KiB） |

来自其他 origin 的请求返回 403（缺少 `Origin` 视为本地工具，放行）；`/state` 上的非 GET/HEAD 返回 405；`/answer` 只接受 POST；未知路径返回 404。所有响应都是 `Cache-Control: no-store`。

旧 Host 没有 `/answer` 路由：`POST /answer` 会落到通用 GET-only handler，返回 405 和内部文本 `GET only`。前端把 404/405（或 `GET only`）视为版本不匹配，显示 **界面与后台版本不一致，请重启应用后再试**，不把内部字符串露给用户。`/version` 缺失或不匹配时，回复控件置灰，抽屉会列出其他依赖后台的能力（内联回复、发布执行、新建可见会话、按项目问话）需要重启恢复。

## 已知限制

- 启动页的状态栏和顶部状态按钮被 CSS 隐藏，所以全新用户只能通过对话头操作项进入抽屉；抽屉只在从入口打开已有 Personal Bot 对话时自动打开。
- 抽屉宽度：按 `clamp(360px, 32vw, 560px)` 计算；1440 宽视口实际 461 px，1920 宽视口 560 px。窄于 900 px 时走全屏浮层，不写像素宽度；同一视口下拖拽的宽度在关闭/重开后保留，视口尺寸变化后再次打开会重新夹取。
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
- 抽屉与启动页默认是只读视图；抽屉的写操作是回答未决问题与决定区的确认/忽略/取代，归档/删除/重命名仍需用户手动操作。
- 当前客户端不再写 `client-action.json`：`recordAction` 辅助函数还在，但没有任何调用点，页面只会 POST `client-loaded`。
- 状态包的调试查看（`showStatePack`）尚未做；抽屉只显示上下文一行汇总，不显示包正文。
- 请求压力稳态 ≤60% W 是目标，不是运行时能强行保证的值：插件只在包 F 节按 55%/57% 提示，压缩交给 DSH 的 `compaction-basic`。把 `personal-bot-context` 的 `config.enabled` 设为 `false` 会停止注入与后台抽取；当前不会因此额外写 `COMPACTION_DISABLED` 日志。
- `personal_bot_recall` 的 history 模式使用当前会话的 `snapshotEvents()` 做子串匹配；`ctx.sessionQuery` 的专用事件搜索接口未接入（不可用时仍报 `HISTORY_UNAVAILABLE`）。
- 状态包的 `included.taskIds` 记录当前事项全部任务 id，但 E 节只逐行展示运行中/待验收/待返工的最近 3 条，已完成任务 id 可能不出现在正文。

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
- 预设插件里的真实 `agent/pre-step` 注入（V1）：合成事件测试通过，但未在安装后的 DSH 会话里确认 `decision.messages` 能追加且不破坏工具/回答；
- `@deepseek-ai/dsh-llm`/`dsh-agent`/`dsh-session-projection` 的 peer 解析与 `npm pack` 后本地安装（V2）；
- `ctx.tokenMeter` 在预设作用域内的真实注入（V3）与 `sessionQuery` 历史检索（V4）；
- 后台 miner 对真实 `ctx.llm` 的调用（V5）：只用 mock `stream()` 验证了空闲、上限、引文与退避；
- `thresholdRatio: 0.58` / `retainTail: true` / `retainRatio: 0.08` / `maxTokens: 8192` 在当前 1M 路由上的真实加载与压缩效果（V6）；
- CJK 估算与 20 条真实中文样本的 provider usage 误差（V7）；
- 抽屉“决定”区块在暗色/窄屏下的真实渲染与操作刷新（V8）；
- 迁移脚本对真实 `state.json` 副本的执行（V9）与回滚后旧预设加载（V10）；目前只在合成 v1 fixture 上跑过；
- 「哪类改动必须重启」的精确边界：本包自己的进度记录写着新增 Host 工具需要重启一次，而安装结果里的 `application` 状态才是权威信号。请在新会话里验证。

## 开发与测试

| 文件 | 作用 |
|---|---|
| `index.js` | 包根锚点；从 `ui-host.js` 重新导出 `apply`、`inject`、`name` |
| `ui-host.js` | Host 行：前缀路由、快照 + 回答端点、安装通知监听 |
| `client.js` | 浏览器模块：词典、CSS、启动页、抽屉、对话头操作、`@` 源、隐藏回执定义、槽位注册 |
| `tools.js` | 预设工具半：28 个工具、`/personal-bot` 命令、激活标记 |
| `lib/store.js` | 状态结构、简报 Markdown 格式化/解析、串行写入、摘要渲染 |
| `lib/notifications.js` | 跨会话等待者与内部回执 |
| `lib/release.js` | 确认串、确认校验、失败翻译 |
| `cordis.patch.yml` | bundle patch：锚点行 + 预设声明 |
| `locale/{zh,en}.json` | 插件管理器的标题/描述/detail 元数据 |
| `docs/DETAIL.md`、`docs/DETAIL.zh.md`、`docs/preview.svg` | 插件管理器里的详情页图片 |
| `lib/workspace-compat.js` | DSH 0.4 默认环境主目录与旧 `path` 回退的兼容辅助 |
| `lib/context-*.js`、`lib/decisions.js`、`lib/reconcile.js` | 上下文状态包、预算、决定账本、后台候选与对账 |
| `test/*.test.js` | 单元测试 |

应用内文案**不是**从 `locale/*.json` 读的：运行时词典在 `client.js` 里（`const zh = {...}` / `const en = {...}`）。`locale/*.json` 只用于插件管理器元数据。

`client.js` 是通过 `window.__ModuleLoader__` 注册的普通浏览器脚本；Host 两半是 ESM。没有构建步骤。

### 命令

```sh
npm test        # node --test "test/*.test.js"
npm run check   # 检查入口与主要模块语法
```

`npm test` 当前运行 22 个测试文件、119 个测试，全部通过。覆盖范围包括存储与修订冲突、数据安全、上下文状态包与预算、决定/候选/对账、迁移与回滚、后台 miner、跨会话回执、问题闸门、客户端与抽屉、Host 路由、路由排序，以及 DSH 0.4 的 Workspace 默认环境、TokenMeasurement、最近活跃与工具 Schema 子集契约。下面的测试文件表已不再逐项复制过时的用例计数。

| 文件 | 覆盖内容 |
|---|---|
| `test/workspace-compat.test.js` | DSH 0.4 工作区默认环境解析、旧视图回退、盘点/路由/可见会话创建、无 `updatedAt` 时的最近活跃排序 |
| `test/context-service.test.js` | 工具输出预算、上下文计量、`contextPressure` 窗口、stale 与 pendingInjection |
| `test/ui-host.test.js` | 快照与数据安全路由、回答与决定、上下文摘要、DSH 0.4 助手工作区复用 |
| `test/client.test.js` | 客户端工厂与槽位、隐藏定义、`@` 项目源、预设切换及源码约束 |
| `test/store.test.js`、`test/context-tools.test.js`、`test/decisions.test.js` | 事项/任务/核对/账本工具、决定账本与上下文工具 |
| `test/context-pack.test.js`、`test/context-inject.test.js`、`test/miner.test.js`、`test/reconcile.test.js` | 状态包、pre-step 注入、候选抽取与对账 |
| `test/state-safety.test.js`、`test/migration.test.js`、`test/notifications.test.js`、`test/routing.test.js` 等 | 状态防护、迁移回滚、跨会话回执与路由 |

如果你的环境不允许测试运行器派生进程（受限沙箱下常见的 `spawn EPERM`），可以逐个文件在进程内运行，例如 `node test/store.test.js`。

### 代码债

- `client.js` 里仍保留完整的记忆页（`MemoryPage`，带工作区/会话/事项/账本/设置五个标签）及其辅助组件（`WorkspaceGrid`、`SessionGroups`、`CommandBox`、`SuperChats`）。当前模块没有注册它，所以永远不会渲染；抽屉取代了它。
- `STATUS_TAB_IDS`/`statusTabIds` 描述的就是这个未使用的页面。
- 两个运行时词典都缺少 `verifications` 标签键，那个组件若重新挂载会直接打印原始 key。
- `recordAction` 没有调用点（见「已知限制」）。

## 许可证

MIT，见 [LICENSE](LICENSE)。
