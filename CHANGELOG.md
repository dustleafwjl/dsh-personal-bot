# Changelog

## 0.2.0 — 2026-12-25

### DSH 0.4.0-alpha.1 兼容性升级

- `engines.dsh` 更新为 `^0.4.0-alpha.1`，不再声明 0.2.x/0.3.x 兼容；`engines.node` 与 DSH 0.4 对齐为 `^24.22.3 || >=26.13.1`；三个 optional peer 依赖同步到 `^0.4.0-alpha.1`，并导出 `./package.json`。
- Host 工作区不再读取已移除的 `Workspace.path`：新增 `lib/workspace-compat.js`，优先通过 `workspaceRegistry.environments.mainDirectory(workspace.defaultEnvironmentId)` 取主目录，旧 `path` 仅作回退；助手工作区复用、盘点、按项目提问和创建可见会话均改用该兼容层。
- `tokenMeter` 在 DSH 0.4 中改用 `contextPressure(session)` 读取上下文窗口；`personal_bot_ask_project` 的最近活跃改为读取 `readSurface().events[].time`（当前 SessionHeader/SessionRecord 没有 `updatedAt`）。
- 浏览器关联服务键从 `remote.agentPresets` 迁移为 `remote:agentPresets`，并显式声明 `uiSession:sessionStatus` 与服务包依赖；`@` 项目候选保留 `workspaceId`，助手工作区的兜底查找优先按 ID。
- 修复 Cordis 4.2 下 `tools.js` 的 `apply` 返回普通对象导致 `Invalid effect` 的问题：插件入口现在返回 void；工具参数 schema 去掉 DSH 0.4 JSON Schema 子集不支持的 `minimum`/`maximum`，整数范围仍由运行时校验。
- `compaction-basic` 显式增加 `retainTail: true`：DSH 0.4 默认改为在检查点中引用近期对话，旧的 `retainRatio: 0.08` 只有在 `retainTail: true` 时才保留原有尾部语义。
- persona 与补丁对齐 DSH 0.4：`subagent` 不再接受 `cwd`，跨项目工作走 `personal_bot_create_session` 的可见项目会话；明确模型工参为 `agent_preset`、配置键为 `agentPreset`，`send_message` 用 `agent` 参数；后台 miner 的 `ctx.llm.stream` 请求改用标准文本内容块。
- 修复 `lastInjectedTurn` 投影字段读取已不存在的 `event.data.turn`，改读注入消息 source。
- 打包范围收窄：内部调查/审计/验收文档与一次性恢复脚本（含本机路径与个人会话信息）不进入 npm 包；`files` 只发布公开详情文档，并暴露 `./package.json` 导出。
- 测试新增 DSH 0.4 形状的 Workspace、`contextPressure`、最近活跃与工具 Schema 子集契约回归；全量 **22 个文件、119 个测试全部通过**。已在安装版 DSH 0.4.0-alpha.1 的 profile 上确认 bundle 重新选中且 `personal-bot-ui`、`preset-personal-bot` 两行 active，客户端槽位注册 active。

### 上下文管理（state v2，按 `.research/context-management-prd.md`）

- 状态文件升到 `version: 2`：ledger 新增 `decision` 类型、`scope` 对象、`supersedes`/`supersededBy`、`candidate` 状态、`ledgerRevision`、`miner` 与 `reconcile`；`MemoryStore.mutate` 的锁改为按 `dataDir` 进程级共享，写入改为“临时文件 → 读回校验 → rename”。
- 新增 `lib/decisions.js`、`lib/context-pack.js`、`lib/context-service.js`、`lib/context-tools.js`、`lib/context-inject.js`、`lib/context-miner.js`、`lib/reconcile.js`、`lib/migrate.js`。
- 新增模型工具：`personal_bot_decision_add`、`personal_bot_decision_supersede`、`personal_bot_decision_confirm`、`personal_bot_recall`、`personal_bot_context_status`、`personal_bot_state_check`；扩展 `space_get`（`sections`/`sinceRevision`/`verificationLimit`）、`space_update`（`synced`）、`ledger_list`（`scope`/`sinceRevision`/`includeCandidates`）、`verify_list`（`since`/`verdict`/`refs`）。
- 工具结果统一 8,000 字符截断；同一 turn 输出超过 20,000 字符时，后续调用在读取前返回 `budgetExceeded`。
- `personal-bot-context` 预设在 `agent/pre-step` 注入 bounded State Pack（目标 4,000 / 硬上限 6,000 字符）；首轮、hash 变化的新 turn、以及每次 `compaction/end` 后强制注入，同 turn 不重复。
- `compaction-basic` 配置改为 `thresholdRatio: 0.58`、`retainRatio: 0.08`、`maxTokens: 8192`；persona 增加“状态包权威 / 决定写穿 / 压缩后不翻案”规则。
- Host `apiVersion` 升到 3：新增 `/context` 与 `/decisions` CRUD；`/state` 只增字段；`/answer` 增加 `answerSource`/`answeredBy`。
- 抽屉新增“决定”区块（active/candidate、确认/忽略/取代、来源展开）和上下文汇总行。
- 新增 `scripts/migrate-context.mjs`、`scripts/rollback-context.mjs`、`scripts/context-selftest.mjs`；迁移备份 `state.json`、`spaces/`、`cordis.patch.yml.pre-context`，回滚一条命令恢复。
- 新增测试：`decisions`、`context-pack`、`context-inject`、`context-service`、`context-tools`、`context-routes`、`migration`、`miner`、`reconcile`；现有测试全过（`/version` 断言随 API 3 更新）。

### 数据安全（state.json）

- 读状态先区分“全新安装”和“曾经有数据但读不到”：全新目录仍可初始化；有 `.state-initialized`、`.backup/*`、`spaces/*.md`、`state.json.*`、`context-log.jsonl` 或 `state-errors.log` 时抛 `STATE_MISSING`，停止读写，不再返回空状态、也不再由读工具回写空状态。
- 损坏的 `state.json` 抛 `STATE_CORRUPT`，保留原文件并复制到 `state.json.corrupt-<hash>`，不再静默重建空状态。
- 每次写盘前自动复制当前状态到 `.backup/auto-<时间戳>-<后缀>/state.json`，保留最近 10 份；备份失败抛 `STORE_BACKUP_FAILED` 并中止写入，不允许裸写。
- 错误追加到 `state-errors.log`；`/state` 在丢失/损坏时返回 503 + `{code, backup, corruptCopy, log}`；工作台显示红色横幅、备份/日志路径和重试按钮。
- 数据丢失事件的内部调查材料不随 npm 包发布；恢复时先停止 DSH、保留数据目录，将最近一份可用 `.backup/auto-*/state.json` 复制回 `state.json` 后重新启动。

### 工作台审计收尾（B3、B8–B13、C1–C10）

- B3：回答成功与 `delivered: false` 不再自相矛盾；未投递只显示未投递提示；简报里已有的问题从“未答复”按文本去重。
- B8：展开决定显示完整正文；空间范围显示空间名，项目范围显示路径，不再显示字面 `project` 或裸 id。
- B9：回复、返工、取代文本按行保存，切换行不再静默清空。
- B10：候选决定单独计数；决定/未答复/待办默认折叠 8 条并可展开；决定 100 条上限显示提示。
- B11：验收、忽略未答复、忽略候选都改为二次确认。
- B12：`DECISION_*`、`GET only`、服务端中文/英文内部信息统一经 `humanizeError` 转成用户文案；来源 `origin`、消息/证据标签和取代理由本地化；设置工作区错误不再回显原始错误。
- B13：点“指定已有项目目录”不再自动绑定第一个项目；必须显式选择；保存失败保留上次保存的选择，不覆盖 localStorage；成功显示提示。
- C1：图标按钮补 `aria-label`，dialog 补 `aria-labelledby`，通知补 `aria-live/role`，展开按钮补 `aria-expanded`，状态点标为装饰。
- C2：设置模态打开时焦点进入关闭按钮，Tab 在模态内循环，关闭后回到齿轮。
- C3：不可点的运行任务补 disabled 视觉和原因 `title`。
- C4：上下文行移到顶部；显示 stale/degraded/warn/critical；`packChars` 为 null 显示 `—`；`/context` 不可用时显示占位而不是整行消失。上下文行现在区分：`stale` 只表示“从未采样”或“超过 10 分钟没有新采样”；`ledgerRevision` 变化改为 `pendingInjection`（“台账有更新，下一轮会重新注入”）；`percent` 缺失显示 `—` + “尚无采样”，真实 `0%` 仍显示 `0%`。
- C5：头部 sticky；空态补下一步提示；修复 zh `decisions` 重复键导致标题变“已定事项”。
- C6：待决策会话标题不再重复后缀；“运行中”区改名为“正在运行”；简报问题用 `lastAskedAt` 显示等待时长；任务用 `updatedAt` 估算运行时长。
- C7（部分）：提醒偏好和渠道仍未实现，但界面明确标注“仅保存偏好/渠道仅为占位”，不再假装可用；`recovered` 不再产生（由状态错误替代）；`missing` 显示全新安装提示；`migrationRequired` 移到顶部横幅并禁用写按钮。
- C8：复制失败、打开会话/关闭抽屉失败有可见错误；刷新有 loading/成功反馈（B6）。
- C9（部分）：长标题/决定补 `title`，meta/tag 字号从 10.5–11px 提到 11–11.5px；主题对比度需真机确认，未在本轮改 token。
- C10：决定来源改用本地化标签并截断长 ref；简报待决问题补“打开会话”。

### 测试与文档

- 测试最终为 22 个文件、119 个测试，全部通过；新增 `test/state-safety.test.js`、`test/workspace-compat.test.js` 与 DSH 0.4 契约断言，`test/context-service.test.js` 增加 stale/pending 与 `contextPressure`，`test/ui-host.test.js` 增加上下文和默认环境助手工作区，`test/drawer-resilience.test.js` 增加 percent，并更新 store/client/persona 断言。
- README / README.en：移除对已删除“历史决策”区的承诺，补齐数据安全、折叠、二次确认、错误本地化、DSH 0.4 兼容说明与真实测试数量；不随包发布内部调查/审计文档。

### 记忆与账本设计取舍（不要照抄的三点）

参考 DSH-projects 的记忆/账本做法时，只取三处——账本条目带用户原话出处、硬上限、规则必须带证据——并明确不抄它这三个缺点：

- **不把全部账本条目每轮注入上下文**：那是上下文膨胀，不是检索；先读摘要，按需读取单条。
- **不做后台自动扫描写入**：没有开关、没有首次同意的自动记忆不可接受。
- **不做成只对个人会话生效**：我们的事项与账本是全局的，项目会话同样能用。

### 修复

- 工作台抽屉宽度改为 `clamp(360px, 32vw, 560px)`：每次加载写入该宽度，视口尺寸变化后再次打开会重新夹取；同一视口下拖拽的宽度在关闭/重开后保留。窄于 900 px 仍走原有全屏浮层。此前只在浏览器首次加载时写一次 `300`，之后的加载会让 DSH 右栏回落到 45vw 默认宽度。
- 「助手空间」里用 DSH 自带按钮新建的空白会话，现在会在发送第一条消息前自动切换为 Personal Bot 预设（`remote.agentPresets.select`）。此前得到的是普通预设会话：没有协调者人格、记忆工具，也没有工作台入口。DSH 没有「按工作区绑定默认预设」的机制，所以在客户端会话列表上兜底，只切换空白会话；已开始对话的会话不改写。从左侧「个人助手」入口新建的会话仍然落在助手空间。

## 0.1.1 — 2026-12-10

### 调整

- 降低 dsh 最低版本要求：`engines.dsh` 从 `>=0.2.2-rc.5 <0.3.0` 改为 `>=0.2.2-rc.1 <0.3.0`。依据是本包用到的能力中首次出现最晚的一项——`@deepseek-ai/dsh-tool-subagent` 的 `agentPreset` / `allowedAgentPresets` / `modelSelection` / `modelDiscovery` 首次出现在 `0.2.2-rc.1`；`0.2.1-rc.5` 及更早只有 `modelSelectionSettings`，此时派活语义不受控（子 Agent 会继承协调者预设）。
- 补全 npm 元数据：`repository`、`homepage`、`bugs` 指回 GitHub 仓库（0.1.0 的发布元数据缺少这些字段，npm 包与仓库无法关联）。

### 修复与界面

- 助手空间改为插件加载/首次打开工作台时自动创建并注册，老用户无需新建会话即可在左侧看到「助手空间」。
- `personal_bot_create_session` 修正 Host workspace id 取值（`.id`），创建前校验目标目录存在且可写，创建后回读 cwd；不一致时明确报告实际落点而不是按请求值回显。
- 界面用词统一：助手状态 → 工作台 / Workbench；等你决定 → 待决策；历史 → 历史决策。
- 设置改为居中模态弹窗（遮罩、Esc/点遮罩/关闭、焦点回到齿轮、抽屉滚动不丢）；窄屏全屏 sheet。
- 待决问题标题用问题原文、长内容可展开、历史决策区、回答以内部消息回传而不产生用户气泡。

## 0.1.0 — 2026-12-09

Initial public release of the Personal Bot Super Agent plugin.

### 新增

- Personal Bot Agent 预设与协调者 persona：跨项目盘点、路由、续接、核对与汇报。
- 右侧「工作台」抽屉：运行中会话、待决策、历史决策、设置与版本握手。
- 抽屉内联回答：待决问题写回事项简报；答复以内部 followup 进入协调者上下文，不在聊天流显示。
- 待决问题状态机：open / answered / shelved / expired，追问上限、最近提问时间、结项闸门与软自检。
- 输入框 `@` 项目源：从真实工作区选择项目，生成原子 token，支持多个项目与无匹配提示。
- 可见会话创建：在指定项目下新建与手动「新会话」同形态的会话并投递首条任务。
- 按项目问话：标题 + 最近消息 + 路径的相关性排序，可解释命中理由，自动最多重试三次并回报失败清单。
- 跨会话内部回执：完成/失败/超时回到协调者模型上下文，用户聊天界面隐藏。
- 发布检查与执行：npm/GitHub 预检、登录/2FA/403/版本冲突翻译、用户确认后的不可逆发布与结果验证。
- 本机持久化的事项简报、任务、核对记录与账本；中英文 README（中文主文档、英文副文档）。
