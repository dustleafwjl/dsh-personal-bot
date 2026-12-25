window.__ModuleLoader__.load({
  id: 'dsh-personal-bot',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'personal-bot'
    const PANEL_ID = 'personal-bot'
    const ROUTE = '/plugins/dsh-personal-bot/state'
const HOST_INFO_ROUTE = '/plugins/dsh-personal-bot/version'
const MIN_HOST_API = 3
const REQUIRED_HOST_CAPABILITIES = ['state', 'answer', 'accept-task', 'decisions', 'assistant-workspace']
const HOST_RETRY_DELAYS = [2000, 5000, 15000]
const REQUEST_TIMEOUT_MS = 15000
const HOST_TIMEOUT_MS = 8000
const REQUEST_TIMEOUT_CODE = 'REQUEST_TIMEOUT'
const DRAWER_PAGE_SIZE = 8
const ENTRY_NAME_ZH = '个人助手'
const ENTRY_NAME_EN = 'Personal Bot'
const PANEL_NAME_ZH = '工作台'
const PANEL_NAME_EN = 'Workbench'
    const STATUS_TAB_IDS = ['workspaces', 'sessions', 'spaces', 'ledger', 'settings']
    const STATUS_TAB_LABEL_KEYS = {
      workspaces: 'tabWorkspaces',
      sessions: 'tabSessions',
      spaces: 'tabSpaces',
      ledger: 'tabLedger',
      settings: 'tabSettings',
    }
    const INTERNAL_NOTIFICATION_KIND = 'personal-bot/notification'
    const STATE_PACK_KIND = 'personal-bot/state-pack'
    const STATUS_DRAWER_KIND = 'personal-bot-status'
    const STATUS_DRAWER_ID = 'dsh-personal-bot-status'
    const RECEIPT_PREF_KEY = 'personal-bot.show-receipts'
    const REMINDER_PREF_KEY = 'personal-bot.reminder'
    /**
     * Workbench drawer sizing: proportional to the frame, bounded on both
     * ends. Below the breakpoint the drawer keeps its existing fullscreen
     * presentation, so no pixel width applies there.
     */
    const STATUS_DRAWER_WIDTH_MIN = 360
    const STATUS_DRAWER_WIDTH_RATIO = 0.32
    const STATUS_DRAWER_WIDTH_MAX = 560
    const STATUS_DRAWER_FULLSCREEN_BREAKPOINT = 900

    /**
     * Resolve the Workbench drawer width for one frame width.
     * @param viewportWidth - frame width in px.
     * @returns `clamp(360, 32vw, 560)` rounded to whole pixels, or null for
     *   the narrow/fullscreen branch where DSH owns the presentation.
     */
    function resolveStatusDrawerWidth(viewportWidth) {
      const viewport = Number(viewportWidth)
      if (!Number.isFinite(viewport) || viewport <= 0) return null
      if (viewport < STATUS_DRAWER_FULLSCREEN_BREAKPOINT) return null
      return Math.round(
        Math.min(
          STATUS_DRAWER_WIDTH_MAX,
          Math.max(STATUS_DRAWER_WIDTH_MIN, viewport * STATUS_DRAWER_WIDTH_RATIO),
        ),
      )
    }

    let receiptsVisible = false
    try {
      receiptsVisible =
        typeof localStorage !== 'undefined' && localStorage.getItem(RECEIPT_PREF_KEY) === 'true'
    } catch {
      receiptsVisible = false
    }

    function setReceiptsVisible(value) {
      receiptsVisible = value === true
      try {
        localStorage.setItem(RECEIPT_PREF_KEY, receiptsVisible ? 'true' : 'false')
      } catch {
        /* storage can be unavailable */
      }
    }

    function readReminderPreference() {
      try {
        return (typeof localStorage !== 'undefined' && localStorage.getItem(REMINDER_PREF_KEY)) || 'off'
      } catch {
        return 'off'
      }
    }

    function setReminderPreference(value) {
      try {
        localStorage.setItem(REMINDER_PREF_KEY, value)
      } catch {
        /* storage can be unavailable */
      }
    }

    /**
     * Cross-session receipts are model-facing but not user-facing. This
     * exclusive chat definition claims the event before the shipped input
     * definition and returns no view node, so the notification never reaches
     * the conversation stream. The session event itself still reaches the
     * model context.
     */
    const INTERNAL_NOTIFICATION_DEFINITION = {
      kind: 'personal-bot-notification',
      target: 'chat',
      match(event) {
        if (event?.type !== 'user/message') return null
        if (event.data?.source?.kind !== INTERNAL_NOTIFICATION_KIND) return null
        if (receiptsVisible) return null
        return { id: String(event.data.id), role: 'start', exclusive: true }
      },
      start(_context, match) {
        return { id: String(match.event.data.id) }
      },
      update(context) {
        return context.state
      },
      buildViewNode() {
        return null
      },
    }

    /**
     * The State Pack is model-facing context, never chat content. Claim it and
     * render no node, exactly like the internal receipt.
     */
    const STATE_PACK_DEFINITION = {
      kind: 'personal-bot-state-pack',
      target: 'chat',
      match(event) {
        if (event?.type !== 'user/message') return null
        if (event.data?.source?.kind !== STATE_PACK_KIND) return null
        return { id: String(event.data.id), role: 'start', exclusive: true }
      },
      start(_context, match) {
        return { id: String(match.event.data.id) }
      },
      update(context) {
        return context.state
      },
      buildViewNode() {
        return null
      },
    }

    /* ---------------------------------------------------------------- */
    /* Locale                                                            */
    /* ---------------------------------------------------------------- */

    const zh = {
      nav: ENTRY_NAME_ZH,
      title: ENTRY_NAME_ZH,
      subtitle: 'Super Agent · 统管所有工作区、项目与会话',
      statusNav: PANEL_NAME_ZH,
      statusTitle: PANEL_NAME_ZH,
      statusSubtitle: '调度视角：谁在跑、卡在哪、等你定什么',
      opening: '正在打开个人助手会话…',
      launchPreparing: '正在准备…',
      launchDescription: '统管工作区与会话的协调者',
      launchPlaceholder: '说一句话，助手来安排…',
      example1: '看看 dsh-projdict 现在做到哪了',
      example2: '把这个项目发布到 npm',
      example3: '总结今天的进展',
      loadFailed: '暂时取不到数据',
      retry: '重试',
      enterFailed: '无法直接进入对话',
      enterUnavailable: '当前客户端不支持自动创建会话',
      assistantWorkspaceMissing: '助手空间尚未准备好',
      welcomeLead: '我是你的个人助手，说一句话，我来安排。',
      launchSend: '发送',
      launchSending: '发送中…',
      launchError: '发送失败',
      railRunning: '运行中会话',
      railWaiting: '待决策',
      railSpaces: '活跃事项',
      railRules: '现行规则',
      railQuestions: '待决策',
      viewStatus: `查看${PANEL_NAME_ZH}`,
      drawerSubtitle: '在跑什么、待决策什么',
      close: '关闭',
      runningNow: '正在运行',
      nothingRunning: '当前没有运行中的会话',
      waitingYou: '待决策',
      waitingModel: '等模型/工具',
      waitingDecision: '待决策',
      nothingWaiting: '当前没有待决策事项',
      handling: '待处理',
      noHandling: '当前没有待处理事项',
      decisions: '决定',
      noDecisions: '还没有写入台账的决定',
      decisionsCapped: '仅显示最近 100 条决定',
      candidateElsewhere: '另有 {count} 条候选决定在“决定”区等待确认。',
      migrationRequired: '记忆状态尚未迁移到 v2：请运行 node scripts/migrate-context.mjs --apply 后重启 DSH。',
      decisionCandidate: '待确认',
      decisionActive: '现行',
      confirmDecision: '确认',
      ignoreDecision: '忽略',
      supersedeDecision: '取代',
      supersedePlaceholder: '写新的完整决定，旧条目会保留并标记为已被取代',
      decisionSource: '来源',
      scopeAll: '全局',
      decisionSaved: '决定已写入台账',
      decisionConfirmed: '候选已确认',
      decisionIgnored: '候选已忽略',
      decisionSuperseded: '决定已取代',
      contextLine: '上下文 {percent} · 状态包 {pack} · 压缩 {count} 次',
      contextUnavailable: '上下文计量暂不可用',
      contextNoSample: '尚无采样',
      contextStale: '超过 10 分钟没有新采样，发一条消息后会重新测量',
      contextPendingInjection: '台账有更新，下一轮会重新注入',
      contextDegraded: '计量已降级，使用字符估算',
      draftToComposer: '点击把这条原话填进输入框',
      draftInserted: '已填入当前输入框，可编辑后再发送',
      draftUnavailable: '当前会话不可写入输入框',
      openSessionFirst: '请先打开一个会话',
      openSessionFirstHint: '请先打开一个会话；未答复列表、待办“开始”和填入输入框暂不可用。',
      draftNoInput: '当前会话的输入框不可写；请手动复制这段内容。',
      draftFailed: '填入输入框失败；请手动复制这段内容。',
      ignore: '忽略',
      typeDecision: '决策',
      typeUnanswered: '未答复',
      typeAccept: '验收',
      acceptPass: '验收通过',
      confirmAccept: '确认验收',
      confirmIgnore: '确认忽略',
      requestRework: '请求修改',
      reworkPlaceholder: '写清哪里不对、要改成什么；理由会写回任务',
      submitRework: '提交修改请求',
      acceptedNotice: '已验收，任务关闭',
      reworkSentNotice: '已请求修改，理由已写回任务',
      reworkReasonRequired: '请求修改必须写清理由',
      taskGoal: '目标',
      taskDoneWhen: '完成标准',
      taskSession: '关联会话',
      taskChecks: '核对记录',
      taskDeliverables: '交付物',
      noChecks: '暂无核对记录',
      waitingAnswer: '等待回答',
      runningTasks: '运行中任务',
      nothingRunningTasks: '当前没有运行中的任务',
      todos: '待办',
      nothingTodos: '当前没有待办',
      startTodo: '开始',
      waitingFor: '等待',
      pendingAck: '已收到，正在处理',
      pendingAckQueue: '已收到，正在处理（前面还有 {n} 条）',
      sessionWaitSuffix: ' 待决策',
      openSession: '打开会话',
      settings: '设置',
      settingsAssistant: '助手与通知',
      showReceipts: '回执在聊天中显示',
      reminderPref: '提醒时间偏好',
      reminderOff: '不提醒',
      reminderMorning: '每天 09:00',
      reminderEvening: '每天 18:00',
      reminderNotImplemented: '仅保存偏好；本版本不会自动发提醒。',
      channelsNotImplemented: '渠道接入尚未实现，以下仅为占位。',
      settingsChannels: '接入渠道',
      wechat: '微信',
      email: '邮件',
      otherIm: '其他 IM',
      notConnected: '尚未接入',
      cancel: '取消',
      reply: '回复',
      submit: '提交',
      replyPlaceholder: '写下你的回答（纯文本）…',
      replySavedOnly: '已写回简报，但答复未投递到会话。',
      answerError: '提交失败：',
      hostChecking: '正在检查后台版本…',
      hostOutdated: '界面与后台版本不一致，请重启应用后再试。',
      hostCapabilities: '内联回复、发布执行、新建会话、按项目问话需要重启后恢复。',
      hostUnreachable: '连不上后台，正在按退避重试…',
      hostWriteBlocked: '后台未就绪，写操作已暂停。',
      requestTimeout: '请求超时，请重试。',
      errorRequest: '操作没有完成，请重试。',
      errorServer: '后台暂时出错，请稍后重试。',
      errorBackupFailed: '写盘前自动备份失败，已中止写入；请检查数据目录权限。',
      errorStale: '这条记录已经变化，请刷新后重试。',
      errorInvalid: '输入不合法，请检查后重试。',
      errorLedgerLimit: '决定数量已达上限，请先关闭部分决定。',
      errorStoreBusy: '记忆库正忙，请稍后重试。',
      errorWorkspace: '无法保存工作区设置，请检查目录后重试。',
      sourceMessage: '消息',
      sourceEvidence: '证据',
      originUser: '用户',
      originAssistant: '助手',
      originAuto: '自动',
      originMigration: '迁移',
      originUserEdit: '用户编辑',
      originUnknown: '未知来源',
      supersedeReason: '用户在工作台取代',
      workspaceNoProject: '未选择项目',
      drawerLoading: '正在读取工作台…',
      drawerLoadFailed: '工作台数据加载失败',
      drawerStale: '数据可能已过期（上次更新 {time}）',
      emptyNextHint: '下一步：在对话里告诉助手你要做什么。',
      taskNoSession: '这个任务还没有关联会话，暂时无法打开。',
      stateMissing: '状态文件不见了，已停止读取，未当作空状态。',
      stateCorrupt: '状态文件损坏，原文件已保留，未当作空状态。',
      stateBackup: '可从备份恢复：{path}',
      stateNoBackup: '未找到可用备份，请先保留数据目录并排查。',
      stateLog: '日志：{path}',
      stateCorruptCopy: '原文件副本：{path}',
      freshInstallHint: '这是全新安装，暂无记忆数据；在对话里告诉助手你要做什么即可开始。',
      copyFailed: '无法复制路径，请手动选择数据目录。',
      openSessionFailed: '无法打开这个会话，请从左侧会话列表重试。',
      closeDrawerFailed: '无法关闭工作台，请重试。',
      expand: '展开',
      collapse: '收起',
      answerSaved: '已记录回答，助手会继续处理。',
      statusOpen: '未决',
      settingsData: '数据与诊断',
      settingsWorkspace: '助手工作区',
      workspaceDedicated: '使用专属工作区（默认）',
      workspaceProject: '指定已有项目目录',
      workspacePickProject: '请选择项目…',
      workspacePickHint: '先选择下方项目；选中后才会保存。',
      workspaceOnlyNew: '仅影响新建的 Personal Bot 会话；已有会话不移动。',
      workspaceSaved: '助手工作区设置已保存。',
      workspaceError: '无法使用该目录，已回退到专属工作区：',
      assistantWorkspaceName: '助手空间',
      projectSection: '项目',
      noProjectMatch: '没有匹配的项目',
      limitTitle: '能力与限制',
      limitContinue: '续接已有会话：支持，用 personal_bot_session_send 投递；回执是内部消息，聊天界面不显示，只显示协调者的正式回复。',
      limitNoNotice: '超时未结束会先收到“仍在运行”的内部回执，这不是成功；目标之后完成时若仍在等待，会再收到最终通知。',
      limitSubagent: '新建跨项目任务：用 subagent，完成通知会自动回到本对话。',
      limitReadOnly: '本页只读；归档、删除、重命名仍在左侧栏手动操作。',
      backToChat: '返回对话',
      tabWorkspaces: '工作区',
      tabSessions: '会话',
      tabSpaces: '事项',
      tabLedger: '账本',
      tabSettings: '设置',
      settingsHint: '数据与诊断',
      startChat: '开始对话',
      superAgent: 'Super Agent',
      send: '交给 Personal Bot',
      commandTitle: '给 Personal Bot 下指令',
      commandPlaceholder: '例如：先盘点所有项目，把登录页修好，并检查另外两个项目的测试。',
      commandHint: '会打开一个新的 Personal Bot 会话并预填指令；在对话里按 Enter 发送。',
      workspaceAuto: '自动（当前/最近工作区）',
      workspaces: '工作区',
      workspace: '工作区',
      sessions: '会话',
      recentChats: '个人助手会话',
      continueChat: '继续',
      open: '打开',
      newChat: '新对话',
      running: '运行中',
      idle: '空闲',
      waiting: '待决策',
      pinned: '已固定',
      noWorkspaces: '还没有工作区。在左下角添加项目目录后，这里会显示它们。',
      noSessions: '还没有会话。',
      noPersonalChats: '还没有 Personal Bot 会话。点「开始对话」开一个。',
      memory: '项目记忆',
      ungrouped: '未分组',
      noSessionTitle: '未命名会话',
      refresh: '刷新',
      refreshing: '刷新中…',
      updated: '更新于',
      dataDir: '数据目录',
      copy: '复制路径',
      copied: '已复制',
      loading: '正在读取项目记忆…',
      errorTitle: '读取失败',
      retry: '重试',
      recovered: '状态文件损坏，已从备份恢复',
      spaces: '事项',
      active: '进行中',
      archived: '已归档',
      showArchived: '显示已归档',
      hideArchived: '隐藏已归档',
      statSpaces: '活跃事项',
      statQuestions: '待您回答',
      statRules: '现行规则',
      statChecks: '核对记录',
      none: '暂无',
      goal: '目标',
      projects: '项目',
      revision: '修订',
      progress: '最新进展',
      suggestions: '推进建议',
      conventions: '约定',
      briefDecisions: '已定事项',
      nextSteps: '下一步',
      questions: '待定问题',
      log: '进展',
      tasks: '任务',
      verifications: '核对',
      description: '描述',
      report: '回传',
      evidence: '证据',
      outstanding: '遗留',
      deliverables: '交付物',
      ledger: '账本',
      showClosed: '显示已关闭',
      hideClosed: '隐藏已关闭',
      noLedger: '账本还是空的。',
      emptyTitle: '还没有事项',
      emptyHint: '在 Personal Bot 会话里说出目标，它会建事项、派任务、核对结果，并把进展写到这里。',
      step1: '点上方「开始对话」，或在新建会话里选 Personal Bot',
      step2: '直接说目标，例如“把登录页修好，改完自己验证一遍”',
      step3: '它派子 Agent 干活，核对完成后回来汇报',
      more: '还有',
      items: '条',
      asked: '问过',
      scope: '范围',
      replaces: '取代',
      closeReason: '关闭原因',
      expires: '到期',
      statusQueued: '排队',
      statusRunning: '进行中',
      statusAwaiting: '待决策',
      statusCompleted: '已完成',
      statusCanceled: '已取消',
      statusTakeover: '已接管',
      statusVerified: '已核对',
      verdictPass: '通过',
      verdictPassIssues: '通过（有遗留）',
      verdictRework: '返工',
      verdictUnverified: '未验证',
      kindCorrection: '纠正',
      kindConstraint: '约束',
      kindOpenQuestion: '待答',
      kindContextGap: '待写',
    }

    const en = {
      nav: ENTRY_NAME_EN,
      title: ENTRY_NAME_EN,
      subtitle: 'Super Agent · manages every workspace, project and session',
      statusNav: PANEL_NAME_EN,
      statusTitle: PANEL_NAME_EN,
      statusSubtitle: 'Dispatch view: who is running, where it is stuck, what needs your decision',
      opening: 'Opening the Personal Bot session…',
      launchPreparing: 'Preparing…',
      launchDescription: 'Your coordinator across workspaces.',
      launchPlaceholder: 'Say what you need; the assistant will plan it…',
      example1: 'Check how dsh-projdict is doing',
      example2: 'Publish this project to npm',
      example3: 'Summarize today\u2019s progress',
      loadFailed: 'Could not load data.',
      retry: 'Retry',
      enterFailed: 'Could not open the conversation',
      enterUnavailable: 'This client cannot create a session automatically',
      assistantWorkspaceMissing: 'The assistant workspace is not ready',
      welcomeLead: 'I am your Personal Bot. Say one line and I will plan it.',
      launchSend: 'Send',
      launchSending: 'Sending…',
      launchError: 'Send failed',
      railRunning: 'Running sessions',
      railWaiting: 'Pending decisions',
      railSpaces: 'Active spaces',
      railRules: 'Active rules',
      railQuestions: 'Pending decisions',
      viewStatus: `View ${PANEL_NAME_EN}`,
      drawerSubtitle: 'What is running and what needs a decision',
      close: 'Close',
      runningNow: 'Running now',
      nothingRunning: 'No sessions are running',
      waitingYou: 'pending decision',
      waitingModel: 'waiting for model/tool',
      waitingDecision: 'Pending decisions',
      nothingWaiting: 'No pending decisions',
      handling: 'Handling',
      noHandling: 'Nothing needs handling',
      decisions: 'Decisions',
      noDecisions: 'No decisions in the ledger yet',
      decisionsCapped: 'Showing the newest 100 decisions',
      candidateElsewhere: '{count} candidate decisions await confirmation under Decisions.',
      migrationRequired: 'Memory state is not migrated to v2: run node scripts/migrate-context.mjs --apply and restart DSH.',
      decisionCandidate: 'To confirm',
      decisionActive: 'Active',
      confirmDecision: 'Confirm',
      ignoreDecision: 'Ignore',
      supersedeDecision: 'Supersede',
      supersedePlaceholder: 'Write the new complete decision; the old one stays and is marked superseded',
      decisionSource: 'Source',
      scopeAll: 'All',
      decisionSaved: 'Decision written to the ledger',
      decisionConfirmed: 'Candidate confirmed',
      decisionIgnored: 'Candidate ignored',
      decisionSuperseded: 'Decision superseded',
      contextLine: 'Context {percent} · pack {pack} · {count} compactions',
      contextUnavailable: 'Context meter unavailable',
      contextNoSample: 'No sample yet',
      contextStale: 'No new sample for 10+ minutes; send a message to re-measure',
      contextPendingInjection: 'Ledger changed; the next turn will re-inject',
      contextDegraded: 'Meter degraded; using a character estimate',
      draftToComposer: 'Click to put this quote into the composer',
      draftInserted: 'Poured into the composer — edit before sending',
      draftUnavailable: 'This conversation cannot take a draft right now',
      openSessionFirst: 'Open a session first',
      openSessionFirstHint: 'Open a session first; unanswered questions, starting todos, and draft insertion are unavailable until then.',
      draftNoInput: 'The composer in this session cannot take a draft; copy the text manually.',
      draftFailed: 'Could not insert the text into the composer; copy it manually.',
      ignore: 'Ignore',
      typeDecision: 'Decision',
      typeUnanswered: 'Unanswered',
      typeAccept: 'Review',
      acceptPass: 'Accept',
      confirmAccept: 'Confirm accept',
      confirmIgnore: 'Confirm ignore',
      requestRework: 'Request changes',
      reworkPlaceholder: 'Say what is wrong and what to change; the reason is written back to the task',
      submitRework: 'Send change request',
      acceptedNotice: 'Accepted — task closed',
      reworkSentNotice: 'Change requested — reason written back to the task',
      reworkReasonRequired: 'A change request needs a reason',
      taskGoal: 'Goal',
      taskDoneWhen: 'Done when',
      taskSession: 'Session',
      taskChecks: 'Checks',
      taskDeliverables: 'Deliverables',
      noChecks: 'No checks recorded yet',
      waitingAnswer: 'Waiting for an answer',
      runningTasks: 'Running tasks',
      nothingRunningTasks: 'No running tasks',
      todos: 'Todos',
      nothingTodos: 'No todos',
      startTodo: 'Start',
      waitingFor: 'Waiting',
      pendingAck: 'Received, working on it',
      pendingAckQueue: 'Received, working on it ({n} ahead)',
      sessionWaitSuffix: ' · pending decision',
      openSession: 'Open session',
      settings: 'Settings',
      settingsAssistant: 'Assistant and notifications',
      showReceipts: 'Show receipts in chat',
      reminderPref: 'Reminder time',
      reminderOff: 'Off',
      reminderMorning: 'Daily 09:00',
      reminderEvening: 'Daily 18:00',
      reminderNotImplemented: 'Saved as a preference; this version does not schedule reminders.',
      channelsNotImplemented: 'Channel connections are not implemented yet; these are placeholders.',
      settingsChannels: 'Channels',
      wechat: 'WeChat',
      email: 'Email',
      otherIm: 'Other IM',
      notConnected: 'Not connected',
      cancel: 'Cancel',
      reply: 'Reply',
      submit: 'Submit',
      replyPlaceholder: 'Write your answer (plain text)…',
      replySavedOnly: 'Saved to the brief, but the answer was not delivered to a session.',
      answerError: 'Submit failed: ',
      hostChecking: 'Checking the background version…',
      hostOutdated: 'The interface and background version do not match. Restart the app and try again.',
      hostCapabilities: 'Inline replies, release execution, new visible sessions and project questions return after restart.',
      hostUnreachable: 'Cannot reach the backend; retrying with backoff…',
      hostWriteBlocked: 'The backend is not ready; write actions are paused.',
      requestTimeout: 'Request timed out; try again.',
      errorRequest: 'The action did not complete; try again.',
      errorServer: 'The backend had an error; try again shortly.',
      errorBackupFailed: 'The pre-write backup failed and the write was aborted; check the data directory permissions.',
      errorStale: 'This item changed; refresh and try again.',
      errorInvalid: 'The input is invalid; check it and try again.',
      errorLedgerLimit: 'The decision limit was reached; retire some decisions first.',
      errorStoreBusy: 'Memory is busy; try again shortly.',
      errorWorkspace: 'Could not save the workspace setting; check the directory and try again.',
      sourceMessage: 'Message',
      sourceEvidence: 'Evidence',
      originUser: 'User',
      originAssistant: 'Assistant',
      originAuto: 'Automatic',
      originMigration: 'Migration',
      originUserEdit: 'User edit',
      originUnknown: 'Unknown origin',
      supersedeReason: 'Superseded by the user in Workbench',
      workspaceNoProject: 'No project selected',
      drawerLoading: 'Reading the Workbench…',
      drawerLoadFailed: 'Could not load Workbench data',
      drawerStale: 'Data may be stale (last updated {time})',
      emptyNextHint: 'Next: tell the assistant what you need in the conversation.',
      taskNoSession: 'This task has no session yet, so it cannot be opened.',
      stateMissing: 'The state file is missing. Reads are stopped and it was not treated as empty.',
      stateCorrupt: 'The state file is corrupt. The original was preserved and it was not treated as empty.',
      stateBackup: 'Restore from backup: {path}',
      stateNoBackup: 'No usable backup found; preserve the data directory and investigate.',
      stateLog: 'Log: {path}',
      stateCorruptCopy: 'Preserved copy: {path}',
      freshInstallHint: 'Fresh install: no memory yet. Tell the assistant what you need in the conversation to begin.',
      copyFailed: 'Could not copy the path; select the data directory manually.',
      openSessionFailed: 'Could not open this session; retry from the session list.',
      closeDrawerFailed: 'Could not close Workbench; try again.',
      expand: 'Expand',
      collapse: 'Collapse',
      answerSaved: 'Answer saved; the assistant will continue from it.',
      statusOpen: 'open',
      settingsData: 'Data and diagnostics',
      settingsWorkspace: 'Assistant workspace',
      workspaceDedicated: 'Use the dedicated workspace (default)',
      workspaceProject: 'Use an existing project directory',
      workspacePickProject: 'Choose a project…',
      workspacePickHint: 'Pick a project below; the choice is saved after selection.',
      workspaceOnlyNew: 'Affects only new Personal Bot sessions; existing sessions are not moved.',
      workspaceSaved: 'Assistant workspace setting saved.',
      workspaceError: 'That directory is unusable; fell back to the dedicated workspace: ',
      assistantWorkspaceName: 'Assistant space',
      projectSection: 'Projects',
      noProjectMatch: 'No matching project',
      limitTitle: 'Capabilities and limits',
      limitContinue: 'Continue an existing Session with personal_bot_session_send; the receipt is internal and hidden from chat, leaving only the coordinator reply visible.',
      limitNoNotice: 'A timeout reports still running as an internal receipt — that is not success. A final receipt follows if the target finishes while still waiting.',
      limitSubagent: 'New cross-project tasks use subagent; their completion notices return to this conversation automatically.',
      limitReadOnly: 'This page is read-only; archiving, deleting and renaming stay a manual sidebar action.',
      backToChat: 'Back to chat',
      tabWorkspaces: 'Workspaces',
      tabSessions: 'Sessions',
      tabSpaces: 'Spaces',
      tabLedger: 'Ledger',
      tabSettings: 'Settings',
      settingsHint: 'Data and diagnostics',
      startChat: 'Start chat',
      superAgent: 'Super Agent',
      send: 'Hand to Personal Bot',
      commandTitle: 'Give Personal Bot a command',
      commandPlaceholder: 'For example: audit all projects, fix the login page, and check the tests in the other two projects.',
      commandHint: 'Opens a new Personal Bot session with the command pre-filled; press Enter there to send.',
      workspaceAuto: 'Auto (current/recent workspace)',
      workspaces: 'Workspaces',
      workspace: 'Workspace',
      sessions: 'Sessions',
      recentChats: 'Personal Bot sessions',
      continueChat: 'Continue',
      open: 'Open',
      newChat: 'New chat',
      running: 'Running',
      idle: 'Idle',
      waiting: 'Pending decision',
      pinned: 'Pinned',
      noWorkspaces: 'No workspaces yet. Add a project directory in the sidebar and it appears here.',
      noSessions: 'No sessions yet.',
      noPersonalChats: 'No Personal Bot session yet. Use Start chat above.',
      memory: 'Project memory',
      ungrouped: 'Ungrouped',
      noSessionTitle: 'Untitled session',
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      updated: 'Updated',
      dataDir: 'Data folder',
      copy: 'Copy path',
      copied: 'Copied',
      loading: 'Reading project memory…',
      errorTitle: 'Could not read memory',
      retry: 'Retry',
      recovered: 'The state file was corrupt and has been backed up',
      spaces: 'Spaces',
      active: 'Active',
      archived: 'Archived',
      showArchived: 'Show archived',
      hideArchived: 'Hide archived',
      statSpaces: 'Active spaces',
      statQuestions: 'Open questions',
      statRules: 'Active rules',
      statChecks: 'Verification records',
      none: 'None',
      goal: 'Goal',
      projects: 'Projects',
      revision: 'rev',
      progress: 'Latest progress',
      suggestions: 'Suggested next steps',
      conventions: 'Conventions',
      briefDecisions: 'Decided items',
      nextSteps: 'Next steps',
      questions: 'Open questions',
      log: 'Progress log',
      tasks: 'Tasks',
      verifications: 'Verifications',
      description: 'Description',
      report: 'Report',
      evidence: 'Evidence',
      outstanding: 'Outstanding',
      deliverables: 'Deliverables',
      ledger: 'Ledger',
      showClosed: 'Show closed',
      hideClosed: 'Hide closed',
      noLedger: 'The ledger is empty.',
      emptyTitle: 'No spaces yet',
      emptyHint: 'Tell Personal Bot a goal in a session. It creates a space, dispatches tasks, verifies the result, and records progress here.',
      step1: 'Click Start chat above, or choose Personal Bot in a new session',
      step2: 'State the goal, for example “Fix the login page and verify it yourself”',
      step3: 'It delegates the work and reports back after verification',
      more: 'More',
      items: 'items',
      asked: 'asked',
      scope: 'Scope',
      replaces: 'Replaces',
      closeReason: 'Close reason',
      expires: 'Expires',
      statusQueued: 'Queued',
      statusRunning: 'Running',
      statusAwaiting: 'Pending decision',
      statusCompleted: 'Completed',
      statusCanceled: 'Canceled',
      statusTakeover: 'Taken over',
      statusVerified: 'Verified',
      verdictPass: 'Pass',
      verdictPassIssues: 'Pass with issues',
      verdictRework: 'Rework',
      verdictUnverified: 'Unverified',
      kindCorrection: 'Correction',
      kindConstraint: 'Constraint',
      kindOpenQuestion: 'Open question',
      kindContextGap: 'Pending decision',
    }

    const TASK_KEY = {
      queued: 'statusQueued',
      running: 'statusRunning',
      awaiting_user: 'statusAwaiting',
      completed: 'statusCompleted',
      canceled: 'statusCanceled',
      closed_takeover: 'statusTakeover',
      closed_verified: 'statusVerified',
    }
    const VERDICT_KEY = {
      pass: 'verdictPass',
      pass_with_issues: 'verdictPassIssues',
      rework: 'verdictRework',
      unverified: 'verdictUnverified',
    }
    const KIND_KEY = {
      correction: 'kindCorrection',
      constraint: 'kindConstraint',
      open_question: 'kindOpenQuestion',
      context_gap: 'kindContextGap',
    }

    const CSS = `
.pb-page{height:100%;overflow-y:auto;overflow-x:hidden;box-sizing:border-box;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.55;padding:calc(24px + var(--dsh-frame-top-clearance,0px)) 0 56px}
.pb-inner{width:min(1040px,calc(100% - 64px));margin:0 auto}
.pb-head{display:flex;align-items:flex-start;justify-content:space-between;gap:24px;padding-bottom:18px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pb-brand{display:flex;align-items:center;gap:12px;min-width:0}
.pb-logo{width:44px;height:44px;border-radius:12px;display:flex;align-items:center;justify-content:center;background:var(--dsw-alias-bg-layer-2);flex:0 0 auto}
.pb-h1{margin:0;font-size:18px;line-height:1.3;font-weight:600;letter-spacing:.01em}
.pb-sub{margin:2px 0 0;color:var(--dsw-alias-label-secondary);font-size:12px}
.pb-head-actions{display:flex;align-items:center;gap:10px;flex:0 0 auto;padding-top:2px}
.pb-updated{color:var(--dsw-alias-label-secondary);font-size:11px;white-space:nowrap}
.pb-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:8px;padding:6px 12px;font:inherit;font-size:12px;line-height:1.4;cursor:pointer;transition:background .15s ease,border-color .15s ease}
.pb-btn:hover{background:var(--dsw-alias-bg-layer-2)}
.pb-btn.is-primary{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.pb-btn:disabled{opacity:.55;cursor:default}
.pb-btn-small{padding:3px 9px;font-size:11px;border-radius:6px}
.pb-dir{display:flex;align-items:center;gap:10px;margin:14px 0 0;padding:8px 12px;border:1px dashed var(--dsw-alias-border-l1);border-radius:10px;color:var(--dsw-alias-label-secondary);font-size:11.5px;min-width:0}
.pb-dir-label{flex:0 0 auto}
.pb-dir-path{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--dsw-alias-label-primary);font-size:11.5px}
.pb-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:18px 0 22px}
.pb-stat{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:12px 14px;min-width:0}
.pb-stat-value{font-size:22px;font-weight:600;line-height:1.2}
.pb-stat-label{margin-top:2px;color:var(--dsw-alias-label-secondary);font-size:11.5px}
.pb-stat.is-warn .pb-stat-value{color:var(--dsw-alias-state-warn-primary)}
.pb-stat.is-pass .pb-stat-value{color:var(--dsw-alias-state-success-primary)}
.pb-banner{margin:0 0 16px;padding:9px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);font-size:12px;display:flex;align-items:center;gap:12px;justify-content:space-between}
.pb-banner.is-warn{border-color:var(--dsw-alias-state-warn-primary)}
.pb-banner.is-error{border-color:var(--dsw-alias-state-error-primary)}
.pb-section-head{display:flex;align-items:center;gap:10px;margin:0 0 12px}
.pb-h2{margin:0;font-size:14px;font-weight:600}
.pb-count{display:inline-flex;min-width:20px;height:20px;align-items:center;justify-content:center;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;padding:0 7px}
.pb-spacer{flex:1}
.pb-card{border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-layer-1)}
.pb-space+.pb-space{margin-top:12px}
.pb-space-head{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;width:100%;padding:14px 16px;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer;border-radius:14px}
.pb-space-head:hover{background:var(--dsw-alias-bg-layer-2)}
.pb-space-main{min-width:0;flex:1}
.pb-space-title{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.pb-space-name{margin:0;font-size:14px;font-weight:600;line-height:1.35;overflow-wrap:anywhere}
.pb-rev{color:var(--dsw-alias-label-secondary);font-size:11px}
.pb-progress{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:12px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}
.pb-space-side{display:flex;align-items:center;gap:12px;flex:0 0 auto;color:var(--dsw-alias-label-secondary);font-size:11px;padding-top:3px}
.pb-caret{font-size:12px;width:12px;text-align:center}
.pb-space-body{padding:2px 16px 16px;border-top:1px solid var(--dsw-alias-border-l1)}
.pb-meta-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 24px;padding:14px 0 0}
.pb-meta-label{display:block;color:var(--dsw-alias-label-secondary);font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;margin-bottom:2px}
.pb-meta-grid p{margin:0;overflow-wrap:anywhere}
.pb-sections{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 24px;margin-top:16px}
.pb-section{min-width:0}
.pb-section.pb-span-2{grid-column:1/-1}
.pb-section h4,.pb-sub h4{margin:0 0 4px;font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary);text-transform:uppercase;letter-spacing:.05em}
.pb-section ul{margin:0;padding-left:17px}
.pb-section li{overflow-wrap:anywhere}
.pb-section p{margin:0;overflow-wrap:anywhere}
.pb-muted{color:var(--dsw-alias-state-idle-primary);font-size:12px}
.pb-sub{margin-top:18px}
.pb-subhead{display:flex;align-items:baseline;gap:8px;margin-bottom:6px}
.pb-subhead h4{margin:0}
.pb-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.pb-row{padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-base);min-width:0}
.pb-row-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.pb-row-title{font-weight:500;overflow-wrap:anywhere;min-width:0}
.pb-row-time{margin-left:auto;color:var(--dsw-alias-label-secondary);font-size:10.5px;white-space:nowrap}
.pb-row-note{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:11.5px;overflow-wrap:anywhere}
.pb-code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:10.5px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);padding:1px 6px;border-radius:5px}
.pb-details{margin-top:4px}
.pb-details summary{cursor:pointer;color:var(--dsw-alias-label-secondary);font-size:11px}
.pb-details p{margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:11.5px;overflow-wrap:anywhere;white-space:pre-wrap}
.pb-chip{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:0 8px;height:20px;font-size:10.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap;flex:0 0 auto}
.pb-chip.is-active{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.pb-chip.is-pass{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}
.pb-chip.is-warn{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}
.pb-chip.is-error{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.pb-chip.is-idle{color:var(--dsw-alias-state-idle-primary)}
.pb-empty{margin-top:18px;padding:48px 24px;border:1px dashed var(--dsw-alias-border-l1);border-radius:16px;text-align:center;color:var(--dsw-alias-label-secondary)}
.pb-empty-icon{display:flex;justify-content:center;margin-bottom:10px;color:var(--dsw-alias-brand-primary)}
.pb-empty h2{margin:0 0 6px;font-size:15px;color:var(--dsw-alias-label-primary)}
.pb-empty p{margin:0 auto 14px;max-width:520px}
.pb-empty ol{display:inline-block;text-align:left;margin:0;padding-left:20px;line-height:1.9}
.pb-ledger{margin-top:26px}
.pb-loading{padding:80px 0;text-align:center;color:var(--dsw-alias-label-secondary)}
.pb-command{margin-top:18px;padding:16px}
.pb-command-head{display:flex;align-items:center;gap:10px;margin-bottom:10px}
.pb-command-head h2{margin:0;font-size:14px;font-weight:600}
.pb-textarea{width:100%;box-sizing:border-box;min-height:74px;resize:vertical;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);padding:10px 12px;font:inherit;font-size:13px;line-height:1.6;outline:none}
.pb-textarea:focus{border-color:var(--dsw-alias-brand-primary)}
.pb-textarea::placeholder{color:var(--dsw-alias-state-idle-primary)}
.pb-command-row{display:flex;align-items:center;gap:10px;justify-content:space-between;margin-top:10px;flex-wrap:wrap}
.pb-command-left{display:flex;align-items:center;gap:8px;min-width:0}
.pb-select{appearance:none;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:8px;padding:6px 10px;font:inherit;font-size:12px;max-width:320px;cursor:pointer}
.pb-hint{margin:8px 0 0;color:var(--dsw-alias-label-secondary);font-size:11px}
.pb-block{margin-top:26px}
.pb-block-head{display:flex;align-items:center;gap:10px;margin-bottom:12px}
.pb-ws-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.pb-ws{padding:14px;display:flex;flex-direction:column;gap:8px}
.pb-ws-head{display:flex;align-items:baseline;gap:8px;min-width:0}
.pb-ws-title{margin:0;font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pb-ws-path{color:var(--dsw-alias-label-secondary);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.pb-ws-meta{display:flex;align-items:center;gap:10px;color:var(--dsw-alias-label-secondary);font-size:11.5px}
.pb-ws-actions{display:flex;align-items:center;gap:8px;margin-top:2px}
.pb-session-group{margin-top:18px}
.pb-session-group:first-child{margin-top:0}
.pb-session-group-head{display:flex;align-items:baseline;gap:8px;margin-bottom:6px;min-width:0}
.pb-session-group-title{font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pb-session-group-path{color:var(--dsw-alias-label-secondary);font-size:10.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.pb-session-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.pb-session-row{display:flex;align-items:center;gap:10px;width:100%;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;text-align:left;cursor:pointer;min-width:0}
.pb-session-row:hover{background:var(--dsw-alias-bg-layer-2)}
.pb-dot{width:7px;height:7px;border-radius:50%;flex:0 0 auto;background:var(--dsw-alias-state-idle-primary)}
.pb-dot.is-running{background:var(--dsw-alias-state-success-primary)}
.pb-dot.is-waiting{background:var(--dsw-alias-state-warn-primary)}
.pb-session-title{font-weight:500;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
.pb-session-meta{color:var(--dsw-alias-label-secondary);font-size:10.5px;white-space:nowrap;flex:0 0 auto}
.pb-super-chats{padding:14px 16px;margin-top:18px}
.pb-chat-list{display:flex;flex-direction:column;gap:6px}
.pb-chat-row{display:flex;align-items:center;gap:12px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-base);min-width:0}
.pb-chat-main{min-width:0;flex:1}
.pb-chat-title{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pb-divider{height:1px;background:var(--dsw-alias-border-l1);margin:30px 0 0}
.pb-tabs{display:flex;align-items:center;gap:2px;margin:18px 0 22px;border-bottom:1px solid var(--dsw-alias-border-l1);overflow-x:auto}
.pb-tab{appearance:none;border:0;background:none;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12.5px;padding:8px 12px;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px;white-space:nowrap}
.pb-tab:hover{color:var(--dsw-alias-label-primary)}
.pb-tab.is-active{color:var(--dsw-alias-brand-primary);border-bottom-color:var(--dsw-alias-brand-primary)}
.pb-tab-body{min-height:180px}
.pb-settings{margin-top:4px;padding:16px}
.pb-settings h3{margin:0 0 4px;font-size:13px;font-weight:600}
.pb-settings p{margin:0 0 12px;color:var(--dsw-alias-label-secondary);font-size:11.5px}
.pb-status-summary{margin:16px 0 0}
.pb-limits{margin:8px 0 16px;padding-left:18px;color:var(--dsw-alias-label-secondary);font-size:11.5px;line-height:1.6}
.pb-limits li{margin:4px 0}
.pb-launch{min-height:calc(100vh - 140px);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:32px 20px;box-sizing:border-box}
.pb-launch-head{text-align:center;margin:0 0 22px}
.pb-launch-title{margin:0;font-size:21px;line-height:1.35;font-weight:600;letter-spacing:.01em;color:var(--dsw-alias-label-primary)}
.pb-launch-desc{margin:6px 0 0;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.pb-launch-composer{width:min(560px,100%);position:relative}
.pb-launch-input{width:100%;box-sizing:border-box;min-height:96px;resize:none;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);padding:12px 14px 44px;font:inherit;font-size:12.5px;line-height:1.6}
.pb-launch-input::placeholder{color:var(--dsw-alias-label-secondary)}
.pb-launch-input:focus{outline:none;border-color:var(--dsw-alias-border-l2)}
.pb-launch-actions{position:absolute;right:10px;bottom:10px}
.pb-launch-send{appearance:none;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:8px;padding:4px 12px;font:inherit;font-size:12.5px;cursor:pointer}
.pb-launch-send:hover:not(:disabled){color:var(--dsw-alias-label-primary)}
.pb-launch-send:disabled{opacity:.5;cursor:default}
.pb-launch-examples{margin-top:16px;display:flex;flex-wrap:wrap;justify-content:center;gap:8px;width:min(620px,100%)}
.pb-launch-example{appearance:none;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:999px;padding:6px 12px;font:inherit;font-size:12.5px;line-height:1.4;cursor:pointer;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pb-launch-example:hover{color:var(--dsw-alias-label-primary)}
.pb-launch-status{margin:14px 0 0;display:flex;align-items:center;justify-content:center;gap:8px;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-secondary);text-align:center}
.pb-launch-retry{appearance:none;border:0;background:transparent;padding:0;font:inherit;font-size:12.5px;color:var(--dsw-alias-label-primary);text-decoration:underline;cursor:pointer}
.pb-launch-loading{min-height:calc(100vh - 140px);display:flex;align-items:center;justify-content:center;font-size:12.5px;color:var(--dsw-alias-label-secondary)}
.pb-launch-reason{margin-top:10px}
.pb-welcome{width:min(520px,100%);margin:16px auto 0;text-align:center}
.pb-welcome-lead{margin:0 0 10px;font-size:12.5px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.pb-welcome-examples{display:flex;flex-wrap:wrap;justify-content:center;gap:8px}
.pb-drawer{height:100%;min-height:0;overflow-y:auto;box-sizing:border-box;padding:14px 16px;background:transparent;color:var(--dsw-alias-label-primary);font-size:12.5px}
.pb-drawer-head{position:sticky;top:0;z-index:3;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0 10px;border-bottom:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base)}
.pb-drawer-head h2{margin:0;font-size:12px;font-weight:600}
.pb-drawer-actions{display:flex;align-items:center;gap:2px}
.pb-drawer-action{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font-size:14px;line-height:1;cursor:pointer;padding:4px 5px;border-radius:6px}
.pb-drawer-action:hover,.pb-drawer-action.is-active{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.pb-drawer-section{margin-top:16px}
.pb-drawer-section h3{margin:0 0 2px;padding-bottom:6px;border-bottom:1px solid var(--dsw-alias-border-l1);font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary)}
.pb-drawer-row{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;padding:9px 0;border:0;border-bottom:1px solid var(--dsw-alias-border-l1);background:transparent;font:inherit;text-align:left;color:inherit}
.pb-drawer-row:last-child{border-bottom:0}
button.pb-drawer-row{cursor:pointer}
button.pb-drawer-row:hover .pb-drawer-row-main strong{color:var(--dsw-alias-brand-primary)}
.pb-drawer-dot{width:6px;height:6px;border-radius:50%;flex:0 0 auto}
.pb-drawer-dot.is-running{background:var(--dsw-alias-brand-primary)}
.pb-drawer-dot.is-waiting{background:var(--dsw-alias-label-secondary)}
.pb-drawer-row-main{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 auto}
.pb-drawer-row-main strong{font-size:12.5px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pb-drawer-row-main span{color:var(--dsw-alias-label-secondary);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pb-drawer-row-main .pb-drawer-question{white-space:normal;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;line-height:1.5;word-break:break-word}
.pb-drawer-row-main .pb-drawer-question.is-expanded{display:block;-webkit-line-clamp:unset}
.pb-drawer-duration{flex:0 0 auto;color:var(--dsw-alias-label-secondary);font-size:12px;white-space:nowrap}
.pb-drawer-empty{margin:0;padding:10px 0;color:var(--dsw-alias-label-secondary);font-size:12px}
.pb-drawer-success{margin:6px 0 0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5}
.pb-drawer-question{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;line-height:1.5;word-break:break-word}
.pb-drawer-question.is-expanded{display:block;-webkit-line-clamp:unset}
.pb-drawer-space{display:block;margin-top:3px;color:var(--dsw-alias-label-tertiary);font-size:11px}
.pb-modal-backdrop{position:fixed;inset:0;z-index:80;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45);padding:24px}
.pb-modal{width:min(520px,calc(100vw - 32px));max-height:min(720px,calc(100vh - 48px));overflow:auto;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;box-shadow:0 18px 60px rgba(0,0,0,.35);padding:16px 18px}
.pb-modal-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-bottom:8px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pb-modal-head h2{margin:0;font-size:14px;font-weight:600}
.pb-modal-body{padding-top:4px}
.pb-modal-body .pb-drawer-section:first-child{margin-top:8px}
@media (max-width:700px){.pb-modal-backdrop{align-items:stretch;padding:0}.pb-modal{width:100%;max-height:none;height:100%;border-radius:0;padding:18px}}
.pb-drawer-banner{margin:8px 0 0;padding:8px 9px;border:1px solid var(--dsw-alias-border-l1);border-left:3px solid var(--dsw-alias-brand-primary);border-radius:5px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5;display:flex;align-items:center;justify-content:space-between;gap:10px}
.pb-drawer-banner.is-warn{border-color:var(--dsw-alias-state-warn-primary)}
.pb-drawer-banner.is-error{border-color:var(--dsw-alias-state-error-primary)}
.pb-drawer-banner>span{min-width:0;word-break:break-word}
.pb-drawer-state{margin-top:16px;padding:32px 12px;border:1px dashed var(--dsw-alias-border-l1);border-radius:10px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:12.5px;line-height:1.6}
.pb-drawer-state p{margin:0 0 10px}
.pb-drawer-state p:last-child{margin-bottom:0}
.pb-drawer-error{margin:6px 0 0;color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:1.5}
.pb-drawer-wait{border-bottom:1px solid var(--dsw-alias-border-l1)}
.pb-drawer-wait:last-child{border-bottom:0}
.pb-drawer-pair{padding:6px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}
.pb-drawer-pair:last-child{border-bottom:0}
.pb-drawer-pair-q{margin:0;font-size:12.5px;line-height:1.45;color:var(--dsw-alias-label-primary)}
.pb-drawer-pair-q b{font-weight:600}
.pb-drawer-pair-a{margin:2px 0 0;font-size:12.5px;line-height:1.45;color:var(--dsw-alias-label-secondary)}
.pb-drawer-pair-batch{margin:0 0 2px;font-size:11px;color:var(--dsw-alias-label-secondary)}
.pb-drawer-todo .pb-drawer-text-button{white-space:nowrap}
.pb-composer-ack{font-size:12.5px;line-height:1.4;color:var(--dsw-alias-label-secondary);padding:2px 4px;text-align:center;width:100%;box-sizing:border-box}
.pb-drawer-wait .pb-drawer-row{border-bottom:0}
.pb-drawer-row-actions{display:flex;align-items:center;gap:8px;flex:0 0 auto}
.pb-drawer-reply{padding:0 0 10px;display:flex;flex-direction:column;gap:8px}
.pb-drawer-reply textarea{width:100%;box-sizing:border-box;min-height:64px;resize:vertical;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l1);border-radius:7px;padding:7px 8px;font:inherit;font-size:12.5px;line-height:1.5}
.pb-drawer-reply textarea:focus{outline:none;border-color:var(--dsw-alias-brand-primary)}
.pb-drawer-reply-actions{display:flex;align-items:center;gap:10px}
.pb-drawer-submit{appearance:none;border:1px solid var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-layer-1);border-radius:6px;padding:4px 10px;font:inherit;font-size:12px;cursor:pointer}
.pb-drawer-submit:disabled{opacity:.45;cursor:default}
.pb-drawer-setting{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 0;border-bottom:1px solid var(--dsw-alias-border-l1);font-size:12.5px;min-height:20px}
.pb-drawer-setting:last-of-type{border-bottom:0}
.pb-drawer-setting.is-disabled{color:var(--dsw-alias-label-tertiary)}
.pb-drawer-muted{color:var(--dsw-alias-label-tertiary);font-size:12px;white-space:nowrap}
.pb-drawer-hint{margin:6px 0 0;color:var(--dsw-alias-label-tertiary);font-size:11.5px;line-height:1.5;white-space:normal}
.pb-drawer-setting select{max-width:130px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l1);border-radius:6px;padding:3px 6px;font:inherit;font-size:12px}
.pb-drawer-setting input[type=checkbox]{accent-color:var(--dsw-alias-brand-primary);width:14px;height:14px}
.pb-drawer-text-button{appearance:none;border:0;background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:12px;cursor:pointer;padding:2px 0}
.pb-drawer-text-button:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}
.pb-drawer-path{display:block;margin:4px 0 0;color:var(--dsw-alias-label-secondary);font-size:12px;word-break:break-all;line-height:1.5}@media (max-width:900px){.pb-ws-grid{grid-template-columns:1fr}}
@media (max-width:980px){.pb-inner{width:calc(100% - 40px)}}
@media (max-width:760px){.pb-inner{width:calc(100% - 32px)}.pb-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.pb-sections{grid-template-columns:1fr}.pb-space-side{display:none}.pb-session-meta{display:none}.pb-command-row{align-items:stretch}.pb-command-left{flex-wrap:wrap}.pb-select{max-width:100%}}
@media (max-width:700px){.pb-launch-title{font-size:18px}.pb-launch-head{margin-bottom:18px}.pb-launch-examples{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));width:min(420px,100%)}.pb-launch-example{white-space:normal;text-align:center;min-width:0;width:100%;overflow-wrap:anywhere}}
/* Workbench v2 — 4px grid, three type levels, one shape per entry class. */
.pb-drawer{--pb-wb-pad:12px;--pb-wb-in:8px;--pb-wb-item:10px;--pb-wb-section:20px;padding:16px var(--pb-wb-pad)}
.pb-drawer-context{margin-top:16px;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l1);font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.pb-drawer-section{margin-top:var(--pb-wb-section)}
.pb-drawer-section h3{display:flex;align-items:center;gap:6px;margin:0 0 8px;padding:0;border:0;font-size:12px;font-weight:600;line-height:1.3;color:var(--dsw-alias-label-primary)}
.pb-wb-count{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 5px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:500;line-height:1}
.pb-wb-item{display:flex;align-items:flex-start;gap:var(--pb-wb-in);width:100%;box-sizing:border-box;padding:var(--pb-wb-in);margin:0;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;text-align:left;min-width:0}
.pb-wb-item + .pb-wb-item{margin-top:var(--pb-wb-item)}
button.pb-wb-item{cursor:pointer}
button.pb-wb-item:disabled{opacity:.55;cursor:default}
button.pb-wb-item:disabled:hover{background:transparent}
.pb-wb-item:hover{background:var(--dsw-alias-bg-layer-2)}
.pb-wb-dot{width:8px;height:8px;flex:0 0 auto;margin-top:5px;border-radius:50%;background:#3fb950}
.pb-wb-dot.is-waiting{background:#d29922}
.pb-wb-main{display:flex;flex-direction:column;gap:2px;flex:1 1 auto;min-width:0}
.pb-wb-title{font-size:12.5px;font-weight:500;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pb-wb-sub{font-size:11.5px;line-height:1.4;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pb-wb-meta{flex:0 0 auto;font-size:11.5px;line-height:1.4;color:var(--dsw-alias-label-secondary);white-space:nowrap;padding-top:2px}
.pb-wb-meta.is-overdue{color:#d29922}
.pb-wb-num{flex:0 0 auto;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-tertiary)}
.pb-drawer-empty{margin:0;padding:4px 0;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:1.5;text-align:center}
.pb-wb-clamp{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word;font-size:12.5px;line-height:1.45}
.pb-wb-clamp.is-expanded{display:block;-webkit-line-clamp:unset;white-space:pre-wrap}
.pb-wb-pending .pb-wb-main{gap:0}
.pb-wb-pending-text{display:flex;align-items:flex-start;gap:6px;min-width:0}
.pb-wb-pending-text .pb-wb-clamp{flex:1 1 auto;min-width:0}
.pb-wb-q{flex:1 1 auto;min-width:0;font-size:12.5px;line-height:1.4;color:var(--dsw-alias-label-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pb-wb-q.is-expanded{white-space:normal;word-break:break-word}
.pb-wb-a{flex:1 1 auto;min-width:0;font-size:12.5px;line-height:1.4;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pb-wb-a.is-expanded{white-space:normal;word-break:break-word}
.pb-wb-arrow{flex:0 0 auto;font-size:11px;line-height:1.4;color:var(--dsw-alias-label-tertiary)}
.pb-wb-batch{font-size:11px;line-height:1.4;color:var(--dsw-alias-label-tertiary)}
.pb-wb-todo{align-items:center}
.pb-wb-todo-text{flex:1 1 auto;min-width:0;font-size:12.5px;line-height:1.4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pb-wb-start{flex:0 0 auto;border:0;background:none;padding:0;font:inherit;font-size:11px;line-height:1.4;color:var(--dsw-alias-brand-primary);cursor:pointer}
.pb-wb-start:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}
.pb-wb-tag{display:inline-flex;align-items:center;height:16px;padding:0 5px;border-radius:4px;font-size:11px;line-height:1;flex:0 0 auto;margin-top:2px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.pb-wb-tag.is-decision{color:#d29922}
.pb-wb-tag.is-unanswered{color:var(--dsw-alias-brand-primary)}
.pb-wb-tag.is-accept{color:#3fb950}
.pb-wb-q-toggle{appearance:none;border:0;background:none;padding:0;margin:0;font:inherit;color:inherit;text-align:left;cursor:pointer;min-width:0;display:block;width:100%}
.pb-wb-row-actions{display:flex;align-items:center;gap:6px;flex:0 0 auto;flex-wrap:wrap}
.pb-wb-pending{cursor:pointer}
.pb-wb-pending .pb-wb-text{cursor:pointer}
.pb-drawer{container-type:inline-size}
.pb-wb-text{appearance:none;border:0;background:none;padding:0;font:inherit;font-size:11px;line-height:1.4;color:var(--dsw-alias-brand-primary);cursor:pointer;white-space:nowrap;min-width:72px;text-align:center}
.pb-wb-text:disabled{color:var(--dsw-alias-label-tertiary);cursor:default}
.pb-wb-accept{flex-wrap:wrap;align-items:flex-start}
.pb-wb-accept .pb-wb-main{flex:1 1 150px}
.pb-wb-decision-full{margin:0 0 6px;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-primary);font-size:12px;line-height:1.55}
.pb-wb-accept-detail{display:flex;flex-direction:column;gap:2px;margin-top:4px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary);word-break:break-word}
.pb-wb-accept-detail p{margin:0}
.pb-wb-accept-detail b{color:var(--dsw-alias-label-primary);font-weight:600}
.pb-wb-accept-btn{appearance:none;border:1px solid var(--dsw-alias-brand-primary);background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-layer-1);border-radius:5px;padding:2px 8px;font:inherit;font-size:11px;line-height:1.4;cursor:pointer;white-space:nowrap;min-width:88px;text-align:center}
.pb-wb-accept-btn:disabled{opacity:.5;cursor:default}
.pb-wb-rework{width:100%;display:flex;flex-direction:column;gap:6px;margin-top:6px;flex-basis:100%}
.pb-wb-rework textarea{width:100%;box-sizing:border-box;resize:vertical;min-height:48px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l1);border-radius:6px;padding:6px 8px;font:inherit;font-size:11.5px;line-height:1.5}
.pb-wb-rework-actions{display:flex;gap:6px}
.pb-wb-link{appearance:none;border:0;background:none;padding:0;font:inherit;color:var(--dsw-alias-brand-primary);cursor:pointer;word-break:break-all;text-align:left}
/* Unified two-part rows: content block on top, actions block underneath. Never overlay. */
.pb-wb-row{align-items:flex-start}
.pb-wb-body{display:flex;flex-direction:column;gap:6px;flex:1 1 auto;min-width:0}
.pb-wb-content{appearance:none;border:0;background:none;padding:0;margin:0;font:inherit;color:inherit;text-align:left;display:flex;flex-direction:column;gap:2px;min-width:0;width:100%;cursor:pointer}
.pb-wb-desc{font-size:11.5px;line-height:1.5;color:var(--dsw-alias-label-secondary);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word;overflow-wrap:anywhere;white-space:normal}
.pb-wb-desc.is-expanded{display:block;-webkit-line-clamp:unset}
.pb-wb-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;justify-content:flex-end;width:100%;min-width:0}
.pb-wb-actions .pb-wb-meta{margin-right:auto;padding-top:0}
.pb-wb-actions .pb-wb-text{min-width:72px;text-align:center}
.pb-wb-actions .pb-wb-accept-btn{min-width:88px;text-align:center}
@container (max-width: 340px){.pb-wb-actions{flex-direction:column;align-items:stretch}.pb-wb-actions > *{width:100%;min-width:0;text-align:center}.pb-wb-actions .pb-wb-meta{margin-right:0;text-align:left}}
.pb-wb-pending .pb-wb-content{flex-direction:column;align-items:stretch}
.pb-wb-pending-text{display:flex;align-items:flex-start;gap:6px;min-width:0;width:100%}
.pb-wb-pending-text .pb-wb-desc{flex:1 1 auto;min-width:0}

`

    /* ---------------------------------------------------------------- */
    /* Helpers                                                           */
    /* ---------------------------------------------------------------- */

    function fmtTime(value) {
      if (!value) return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return String(value)
      return date.toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    }

    /** Case/whitespace-insensitive text key for cross-source de-duplication. */
    function normalizeQuestionText(value) {
      return String(value ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
    }

    function shortRef(value) {
      const text = String(value ?? '')
      return text.length > 18 ? `${text.slice(0, 18)}…` : text
    }

    /** null means "no usable sample"; 0 is a real measurement and must show 0%. */
    function readContextPercent(value) {
      if (value === null || value === undefined || value === '') return null
      const number = Number(value)
      return Number.isFinite(number) ? number : null
    }

    function contextPercentLabel(value) {
      const number = readContextPercent(value)
      return number === null ? '—' : `${number.toFixed(0)}%`
    }

    function fmtClock(ms) {
      if (!ms) return ''
      return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    }

    /**
     * One drawer-level data state: loading, error, stale (old data kept after
     * a failed poll), or ready. Sections render only for stale/ready, so an
     * empty list is never mistaken for a failed or in-flight fetch.
     */
    function deriveDataState(snap) {
      if (!snap?.data) {
        if (snap?.loading) return 'loading'
        if (snap?.error) return 'error'
        return 'loading'
      }
      return snap.error ? 'stale' : 'ready'
    }

    /**
     * Compatibility rule: a host is usable when its API version is at least
     * the minimum the client was built against and it advertises every
     * capability the drawer's write actions call. Newer API versions are
     * accepted; missing capabilities are treated as outdated.
     */
    function resolveHostStatus(info, options = {}) {
      const minApi = Number.isFinite(Number(options.minApiVersion))
        ? Number(options.minApiVersion)
        : MIN_HOST_API
      const required = Array.isArray(options.requiredCapabilities)
        ? options.requiredCapabilities
        : REQUIRED_HOST_CAPABILITIES
      if (info?.ok !== true) return 'outdated'
      const apiVersion = Number(info.apiVersion)
      if (!Number.isFinite(apiVersion) || apiVersion < minApi) return 'outdated'
      if (!Array.isArray(info.capabilities)) return 'outdated'
      if (!required.every((capability) => info.capabilities.includes(capability))) return 'outdated'
      return 'ready'
    }

    /** 404/405 means the running host predates the route; everything else is transport. */
    function classifyHostFailure(status) {
      return status === 404 || status === 405 ? 'outdated' : 'unreachable'
    }

    /** A write route missing on the running host is a version problem, not a validation error. */
    function isWriteRouteMissing(response, result) {
      if (response?.status === 405) return true
      if (/GET only/i.test(result?.error ?? '')) return true
      return response?.status === 404 && /unknown route/i.test(result?.error ?? '')
    }

    /** 2s, 5s, 15s, then keep probing every 15s until the host answers. */
    function nextHostRetryDelay(attempt) {
      const index = Math.min(
        Math.max(0, Number(attempt) || 0),
        HOST_RETRY_DELAYS.length - 1,
      )
      return HOST_RETRY_DELAYS[index]
    }

    function requestErrorMessage(error, t) {
      if (error?.code === REQUEST_TIMEOUT_CODE) return t('requestTimeout')
      return String(error?.message ?? error)
    }

    const ORIGIN_KEY = {
      user: 'originUser',
      assistant: 'originAssistant',
      auto: 'originAuto',
      migration: 'originMigration',
      'user-edit': 'originUserEdit',
    }

    function originLabel(origin, t) {
      return origin ? t(ORIGIN_KEY[origin] ?? 'originUnknown') : ''
    }

    /** Short, user-facing error text; never echoes DECISION_* codes or "GET only". */
    function humanizeError(error, t) {
      const code = String(error?.code ?? '')
      const status = Number(error?.status)
      if (code === REQUEST_TIMEOUT_CODE) return t('requestTimeout')
      if (code === 'STATE_MISSING') return t('stateMissing')
      if (code === 'STATE_CORRUPT') return t('stateCorrupt')
      if (code === 'STORE_BACKUP_FAILED') return t('errorBackupFailed')
      if (code === 'MIGRATION_REQUIRED') return t('migrationRequired')
      if (code === 'HOST_OUTDATED') return t('hostOutdated')
      if (
        code === 'DECISION_NOT_FOUND' ||
        code === 'DECISION_NOT_CANDIDATE' ||
        code === 'DECISION_NOT_ACTIVE' ||
        code === 'CONFLICT'
      ) {
        return t('errorStale')
      }
      if (
        code === 'DECISION_TEXT_INVALID' ||
        code === 'DECISION_SCOPE_INVALID' ||
        code === 'DECISION_SOURCE_REQUIRED' ||
        code === 'VALIDATION_FAILED' ||
        code === 'ACCEPT_INVALID' ||
        code === 'ANSWER_INVALID'
      ) {
        return t('errorInvalid')
      }
      if (code === 'WORKSPACE_INVALID') return t('errorWorkspace')
      if (code === 'LEDGER_LIMIT') return t('errorLedgerLimit')
      if (code === 'STORE_BUSY') return t('errorStoreBusy')
      if (/GET only/i.test(String(error?.message ?? ''))) return t('hostOutdated')
      if (status === 404 || status === 405) return t('hostOutdated')
      if (status >= 500) return t('errorServer')
      return t('errorRequest')
    }

    function responseError(response, result, fallback) {
      const error = new Error(result?.error || fallback || `HTTP ${response?.status ?? '?'}`)
      error.code = result?.code ?? null
      error.status = response?.status ?? null
      return error
    }

    /**
     * Fetch with a hard timeout. The race guarantees rejection even if the
     * underlying fetch ignores AbortController; aborting still cancels the
     * network request where the browser supports it.
     */
    async function fetchWithTimeout(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
      const controller = new AbortController()
      let timer
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          const error = new Error(REQUEST_TIMEOUT_CODE)
          error.code = REQUEST_TIMEOUT_CODE
          reject(error)
        }, timeoutMs)
      })
      try {
        return await Promise.race([
          fetch(url, { ...options, signal: controller.signal }),
          timeout,
        ])
      } catch (error) {
        if (controller.signal.aborted) {
          const timedOut = new Error(REQUEST_TIMEOUT_CODE)
          timedOut.code = REQUEST_TIMEOUT_CODE
          throw timedOut
        }
        throw error
      } finally {
        clearTimeout(timer)
      }
    }

    /** Run one write with a busy flag that is cleared even on timeout/rejection. */
    async function runWithBusy(setBusy, task, isActive) {
      setBusy(true)
      try {
        return await task()
      } finally {
        if (typeof isActive !== 'function' || isActive()) setBusy(false)
      }
    }

    function recordAction(action, ok, detail) {
      fetch('/plugins/dsh-personal-bot/client-action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, ok, detail }),
      }).catch(() => {})
    }

    function taskKey(status) {
      return TASK_KEY[status] ?? 'statusQueued'
    }

    function taskClass(status) {
      if (status === 'completed' || status === 'closed_verified') return 'is-pass'
      if (status === 'running') return 'is-active'
      if (status === 'awaiting_user') return 'is-warn'
      return 'is-idle'
    }

    function verdictKey(verdict) {
      return VERDICT_KEY[verdict] ?? 'verdictUnverified'
    }

    function verdictClass(verdict) {
      if (verdict === 'pass') return 'is-pass'
      if (verdict === 'pass_with_issues') return 'is-warn'
      if (verdict === 'rework') return 'is-error'
      return 'is-idle'
    }

    function kindKey(kind) {
      return KIND_KEY[kind] ?? 'kindOpenQuestion'
    }

    function kindClass(kind) {
      if (kind === 'correction') return 'is-warn'
      if (kind === 'constraint') return 'is-active'
      if (kind === 'context_gap') return 'is-idle'
      return 'is-warn'
    }

    function bulletSection(t, title, items) {
      const list = Array.isArray(items) ? items.filter((item) => String(item ?? '').trim()) : []
      return h(
        'div',
        { className: 'pb-section' },
        h('h4', null, title),
        list.length
          ? h('ul', null, list.map((item, index) => h('li', { key: index }, String(item))))
          : h('p', { className: 'pb-muted' }, t('none')),
      )
    }

    /* ---------------------------------------------------------------- */
    /* Icon                                                              */
    /* ---------------------------------------------------------------- */

    function BotIcon({ size = 16, active = false }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 36 36',
          'aria-hidden': true,
          style: {
            display: 'block',
            color: active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)',
            flex: '0 0 auto',
          },
        },
        h('g', { fill: 'currentColor' },
          h('rect', { x: 8, y: 10, width: 20, height: 18, rx: 6 }),
          h('rect', { x: 4, y: 15, width: 3.2, height: 8, rx: 1.6 }),
          h('rect', { x: 28.8, y: 15, width: 3.2, height: 8, rx: 1.6 }),
          h('rect', { x: 17, y: 6, width: 2, height: 4, rx: 1 }),
          h('circle', { cx: 18, cy: 4.6, r: 1.8 }),
        ),
        h('rect', { x: 11, y: 14.5, width: 14, height: 8.5, rx: 4.25, fill: '#1E2440' }),
        h('circle', { cx: 14.7, cy: 18.8, r: 1.35, fill: '#AEB9FF' }),
        h('circle', { cx: 21.3, cy: 18.8, r: 1.35, fill: '#AEB9FF' }),
        h('rect', { x: 14, y: 25.4, width: 8, height: 1.4, rx: 0.7, fill: '#AEB9FF' }),
      )
    }

    /* ---------------------------------------------------------------- */
    /* Data                                                              */
    /* ---------------------------------------------------------------- */

    function useSnapshot() {
      const [snap, setSnap] = React.useState({
        data: null,
        error: null,
        errorCode: null,
        errorDetail: null,
        loading: true,
        at: 0,
      })

      const fetchSnapshot = React.useCallback(async (showLoading) => {
        if (showLoading) setSnap((prev) => ({ ...prev, loading: true }))
        try {
          const response = await fetchWithTimeout(ROUTE, {
            cache: 'no-store',
            headers: { accept: 'application/json' },
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok || !payload || payload.ok !== true) {
            const error = new Error(payload?.error || `HTTP ${response.status}`)
            error.code = payload?.code ?? null
            error.detail = payload ?? null
            throw error
          }
          setSnap({
            data: payload,
            error: null,
            errorCode: null,
            errorDetail: null,
            loading: false,
            at: Date.now(),
          })
        } catch (error) {
          setSnap((prev) => ({
            ...prev,
            loading: false,
            error: String(error?.message ?? error),
            errorCode: error?.code ?? null,
            errorDetail: error?.detail ?? null,
          }))
        }
      }, [])

      React.useEffect(() => {
        let stopped = false
        fetchSnapshot(false)
        const timer = setInterval(() => {
          if (!stopped && document.visibilityState !== 'hidden') fetchSnapshot(false)
        }, 5000)
        return () => {
          stopped = true
          clearInterval(timer)
        }
      }, [fetchSnapshot])

      const reload = React.useCallback(() => fetchSnapshot(true), [fetchSnapshot])
      return { ...snap, reload }
    }

    /* ---------------------------------------------------------------- */
    /* Small components                                                  */
    /* ---------------------------------------------------------------- */

    function Stat({ label, value, tone }) {
      return h(
        'div',
        { className: tone ? `pb-stat ${tone}` : 'pb-stat' },
        h('div', { className: 'pb-stat-value' }, String(value)),
        h('div', { className: 'pb-stat-label' }, label),
      )
    }

    function LogSection({ t, log }) {
      const entries = Array.isArray(log) ? log : []
      return h(
        'div',
        { className: 'pb-section' },
        h('h4', null, t('log')),
        entries.length
          ? h(
              'ul',
              null,
              entries.slice(-8).map((entry, index) =>
                h(
                  'li',
                  { key: index },
                  `${entry.date ?? ''} ${entry.summary ?? ''}`.trim(),
                  entry.reportPath ? h('span', { className: 'pb-muted' }, ` (${entry.reportPath})`) : null,
                ),
              ),
            )
          : h('p', { className: 'pb-muted' }, t('none')),
      )
    }

    function QuestionSection({ t, questions }) {
      const list = Array.isArray(questions) ? questions : []
      return h(
        'div',
        { className: 'pb-section' },
        h('h4', null, t('questions')),
        list.length
          ? h(
              'ul',
              null,
              list.map((question, index) =>
                h(
                  'li',
                  { key: index },
                  question.question,
                  question.status && question.status !== 'open'
                    ? h('span', { className: 'pb-muted' }, ` (${question.status})`)
                    : null,
                  question.answer ? h('span', { className: 'pb-muted' }, ` → ${question.answer}`) : null,
                  h('span', { className: 'pb-muted' }, ` · ${t('asked')} ${question.askedCount ?? 0}`),
                ),
              ),
            )
          : h('p', { className: 'pb-muted' }, t('none')),
      )
    }

    function TaskList({ t, tasks }) {
      const list = Array.isArray(tasks) ? tasks : []
      if (!list.length) {
        return h('div', { className: 'pb-sub' }, h('h4', null, t('tasks')), h('p', { className: 'pb-muted' }, t('none')))
      }
      const visible = list.slice(-30).reverse()
      return h(
        'div',
        { className: 'pb-sub' },
        h(
          'div',
          { className: 'pb-subhead' },
          h('h4', null, `${t('tasks')} (${list.length})`),
          list.length > 30 ? h('span', { className: 'pb-muted' }, `${t('more')} ${list.length - 30} ${t('items')}`) : null,
        ),
        h(
          'ul',
          { className: 'pb-list' },
          visible.map((task) =>
            h(
              'li',
              { key: task.id, className: 'pb-row' },
              h(
                'div',
                { className: 'pb-row-head' },
                h('span', { className: `pb-chip ${taskClass(task.status)}` }, t(taskKey(task.status))),
                h('span', { className: 'pb-row-title' }, task.title),
                task.agentName ? h('code', { className: 'pb-code' }, task.agentName) : null,
                h('span', { className: 'pb-row-time' }, fmtTime(task.updatedAt)),
              ),
              task.report ? h('p', { className: 'pb-row-note' }, `${t('report')}: ${task.report}`) : null,
              task.description
                ? h(
                    'details',
                    { className: 'pb-details' },
                    h('summary', null, t('description')),
                    h('p', null, task.description),
                  )
                : null,
            ),
          ),
        ),
      )
    }

    function VerificationList({ t, records }) {
      const list = Array.isArray(records) ? records : []
      if (!list.length) {
        return h(
          'div',
          { className: 'pb-sub' },
          h('h4', null, t('verifications')),
          h('p', { className: 'pb-muted' }, t('none')),
        )
      }
      const visible = list.slice(-8).reverse()
      return h(
        'div',
        { className: 'pb-sub' },
        h('div', { className: 'pb-subhead' }, h('h4', null, `${t('verifications')} (${list.length})`)),
        h(
          'ul',
          { className: 'pb-list' },
          visible.map((record) =>
            h(
              'li',
              { key: record.id, className: 'pb-row' },
              h(
                'div',
                { className: 'pb-row-head' },
                h('span', { className: `pb-chip ${verdictClass(record.verdict)}` }, t(verdictKey(record.verdict))),
                h('span', { className: 'pb-row-time' }, fmtTime(record.at)),
              ),
              record.evidence?.length
                ? h('p', { className: 'pb-row-note' }, `${t('evidence')}: ${record.evidence.join('; ')}`)
                : null,
              record.outstandingIssues?.length
                ? h('p', { className: 'pb-row-note' }, `${t('outstanding')}: ${record.outstandingIssues.join('; ')}`)
                : null,
              record.deliverables?.length
                ? h(
                    'p',
                    { className: 'pb-row-note' },
                    `${t('deliverables')}: ${record.deliverables.map((item) => `${item.path} (${item.role})`).join('; ')}`,
                  )
                : null,
            ),
          ),
        ),
      )
    }

    /* ---------------------------------------------------------------- */
    /* Space card                                                        */
    /* ---------------------------------------------------------------- */

    function SpaceCard({ t, space, open, onToggle }) {
      const brief = space.brief ?? {}
      const tasks = Array.isArray(space.tasks) ? space.tasks : []
      const verifications = Array.isArray(space.verifications) ? space.verifications : []
      const done = tasks.filter((task) => task.status === 'completed' || task.status === 'closed_verified').length
      const running = tasks.filter((task) => task.status === 'running').length
      const isActive = space.status === 'active'

      return h(
        'article',
        { className: 'pb-card pb-space' },
        h(
          'button',
          {
            type: 'button',
            className: 'pb-space-head',
            onClick: onToggle,
            'aria-expanded': open,
          },
          h(
            'div',
            { className: 'pb-space-main' },
            h(
              'div',
              { className: 'pb-space-title' },
              h('h3', { className: 'pb-space-name' }, space.name),
              h('span', { className: `pb-chip ${isActive ? 'is-active' : 'is-idle'}` }, t(isActive ? 'active' : 'archived')),
              h('span', { className: 'pb-rev' }, `${t('revision')} ${space.revision ?? 0}`),
            ),
            h('p', { className: 'pb-progress' }, brief.progress || t('none')),
          ),
          h(
            'div',
            { className: 'pb-space-side' },
            h('span', null, `${t('tasks')} ${done}/${tasks.length}`),
            running ? h('span', null, `· ${running} ${t('statusRunning')}`) : null,
            h('span', { className: 'pb-caret' }, open ? '▾' : '▸'),
          ),
        ),
        open
          ? h(
              'div',
              { className: 'pb-space-body' },
              h(
                'div',
                { className: 'pb-meta-grid' },
                h(
                  'div',
                  null,
                  h('span', { className: 'pb-meta-label' }, t('goal')),
                  h('p', null, space.goal || t('none')),
                ),
                space.projects?.length
                  ? h(
                      'div',
                      null,
                      h('span', { className: 'pb-meta-label' }, t('projects')),
                      h('p', null, space.projects.join(' · ')),
                    )
                  : null,
              ),
              h(
                'div',
                { className: 'pb-sections' },
                h(
                  'div',
                  { className: 'pb-section pb-span-2' },
                  h('h4', null, t('progress')),
                  h('p', null, brief.progress || t('none')),
                ),
                bulletSection(t, t('suggestions'), brief.suggestions),
                bulletSection(t, t('conventions'), brief.conventions),
                bulletSection(t, t('briefDecisions'), brief.decisions),
                bulletSection(t, t('nextSteps'), brief.nextSteps),
                h(LogSection, { t, log: brief.log }),
                h(QuestionSection, { t, questions: brief.openQuestions }),
              ),
              h(TaskList, { t, tasks }),
              h(VerificationList, { t, records: verifications }),
            )
          : null,
      )
    }

    /* ---------------------------------------------------------------- */
    /* Ledger + empty state                                              */
    /* ---------------------------------------------------------------- */

    function Ledger({ t, entries, showClosed, onToggleClosed }) {
      const list = Array.isArray(entries) ? entries : []
      const active = list.filter((entry) => entry.status === 'active')
      const visible = (showClosed ? list : active).slice(0, 60)
      return h(
        'section',
        { className: 'pb-ledger' },
        h(
          'div',
          { className: 'pb-section-head' },
          h('h2', { className: 'pb-h2' }, t('ledger')),
          h('span', { className: 'pb-count' }, String(active.length)),
          h('span', { className: 'pb-spacer' }),
          list.length > active.length
            ? h(
                'button',
                { type: 'button', className: 'pb-btn pb-btn-small', onClick: onToggleClosed },
                showClosed ? t('hideClosed') : t('showClosed'),
              )
            : null,
        ),
        visible.length
          ? h(
              'ul',
              { className: 'pb-list' },
              visible.map((entry) =>
                h(
                  'li',
                  { key: entry.id, className: 'pb-row' },
                  h(
                    'div',
                    { className: 'pb-row-head' },
                    h('span', { className: `pb-chip ${kindClass(entry.kind)}` }, t(kindKey(entry.kind))),
                    h('span', { className: 'pb-row-title' }, entry.text),
                    entry.askedCount !== undefined
                      ? h('span', { className: 'pb-row-time' }, `${t('asked')} ${entry.askedCount}`)
                      : h('span', { className: 'pb-row-time' }, fmtTime(entry.updatedAt)),
                  ),
                  entry.replaces ? h('p', { className: 'pb-row-note' }, `${t('replaces')}: ${entry.replaces}`) : null,
                  entry.scope ? h('p', { className: 'pb-row-note' }, `${t('scope')}: ${entry.scope}`) : null,
                  entry.expiresAt ? h('p', { className: 'pb-row-note' }, `${t('expires')}: ${entry.expiresAt}`) : null,
                  entry.note ? h('p', { className: 'pb-row-note' }, entry.note) : null,
                  entry.closeReason
                    ? h('p', { className: 'pb-row-note' }, `${t('closeReason')}: ${entry.closeReason}`)
                    : null,
                ),
              ),
            )
          : h('p', { className: 'pb-muted' }, t('noLedger')),
      )
    }

    function Empty({ t }) {
      return h(
        'div',
        { className: 'pb-empty' },
        h('div', { className: 'pb-empty-icon' }, h(BotIcon, { size: 44, active: true })),
        h('h2', null, t('emptyTitle')),
        h('p', null, t('emptyHint')),
        h('ol', null, h('li', null, t('step1')), h('li', null, t('step2')), h('li', null, t('step3'))),
      )
    }

    /* ---------------------------------------------------------------- */
    /* Super Agent inventory                                             */
    /* ---------------------------------------------------------------- */

    const selectAll = (state) => state
    const noopSelectorHook = () => null

    function buildInventory(workspaceSnapshot, sessionState, statusMap) {
      const workspaces = Array.isArray(workspaceSnapshot?.items) ? workspaceSnapshot.items : []
      const summaries = sessionState?.byId ?? {}
      const ids = Array.isArray(sessionState?.ids) ? sessionState.ids : []
      const statuses = statusMap instanceof Map ? statusMap : new Map()
      const projections = sessionState?.projectionsBySession ?? {}
      const archived = new Set(workspaceSnapshot?.archivedSessionIds ?? [])
      const pinned = new Set(workspaceSnapshot?.pinnedSessionIds ?? [])
      const workspaceOf = new Map()
      for (const workspace of workspaces) {
        for (const sessionId of workspace.sessionIds ?? []) workspaceOf.set(sessionId, workspace)
      }
      const sessions = []
      for (const id of ids) {
        const summary = summaries[id]
        if (!summary) continue
        if (summary.origin === 'subagent') continue
        if (summary.blank) continue
        if (archived.has(id)) continue
        const status = statuses.get(id)
        const agentPreset =
          summary.projectionValues?.agentPreset ?? projections[id]?.values?.agentPreset
        sessions.push({
          ...summary,
          status,
          agentPreset,
          workspace: workspaceOf.get(id) ?? null,
          pinned: pinned.has(id),
        })
      }
      sessions.sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0))
      const groups = workspaces.map((workspace) => ({
        workspace,
        sessions: sessions.filter((session) => session.workspace?.workspaceId === workspace.workspaceId),
      }))
      const groupedIds = new Set(groups.flatMap((group) => group.sessions.map((session) => session.id)))
      const ungrouped = sessions.filter((session) => !groupedIds.has(session.id))
      const personal = sessions.filter((session) => session.agentPreset === 'personal-bot')
      const runningCount = (workspaceId) =>
        groups
          .find((group) => group.workspace.workspaceId === workspaceId)
          ?.sessions.filter((session) => session.status?.running ?? session.running).length ?? 0
      return {
        available: workspaces.length > 0 || sessions.length > 0,
        workspaces,
        groups,
        ungrouped,
        sessions,
        personal,
        runningCount,
      }
    }

    function useInventory(props) {
      const useWorkspaces = typeof props.useWorkspaces === 'function' ? props.useWorkspaces : noopSelectorHook
      const useSessions = typeof props.useSessions === 'function' ? props.useSessions : noopSelectorHook
      const useSessionStatus =
        typeof props.useSessionStatus === 'function' ? props.useSessionStatus : noopSelectorHook
      const workspaces = useWorkspaces(selectAll)
      const sessions = useSessions(selectAll)
      const statuses = useSessionStatus(selectAll)
      return React.useMemo(
        () => buildInventory(workspaces, sessions, statuses),
        [workspaces, sessions, statuses],
      )
    }

    function SessionRow({ t, session, onOpen }) {
      const running = session.status?.running ?? session.running
      const waiting = Boolean(session.status?.pendingInteraction)
      const dotClass = waiting ? 'is-waiting' : running ? 'is-running' : ''
      const label = waiting ? t('waiting') : running ? t('running') : t('idle')
      return h(
        'button',
        {
          type: 'button',
          className: 'pb-session-row',
          onClick: () => {
            if (typeof onOpen === 'function') onOpen(session.id)
          },
          title: [session.title || session.displayTitle || t('noSessionTitle'), session.cwd]
            .filter(Boolean)
            .join(' · '),
        },
        h('span', { className: `pb-dot ${dotClass}`.trim() }),
        h('span', { className: 'pb-session-title' }, session.title || session.displayTitle || t('noSessionTitle')),
        session.pinned ? h('span', { className: 'pb-chip' }, t('pinned')) : null,
        session.agentPreset ? h('span', { className: 'pb-chip' }, session.agentPreset) : null,
        session.workspace?.title ? h('span', { className: 'pb-session-meta' }, session.workspace.title) : null,
        h('span', { className: 'pb-session-meta' }, fmtTime(session.updatedAt)),
        h(
          'span',
          { className: `pb-chip ${waiting ? 'is-warn' : running ? 'is-active' : 'is-idle'}` },
          label,
        ),
      )
    }

    function CommandBox({ t, workspaces, command, setCommand, target, setTarget, onSubmit }) {
      const submit = () => {
        if (command.trim()) onSubmit()
      }
      return h(
        'section',
        { className: 'pb-card pb-command' },
        h(
          'div',
          { className: 'pb-command-head' },
          h('h2', null, t('commandTitle')),
          h('span', { className: 'pb-muted' }, t('superAgent')),
        ),
        h('textarea', {
          className: 'pb-textarea',
          rows: 3,
          value: command,
          placeholder: t('commandPlaceholder'),
          onChange: (event) => setCommand(event.target.value),
          onKeyDown: (event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              submit()
            }
          },
        }),
        h(
          'div',
          { className: 'pb-command-row' },
          h(
            'div',
            { className: 'pb-command-left' },
            h('span', { className: 'pb-muted' }, t('workspace')),
            h(
              'select',
              {
                className: 'pb-select',
                value: target,
                onChange: (event) => setTarget(event.target.value),
              },
              h('option', { value: '' }, t('workspaceAuto')),
              workspaces.map((workspace) =>
                h(
                  'option',
                  { key: workspace.workspaceId, value: workspace.workspaceId },
                  workspace.title,
                ),
              ),
            ),
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'pb-btn is-primary',
              disabled: !command.trim(),
              onClick: submit,
            },
            t('send'),
          ),
        ),
        h('p', { className: 'pb-hint' }, t('commandHint')),
      )
    }

    function SuperChats({ t, sessions, onOpen, onStart }) {
      return h(
        'section',
        { className: 'pb-card pb-super-chats' },
        h(
          'div',
          { className: 'pb-block-head' },
          h('h2', { className: 'pb-h2' }, t('recentChats')),
          h('span', { className: 'pb-count' }, String(sessions.length)),
          h('span', { className: 'pb-spacer' }),
          h('button', { type: 'button', className: 'pb-btn pb-btn-small is-primary', onClick: onStart }, t('startChat')),
        ),
        sessions.length
          ? h(
              'div',
              { className: 'pb-chat-list' },
              sessions.slice(0, 3).map((session) =>
                h(
                  'div',
                  { key: session.id, className: 'pb-chat-row' },
                  h(
                    'div',
                    { className: 'pb-chat-main' },
                    h('div', { className: 'pb-chat-title' }, session.title || session.displayTitle || t('noSessionTitle')),
                    h(
                      'div',
                      { className: 'pb-muted' },
                      `${session.workspace?.title ?? ''}${session.workspace?.title ? ' · ' : ''}${fmtTime(session.updatedAt)}`,
                    ),
                  ),
                  h(
                    'button',
                    { type: 'button', className: 'pb-btn pb-btn-small', onClick: () => {
                        if (typeof onOpen === 'function') onOpen(session.id)
                      } },
                    t('continueChat'),
                  ),
                ),
              ),
            )
          : h('p', { className: 'pb-muted' }, t('noPersonalChats')),
      )
    }

    function WorkspaceGrid({ t, inventory, onOpenWorkspace, onNewChat }) {
      if (!inventory.workspaces.length) return h('p', { className: 'pb-muted' }, t('noWorkspaces'))
      return h(
        'div',
        { className: 'pb-ws-grid' },
        inventory.workspaces.map((workspace) =>
          h(
            'article',
            { key: workspace.workspaceId, className: 'pb-card pb-ws' },
            h(
              'div',
              { className: 'pb-ws-head' },
              h('h3', { className: 'pb-ws-title', title: workspace.title }, workspace.title),
            ),
            h('div', { className: 'pb-ws-path', title: workspace.path }, workspace.path),
            h(
              'div',
              { className: 'pb-ws-meta' },
              h('span', null, `${workspace.sessionIds?.length ?? 0} ${t('sessions')}`),
              h('span', null, `${t('running')} ${inventory.runningCount(workspace.workspaceId)}`),
            ),
            typeof onOpenWorkspace === 'function' || typeof onNewChat === 'function'
              ? h(
                  'div',
                  { className: 'pb-ws-actions' },
                  typeof onOpenWorkspace === 'function'
                    ? h(
                        'button',
                        { type: 'button', className: 'pb-btn pb-btn-small', onClick: () => onOpenWorkspace(workspace.workspaceId) },
                        t('open'),
                      )
                    : null,
                  typeof onNewChat === 'function'
                    ? h(
                        'button',
                        { type: 'button', className: 'pb-btn pb-btn-small is-primary', onClick: () => onNewChat(workspace.workspaceId) },
                        t('newChat'),
                      )
                    : null,
                )
              : null,
          ),
        ),
      )
    }

    function SessionGroups({ t, inventory, onOpen }) {
      const blocks = inventory.groups.filter((group) => group.sessions.length > 0)
      if (!blocks.length && !inventory.ungrouped.length) return h('p', { className: 'pb-muted' }, t('noSessions'))
      return h(
        'div',
        null,
        blocks.map((group) =>
          h(
            'div',
            { key: group.workspace.workspaceId, className: 'pb-session-group' },
            h(
              'div',
              { className: 'pb-session-group-head' },
              h('span', { className: 'pb-session-group-title' }, group.workspace.title),
              h('span', { className: 'pb-session-group-path' }, group.workspace.path),
              h('span', { className: 'pb-count' }, String(group.sessions.length)),
            ),
            h(
              'ul',
              { className: 'pb-session-list' },
              group.sessions.map((session) =>
                h('li', { key: session.id }, h(SessionRow, { t, session, onOpen })),
              ),
            ),
          ),
        ),
        inventory.ungrouped.length
          ? h(
              'div',
              { className: 'pb-session-group' },
              h(
                'div',
                { className: 'pb-session-group-head' },
                h('span', { className: 'pb-session-group-title' }, t('ungrouped')),
                h('span', { className: 'pb-count' }, String(inventory.ungrouped.length)),
              ),
              h(
                'ul',
                { className: 'pb-session-list' },
                inventory.ungrouped.map((session) =>
                  h('li', { key: session.id }, h(SessionRow, { t, session, onOpen })),
                ),
              ),
            )
          : null,
      )
    }

    /* ---------------------------------------------------------------- */
    /* Page                                                              */
    /* ---------------------------------------------------------------- */

    let translate
    let startPersonalChatAction
    let ensurePersonalSessionAction
    let insertDraftAction
    let openSessionAction
    let showLauncherAction
    let openStatusAction

    const SESSION_KEY = 'personal-bot.session'
    const WORKSPACE_MODE_KEY = 'personal-bot.workspace-mode'
    const WORKSPACE_ID_KEY = 'personal-bot.workspace-id'

    function readWorkspaceMode() {
      try {
        return localStorage.getItem(WORKSPACE_MODE_KEY) === 'project' ? 'project' : 'dedicated'
      } catch {
        return 'dedicated'
      }
    }

    function readWorkspaceId() {
      try {
        return localStorage.getItem(WORKSPACE_ID_KEY) || ''
      } catch {
        return ''
      }
    }

    function storeWorkspaceChoice(mode, workspaceId) {
      try {
        localStorage.setItem(WORKSPACE_MODE_KEY, mode === 'project' ? 'project' : 'dedicated')
        if (mode === 'project' && workspaceId) localStorage.setItem(WORKSPACE_ID_KEY, workspaceId)
        else localStorage.removeItem(WORKSPACE_ID_KEY)
      } catch {
        /* storage can be unavailable */
      }
    }

    function storeSession(sessionId) {
      try {
        localStorage.setItem(SESSION_KEY, sessionId)
      } catch {
        /* storage can be unavailable */
      }
    }

    const IGNORED_QUESTIONS_KEY = 'personal-bot.ignored-questions'

    function readIgnoredQuestions() {
      try {
        const parsed = JSON.parse(localStorage.getItem(IGNORED_QUESTIONS_KEY) ?? '[]')
        return new Set(Array.isArray(parsed) ? parsed.map(String) : [])
      } catch {
        return new Set()
      }
    }

    function storeIgnoredQuestions(ignored) {
      try {
        localStorage.setItem(IGNORED_QUESTIONS_KEY, JSON.stringify([...ignored]))
      } catch {
        /* storage can be unavailable */
      }
    }

    function MemoryIcon({ size = 16, active = false }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 36 36',
          'aria-hidden': true,
          style: {
            display: 'block',
            color: active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)',
            flex: '0 0 auto',
          },
        },
        h(
          'g',
          {
            fill: 'none',
            stroke: 'currentColor',
            'stroke-width': 2.2,
            'stroke-linecap': 'round',
            'stroke-linejoin': 'round',
          },
          h('rect', { x: 8, y: 7, width: 20, height: 22, rx: 4 }),
          h('path', { d: 'M13 13h10 M13 18h10 M13 23h6' }),
        ),
      )
    }

    /**
     * The Personal Bot page: a New-Session-like surface. It never creates a
     * session just by being opened; it only opens an existing Personal Bot
     * conversation, or waits for the first message.
     */
    function fmtElapsed(ms) {
      const seconds = Math.max(0, Math.floor(ms / 1000))
      if (seconds < 60) return `${seconds}s`
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return `${minutes}m`
      const hours = Math.floor(minutes / 60)
      return `${hours}h ${minutes % 60}m`
    }
    function StatusDrawerTitle(props = {}) {
      const t = typeof props.t === 'function' ? props.t : (key) => en[key] ?? key
      return h('span', null, t('statusNav'))
    }

    function StatusDrawer(props = {}) {
      const t =
        typeof props.t === 'function'
          ? props.t
          : typeof translate === 'function'
            ? translate
            : (key) => en[key] ?? key
      const inventory = useInventory(props)
      const snap = useSnapshot()
      const data = snap.data
      const dataState = deriveDataState(snap)
      const [settings, setSettings] = React.useState(false)
      const gearRef = React.useRef(null)
      const modalRef = React.useRef(null)
      React.useEffect(() => {
        if (!settings) return undefined
        const modal = modalRef.current
        const focusables = () =>
          modal
            ? Array.from(
                modal.querySelectorAll(
                  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
                ),
              )
            : []
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            setSettings(false)
            requestAnimationFrame(() => gearRef.current?.focus())
            return
          }
          if (event.key !== 'Tab') return
          const items = focusables()
          if (items.length === 0) return
          const index = items.indexOf(document.activeElement)
          if (event.shiftKey && index <= 0) {
            event.preventDefault()
            items[items.length - 1].focus()
          } else if (!event.shiftKey && (index === -1 || index === items.length - 1)) {
            event.preventDefault()
            items[0].focus()
          }
        }
        requestAnimationFrame(() => focusables()[0]?.focus())
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [settings])
      const [receipts, setReceipts] = React.useState(receiptsVisible)
      const [reminder, setReminder] = React.useState(readReminderPreference)
      const [copied, setCopied] = React.useState(false)
      const [copyError, setCopyError] = React.useState(null)
      const [actionError, setActionError] = React.useState(null)
      const [replyKey, setReplyKey] = React.useState(null)
      const [drafts, setDrafts] = React.useState({})
      const [replyBusy, setReplyBusy] = React.useState(false)
      const [replyError, setReplyError] = React.useState(null)
      const [replyNotice, setReplyNotice] = React.useState(null)
      const [workspaceMode, setWorkspaceMode] = React.useState(readWorkspaceMode)
      const [workspaceId, setWorkspaceId] = React.useState(readWorkspaceId)
      const [workspaceError, setWorkspaceError] = React.useState(null)
      const [workspaceNotice, setWorkspaceNotice] = React.useState(null)
      const [workspaceSaving, setWorkspaceSaving] = React.useState(false)
      const [expandedQuestions, setExpandedQuestions] = React.useState(() => new Set())
      const [ignoredQuestions, setIgnoredQuestions] = React.useState(() => readIgnoredQuestions())
      const [acceptOpen, setAcceptOpen] = React.useState(() => new Set())
      const [reworkKey, setReworkKey] = React.useState(null)
      const [acceptBusy, setAcceptBusy] = React.useState(false)
      const [acceptNotice, setAcceptNotice] = React.useState(null)
      const [acceptError, setAcceptError] = React.useState(null)
      const [draftFeedback, setDraftFeedback] = React.useState(null)
      const [hostState, setHostState] = React.useState('checking')
      const [pairsData, setPairsData] = React.useState(null)
      const [contextData, setContextData] = React.useState(null)
      const [refreshingAll, setRefreshingAll] = React.useState(false)
      const [decisionBusy, setDecisionBusy] = React.useState(false)
      const [decisionNotice, setDecisionNotice] = React.useState(null)
      const [decisionError, setDecisionError] = React.useState(null)
      const [supersedeKey, setSupersedeKey] = React.useState(null)
      const [expandedDecision, setExpandedDecision] = React.useState(() => new Set())
      const [confirmAction, setConfirmAction] = React.useState(null)
      const [decisionsExpanded, setDecisionsExpanded] = React.useState(false)
      const [pendingExpanded, setPendingExpanded] = React.useState(false)
      const [todosExpanded, setTodosExpanded] = React.useState(false)
      const currentSessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
      const mountedRef = React.useRef(true)
      const sessionEpochRef = React.useRef(0)
      const pairsSeqRef = React.useRef(0)
      const contextSeqRef = React.useRef(0)
      const refreshingRef = React.useRef(false)
      const hostControlRef = React.useRef({ retry: () => {} })
      const lastSavedWorkspaceRef = React.useRef({
        mode: readWorkspaceMode(),
        id: readWorkspaceId(),
      })

      const draftKeyFor = (kind, key) => (key ? `${kind}:${key}` : '')
      const draftValue = (key) => (key ? drafts[key] ?? '' : '')
      const setDraftValue = (key, value) => {
        if (!key) return
        setDrafts((current) => ({ ...current, [key]: value }))
      }
      const clearDraft = (key) => {
        if (!key) return
        setDrafts((current) => {
          if (!(key in current)) return current
          const next = { ...current }
          delete next[key]
          return next
        })
      }
      const replyDraftKey = draftKeyFor('reply', replyKey)
      const replyText = draftValue(replyDraftKey)
      const reworkDraftKey = draftKeyFor('rework', reworkKey)
      const reworkText = draftValue(reworkDraftKey)
      const supersedeDraftKey = draftKeyFor('supersede', supersedeKey)
      const supersedeText = draftValue(supersedeDraftKey)
      const askConfirm = (kind, key) => setConfirmAction({ kind, key })
      const isConfirming = (kind, key) => confirmAction?.kind === kind && confirmAction?.key === key
      const clearConfirm = () => setConfirmAction(null)

      React.useEffect(
        () => () => {
          mountedRef.current = false
          sessionEpochRef.current += 1
        },
        [],
      )

      // A session switch or drawer close must not leave a stale write marked busy.
      React.useEffect(() => {
        sessionEpochRef.current += 1
        refreshingRef.current = false
        setRefreshingAll(false)
        setReplyBusy(false)
        setAcceptBusy(false)
        setDecisionBusy(false)
        setWorkspaceSaving(false)
        setReplyKey(null)
        setDrafts({})
        setReplyError(null)
        setReplyNotice(null)
        setAcceptError(null)
        setAcceptNotice(null)
        setDecisionError(null)
        setDecisionNotice(null)
        setDraftFeedback(null)
        setReworkKey(null)
        setSupersedeKey(null)
        setConfirmAction(null)
        setActionError(null)
      }, [currentSessionId])

      const loadContext = React.useCallback(async () => {
        const seq = ++contextSeqRef.current
        try {
          const response = await fetchWithTimeout('/plugins/dsh-personal-bot/context', {
            cache: 'no-store',
            headers: { accept: 'application/json' },
          })
          const value = await response.json().catch(() => null)
          if (!mountedRef.current || seq !== contextSeqRef.current) return false
          if (value) setContextData(value)
          return Boolean(value)
        } catch {
          if (mountedRef.current && seq === contextSeqRef.current) {
            setContextData({ ok: false, enabled: false, code: 'CONTEXT_UNAVAILABLE' })
          }
          return false
        }
      }, [])

      const loadPairs = React.useCallback(async () => {
        const seq = ++pairsSeqRef.current
        if (!currentSessionId) {
          if (mountedRef.current) setPairsData(null)
          return false
        }
        try {
          const response = await fetchWithTimeout(
            `/plugins/dsh-personal-bot/pairs?sessionId=${encodeURIComponent(currentSessionId)}`,
            { cache: 'no-store', headers: { accept: 'application/json' } },
          )
          const value = response.ok ? await response.json().catch(() => null) : null
          if (!mountedRef.current || seq !== pairsSeqRef.current) return false
          if (value?.ok === true) {
            setPairsData(value)
            return true
          }
          return false
        } catch {
          return false
        }
      }, [currentSessionId])

      React.useEffect(() => {
        void loadContext()
        const timer = setInterval(() => {
          void loadContext()
        }, 5000)
        return () => clearInterval(timer)
      }, [loadContext])

      React.useEffect(() => {
        pairsSeqRef.current += 1
        setPairsData(null)
        if (!currentSessionId) return undefined
        void loadPairs()
        const timer = setInterval(() => {
          void loadPairs()
        }, 5000)
        return () => clearInterval(timer)
      }, [currentSessionId, loadPairs])

      React.useEffect(() => {
        let cancelled = false
        let timer = null
        let attempt = 0
        let inFlight = false
        const schedule = () => {
          if (cancelled) return
          const delay = nextHostRetryDelay(attempt)
          attempt += 1
          timer = setTimeout(() => {
            timer = null
            void check()
          }, delay)
        }
        const check = async () => {
          if (cancelled || inFlight) return
          inFlight = true
          if (timer !== null) {
            clearTimeout(timer)
            timer = null
          }
          try {
            const response = await fetchWithTimeout(
              HOST_INFO_ROUTE,
              { cache: 'no-store', headers: { accept: 'application/json' } },
              HOST_TIMEOUT_MS,
            )
            if (cancelled) return
            if (!response.ok) {
              setHostState(classifyHostFailure(response.status))
              schedule()
              return
            }
            const info = await response.json().catch(() => null)
            if (cancelled) return
            const status = resolveHostStatus(info)
            setHostState(status)
            if (status === 'ready') attempt = 0
            else schedule()
          } catch {
            if (cancelled) return
            setHostState('unreachable')
            schedule()
          } finally {
            inFlight = false
          }
        }
        hostControlRef.current = {
          retry: () => {
            attempt = 0
            if (timer !== null) {
              clearTimeout(timer)
              timer = null
            }
            void check()
          },
        }
        void check()
        return () => {
          cancelled = true
          if (timer !== null) clearTimeout(timer)
          hostControlRef.current = { retry: () => {} }
        }
      }, [])

      const refreshAll = async () => {
        if (refreshingRef.current) return
        refreshingRef.current = true
        setRefreshingAll(true)
        try {
          await Promise.allSettled([snap.reload(), loadPairs(), loadContext()])
        } finally {
          refreshingRef.current = false
          if (mountedRef.current) setRefreshingAll(false)
        }
      }

      const hostReady = hostState === 'ready'
      const hostBlockMessage =
        hostState === 'unreachable'
          ? t('hostUnreachable')
          : hostState === 'checking'
            ? t('hostChecking')
            : t('hostOutdated')
      const writesAllowed = hostReady && data?.migrationRequired !== true
      const writeBlockedMessage = data?.migrationRequired
        ? t('migrationRequired')
        : hostBlockMessage
      const refreshing = refreshingAll || Boolean(snap.loading)
      const spaces = (data?.spaces ?? []).filter((space) => space.status === 'active')
      const running = inventory.sessions.filter(
        (session) => session.status?.running ?? session.running,
      )
      const waitingSessions = inventory.sessions.filter((session) =>
        Boolean(session.status?.pendingInteraction),
      )
      const questions = []
      for (const space of spaces) {
        if ((space.status ?? 'active') !== 'active') continue
        const linked = Array.isArray(space.tasks)
          ? space.tasks.find((task) => task && task.sessionId)
          : undefined
        for (const question of space.brief?.openQuestions ?? []) {
          if (question.status !== 'open') continue
          questions.push({
            key: `${space.id}:${question.question}`,
            kind: 'question',
            spaceId: space.id,
            questionId: question.id,
            question: question.question,
            text: question.question,
            at: question.lastAskedAt ?? null,
            space: space.name,
            sessionId: linked?.sessionId,
          })
        }
      }
      const waiting = [
        ...waitingSessions.map((session) => ({
          key: `session:${session.id}`,
          kind: 'session',
          text: session.title || session.displayTitle || t('noSessionTitle'),
          space: session.workspace?.title || t('ungrouped'),
          sessionId: session.id,
        })),
        ...questions,
      ]
      const runningTasks = []
      const todos = []
      for (const space of spaces) {
        for (const task of Array.isArray(space.tasks) ? space.tasks : []) {
          if (!task || typeof task !== 'object') continue
          if (task.status === 'running') {
            runningTasks.push({
              key: `task:${task.id ?? task.title}`,
              title: task.title || t('noSessionTitle'),
              space: space.name,
              sessionId: task.sessionId,
              startedAt: Date.parse(task.updatedAt ?? task.createdAt ?? '') || null,
            })
          } else if (task.status === 'queued') {
            todos.push({
              key: `task:${task.id ?? task.title}`,
              title: task.title || t('noSessionTitle'),
              space: space.name,
            })
          }
        }
        for (const step of space.brief?.nextSteps ?? []) {
          const text = typeof step === 'string' ? step : step?.text
          if (!text) continue
          todos.push({ key: `todo:${space.id}:${text}`, title: text, space: space.name })
        }
      }
      const taskSessionIds = new Set(runningTasks.map((task) => task.sessionId).filter(Boolean))
      const runningSessions = running.filter((session) => !taskSessionIds.has(session.id))
      const toggleSet = (setter, key) => {
        setter((current) => {
          const next = new Set(current)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          return next
        })
      }
      /** Waiting duration for a question; questions older than five minutes flag as overdue. */
      const waitOf = (at) => {
        if (!at) return null
        const ms = Date.now() - new Date(at).getTime()
        if (!Number.isFinite(ms) || ms < 0) return null
        return { ms, label: `${t('waitingFor')} ${fmtElapsed(ms)}`, overdue: ms > 5 * 60 * 1000 }
      }
      const sectionHead = (title, count, badge) =>
        h(
          'h3',
          null,
          title,
          h('span', { className: 'pb-wb-count' }, String(Number.isFinite(count) ? count : badge ?? '')),
        )
      const emptyBlock = (text) => [
        h('p', { className: 'pb-drawer-empty' }, text),
        h('p', { className: 'pb-drawer-hint' }, t('emptyNextHint')),
      ]
      const openSession = (sessionId) => {
        setActionError(null)
        if (!sessionId || typeof props.openSession !== 'function') {
          setActionError(t('openSessionFailed'))
          return
        }
        try {
          if (props.openSession(sessionId) === false) setActionError(t('openSessionFailed'))
        } catch {
          setActionError(t('openSessionFailed'))
        }
      }
      const close = () => {
        setActionError(null)
        try {
          if (typeof props.closeDrawer !== 'function' || props.closeDrawer() === false) {
            setActionError(t('closeDrawerFailed'))
          }
        } catch {
          setActionError(t('closeDrawerFailed'))
        }
      }
      const submitAnswer = async (item) => {
        const answer = replyText.trim()
        if (!answer || replyBusy) return
        if (!writesAllowed) {
          setReplyError(writeBlockedMessage)
          return
        }
        setReplyError(null)
        const fallbackSessionId = currentSessionId || undefined
        const epoch = sessionEpochRef.current
        const isCurrent = () => sessionEpochRef.current === epoch
        await runWithBusy(
          setReplyBusy,
          async () => {
            try {
              const response = await fetchWithTimeout('/plugins/dsh-personal-bot/answer', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  spaceId: item.spaceId,
                  questionId: item.questionId,
                  question: item.question,
                  fallbackSessionId,
                  answer,
                }),
              })
              let result = {}
              try {
                result = await response.json()
              } catch {
                result = {}
              }
              if (!response.ok || result.ok !== true) {
                if (isWriteRouteMissing(response, result)) {
                  setHostState('outdated')
                  hostControlRef.current.retry()
                  const outdated = new Error(t('hostOutdated'))
                  outdated.code = 'HOST_OUTDATED'
                  throw outdated
                }
                throw responseError(response, result, `HTTP ${response.status}`)
              }
              if (!isCurrent()) return
              setReplyKey(null)
              clearDraft(replyDraftKey)
              await snap.reload()
              if (!isCurrent()) return
              if (result.delivered === false) {
                setReplyNotice(null)
                setReplyError(t('replySavedOnly'))
              } else {
                setReplyError(null)
                setReplyNotice(t('answerSaved'))
              }
            } catch (error) {
              if (isCurrent()) {
                setReplyError(`${t('answerError')}${humanizeError(error, t)}`)
              }
            }
          },
          isCurrent,
        )
      }
      const copyPath = () => {
        setCopyError(null)
        if (!data?.dataDir) {
          setCopyError(t('copyFailed'))
          return
        }
        if (!navigator.clipboard?.writeText) {
          setCopyError(t('copyFailed'))
          return
        }
        navigator.clipboard
          .writeText(data.dataDir)
          .then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1200)
          })
          .catch(() => setCopyError(t('copyFailed')))
      }
      const toggleReceipts = (event) => {
        const checked = event.target.checked
        setReceipts(checked)
        setReceiptsVisible(checked)
      }
      const changeReminder = (event) => {
        setReminder(event.target.value)
        setReminderPreference(event.target.value)
      }
      const saveWorkspaceMode = async (mode, id) => {
        if (workspaceSaving) return
        const previous = lastSavedWorkspaceRef.current
        if (!writesAllowed) {
          setWorkspaceError(writeBlockedMessage)
          setWorkspaceMode(previous.mode)
          setWorkspaceId(previous.id)
          return
        }
        if (mode === 'project' && !id) {
          setWorkspaceError(t('workspaceNoProject'))
          return
        }
        setWorkspaceError(null)
        setWorkspaceNotice(null)
        const epoch = sessionEpochRef.current
        const isCurrent = () => sessionEpochRef.current === epoch
        await runWithBusy(
          setWorkspaceSaving,
          async () => {
            try {
              if (mode === 'project') {
                const picked = inventory.workspaces.find((workspace) => workspace.workspaceId === id)
                if (!picked) throw new Error(t('workspaceNoProject'))
                const checked = await fetchWithTimeout('/plugins/dsh-personal-bot/workspace-check', {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ path: picked.path }),
                })
                let result = {}
                try {
                  result = await checked.json()
                } catch {
                  result = {}
                }
                if (!checked.ok || result.ok !== true) {
                  if (isWriteRouteMissing(checked, result)) {
                    setHostState('outdated')
                    hostControlRef.current.retry()
                    const outdated = new Error(t('hostOutdated'))
                    outdated.code = 'HOST_OUTDATED'
                    throw outdated
                  }
                  throw responseError(checked, result, t('errorWorkspace'))
                }
              } else {
                const created = await fetchWithTimeout('/plugins/dsh-personal-bot/assistant-workspace', {
                  method: 'POST',
                })
                let result = {}
                try {
                  result = await created.json()
                } catch {
                  result = {}
                }
                if (!created.ok || result.ok !== true) {
                  if (isWriteRouteMissing(created, result)) {
                    setHostState('outdated')
                    hostControlRef.current.retry()
                    const outdated = new Error(t('hostOutdated'))
                    outdated.code = 'HOST_OUTDATED'
                    throw outdated
                  }
                  throw responseError(created, result, t('errorWorkspace'))
                }
              }
              if (!isCurrent()) return
              setWorkspaceMode(mode)
              setWorkspaceId(id || '')
              storeWorkspaceChoice(mode, id)
              lastSavedWorkspaceRef.current = { mode, id: id || '' }
              setWorkspaceNotice(t('workspaceSaved'))
              if (typeof snap.reload === 'function') await snap.reload()
            } catch (error) {
              if (!isCurrent()) return
              setWorkspaceError(humanizeError(error, t))
              setWorkspaceMode(previous.mode)
              setWorkspaceId(previous.id)
            }
          },
          isCurrent,
        )
      }

      const changeWorkspaceMode = (mode) => {
        setWorkspaceError(null)
        setWorkspaceNotice(null)
        if (mode === 'dedicated') {
          setWorkspaceMode('dedicated')
          setWorkspaceId('')
          void saveWorkspaceMode('dedicated', '')
          return
        }
        // Do not bind the first project just because the radio was clicked.
        setWorkspaceMode('project')
        setWorkspaceId('')
      }
      const onWorkspaceSelect = (event) => {
        const id = event.target.value
        setWorkspaceId(id)
        setWorkspaceNotice(null)
        if (!id) {
          setWorkspaceError(t('workspaceNoProject'))
          return
        }
        void saveWorkspaceMode('project', id)
      }

      const header = h(
        'header',
        { className: 'pb-drawer-head' },
        h('h2', null, settings ? t('settings') : t('statusNav')),
        h(
          'div',
          { className: 'pb-drawer-actions' },
          h(
            'button',
            {
              type: 'button',
              className: 'pb-drawer-action',
              title: refreshing ? t('refreshing') : t('refresh'),
              'aria-label': refreshing ? t('refreshing') : t('refresh'),
              disabled: refreshing,
              onClick: refreshAll,
            },
            '↻',
          ),
          h(
            'button',
            {
              ref: gearRef,
              type: 'button',
              className: `pb-drawer-action${settings ? ' is-active' : ''}`,
              title: t('settings'),
              'aria-label': t('settings'),
              onClick: () => setSettings((value) => !value),
            },
            '⚙',
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'pb-drawer-action',
              title: t('close'),
              'aria-label': t('close'),
              onClick: close,
            },
            '×',
          ),
        ),
      )

      const closeSettings = () => {
        setSettings(false)
        requestAnimationFrame(() => gearRef.current?.focus())
      }
      const settingsModal = settings
        ? h(
            'div',
            {
              className: 'pb-modal-backdrop',
              onClick: (event) => {
                if (event.target === event.currentTarget) closeSettings()
              },
            },
            h(
              'div',
              {
                ref: modalRef,
                className: 'pb-modal',
                role: 'dialog',
                'aria-modal': 'true',
                'aria-labelledby': 'pb-settings-title',
                onClick: (event) => event.stopPropagation(),
              },
              h(
                'header',
                { className: 'pb-modal-head' },
                h('h2', { id: 'pb-settings-title' }, t('settings')),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'pb-drawer-action',
                    title: t('close'),
                    'aria-label': t('close'),
                    onClick: closeSettings,
                  },
                  '×',
                ),
              ),
              h(
                'div',
                { className: 'pb-modal-body' },
                h(
            'section',
            { className: 'pb-drawer-section' },
            h('h3', null, t('settingsAssistant')),
            h(
              'label',
              { className: 'pb-drawer-setting' },
              h('span', null, t('showReceipts')),
              h('input', { type: 'checkbox', checked: receipts, onChange: toggleReceipts }),
            ),
            h(
              'label',
              { className: 'pb-drawer-setting' },
              h('span', null, t('reminderPref')),
              h(
                'select',
                { value: reminder, onChange: changeReminder },
                h('option', { value: 'off' }, t('reminderOff')),
                h('option', { value: 'morning' }, t('reminderMorning')),
                h('option', { value: 'evening' }, t('reminderEvening')),
              ),
            ),
            h('p', { className: 'pb-drawer-hint' }, t('reminderNotImplemented')),
          ),
          h(
            'section',
            { className: 'pb-drawer-section' },
            h('h3', null, t('settingsChannels')),
            ['wechat', 'email', 'otherIm'].map((key) =>
              h(
                'div',
                { key, className: 'pb-drawer-setting is-disabled' },
                h('span', null, t(key)),
                h('span', { className: 'pb-drawer-muted' }, t('notConnected')),
              ),
            ),
            h('p', { className: 'pb-drawer-hint' }, t('channelsNotImplemented')),
          ),
          h(
            'section',
            { className: 'pb-drawer-section' },
            h('h3', null, t('settingsWorkspace')),
            h(
              'label',
              { className: 'pb-drawer-setting' },
              h('span', null, t('workspaceDedicated')),
              h('input', {
                type: 'radio',
                name: 'pb-workspace-mode',
                checked: workspaceMode === 'dedicated',
                disabled: workspaceSaving || !writesAllowed,
                onChange: () => changeWorkspaceMode('dedicated'),
              }),
            ),
            h(
              'label',
              { className: 'pb-drawer-setting' },
              h('span', null, t('workspaceProject')),
              h('input', {
                type: 'radio',
                name: 'pb-workspace-mode',
                checked: workspaceMode === 'project',
                disabled: workspaceSaving || !writesAllowed,
                onChange: () => changeWorkspaceMode('project'),
              }),
            ),
            h(
              'select',
              {
                value: workspaceId,
                disabled: workspaceSaving || !writesAllowed || workspaceMode !== 'project',
                onChange: onWorkspaceSelect,
              },
              h(
                'option',
                { value: '' },
                workspaceMode === 'project' ? t('workspacePickProject') : t('workspaceProject'),
              ),
              inventory.workspaces.map((workspace) =>
                h(
                  'option',
                  { key: workspace.workspaceId, value: workspace.workspaceId },
                  workspace.title === t('assistantWorkspaceName')
                    ? `${workspace.title} · ${t('workspaceDedicated')}`
                    : workspace.title,
                ),
              ),
            ),
            h('p', { className: 'pb-drawer-hint' }, t('workspaceOnlyNew')),
            workspaceMode === 'project' && !workspaceId
              ? h('p', { className: 'pb-drawer-hint' }, t('workspacePickHint'))
              : null,
            !writesAllowed
              ? h(
                  'p',
                  { className: 'pb-drawer-hint' },
                  data?.migrationRequired ? t('migrationRequired') : t('hostWriteBlocked'),
                )
              : null,
            workspaceNotice
              ? h('p', { className: 'pb-drawer-success', role: 'status', 'aria-live': 'polite' }, workspaceNotice)
              : null,
            data?.assistantWorkspace?.path
              ? h('code', { className: 'pb-drawer-path' }, data.assistantWorkspace.path)
              : null,
            data?.assistantWorkspaceError
              ? h('p', { className: 'pb-drawer-error', role: 'alert' }, t('errorWorkspace'))
              : null,
            workspaceError
              ? h('p', { className: 'pb-drawer-error', role: 'alert' }, workspaceError)
              : null,
          ),
          h(
            'section',
            { className: 'pb-drawer-section' },
            h('h3', null, t('settingsData')),
            h(
              'div',
              { className: 'pb-drawer-setting' },
              h('span', null, t('dataDir')),
              h(
                'button',
                { type: 'button', className: 'pb-drawer-text-button', onClick: copyPath, disabled: !data?.dataDir },
                copied ? t('copied') : t('copy'),
              ),
            ),
            h('code', { className: 'pb-drawer-path' }, data?.dataDir || '…'),
            copyError ? h('p', { className: 'pb-drawer-error', role: 'alert' }, copyError) : null,
          ),
        ),
      )
    )
      : null

      const sessionPairs =
        pairsData && currentSessionId && pairsData.sessionId === currentSessionId ? pairsData : null
      const briefQuestionTexts = new Set()
      for (const space of spaces) {
        for (const question of space.brief?.openQuestions ?? []) {
          if (question?.question) briefQuestionTexts.add(normalizeQuestionText(question.question))
        }
      }
      const pendingQuestions = (sessionPairs?.pending ?? [])
        .flatMap((pair) => (pair.questions ?? []).map((question) => ({ key: String(question.id), question })))
        .filter((entry) => !ignoredQuestions.has(entry.key))
        .filter((entry) => !briefQuestionTexts.has(normalizeQuestionText(entry.question.text)))
      const reviewTasks = []
      for (const space of spaces) {
        for (const task of Array.isArray(space.tasks) ? space.tasks : []) {
          if (task && task.status === 'review_ready') reviewTasks.push({ key: 'accept:' + task.id, task, space })
        }
      }
      const handlingTotal = waiting.length + pendingQuestions.length + reviewTasks.length
      const visiblePending = pendingExpanded
        ? pendingQuestions
        : pendingQuestions.slice(0, DRAWER_PAGE_SIZE)
      const visibleTodos = todosExpanded ? todos : todos.slice(0, DRAWER_PAGE_SIZE)
      const ignoreQuestion = (question) => {
        setIgnoredQuestions((current) => {
          const next = new Set(current)
          next.add(String(question.id))
          storeIgnoredQuestions(next)
          return next
        })
      }
      const draftFailureMessage = (result) => {
        if (result?.reason === 'no-input') return t('draftNoInput')
        if (result?.reason === 'no-session') return t('openSessionFirst')
        return t('draftFailed')
      }
      /**
       * Insert text into the composer of the current session and report the
       * host's real result. Never claim success when `insertDraft` declined.
       */
      const insertDraftIntoCurrentSession = (text, where = 'handling') => {
        setAcceptNotice(null)
        setAcceptError(null)
        setDraftFeedback(null)
        if (!currentSessionId) {
          setDraftFeedback({ tone: 'error', text: t('openSessionFirst'), where })
          return false
        }
        if (typeof props.insertDraft !== 'function') {
          setDraftFeedback({ tone: 'error', text: t('draftUnavailable'), where })
          return false
        }
        let result
        try {
          result = props.insertDraft(currentSessionId, text)
        } catch {
          setDraftFeedback({ tone: 'error', text: t('draftFailed'), where })
          return false
        }
        if (result === true || result?.ok === true) {
          setDraftFeedback({ tone: 'success', text: t('draftInserted'), where })
          return true
        }
        setDraftFeedback({ tone: 'error', text: draftFailureMessage(result), where })
        return false
      }
      const draftQuestion = (question) => {
        insertDraftIntoCurrentSession(question.text, 'handling')
      }
      const submitAcceptance = async (task, decision) => {
        const reason = decision === 'rework' ? reworkText.trim() : ''
        if (decision === 'rework' && !reason) {
          setAcceptError(t('reworkReasonRequired'))
          return
        }
        if (!writesAllowed) {
          setAcceptError(writeBlockedMessage)
          return
        }
        setAcceptNotice(null)
        setAcceptError(null)
        setDraftFeedback(null)
        const epoch = sessionEpochRef.current
        const isCurrent = () => sessionEpochRef.current === epoch
        await runWithBusy(
          setAcceptBusy,
          async () => {
            try {
              const response = await fetchWithTimeout('/plugins/dsh-personal-bot/accept-task', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ taskId: task.id, decision, reason }),
              })
              const result = await response.json().catch(() => ({}))
              if (!response.ok || result.ok !== true) {
                if (isWriteRouteMissing(response, result)) {
                  setHostState('outdated')
                  hostControlRef.current.retry()
                  const outdated = new Error(t('hostOutdated'))
                  outdated.code = 'HOST_OUTDATED'
                  throw outdated
                }
                throw responseError(response, result, 'HTTP ' + response.status)
              }
              if (!isCurrent()) return
              if (typeof snap.reload === 'function') await snap.reload()
              if (!isCurrent()) return
              setAcceptNotice(decision === 'accept' ? t('acceptedNotice') : t('reworkSentNotice'))
              setReworkKey(null)
              clearDraft(reworkDraftKey)
            } catch (error) {
              if (isCurrent()) setAcceptError(humanizeError(error, t))
            }
          },
          isCurrent,
        )
      }

      const decisionRows = (data?.decisions ?? []).filter(
        (decision) => decision && (decision.status === 'active' || decision.status === 'candidate'),
      )
      const decisionCandidates = decisionRows.filter((decision) => decision.status === 'candidate')
      const orderedDecisions = [...decisionRows].sort(
        (left, right) =>
          Number(left.status !== 'candidate') - Number(right.status !== 'candidate'),
      )
      const visibleDecisions = decisionsExpanded
        ? orderedDecisions
        : orderedDecisions.slice(0, DRAWER_PAGE_SIZE)
      const contextInfo = contextData?.context ?? data?.context ?? null
      const contextAvailable = Boolean(contextData && contextData.ok === true && contextData.enabled !== false)
      const rawPackChars = contextInfo?.packChars
      const packCharCount =
        rawPackChars === null || rawPackChars === undefined || rawPackChars === ''
          ? NaN
          : Number(rawPackChars)
      const packLabel = Number.isFinite(packCharCount)
        ? packCharCount >= 1000
          ? `${(packCharCount / 1000).toFixed(1)}k`
          : String(packCharCount)
        : '—'
      const contextPercentNumber = readContextPercent(contextInfo?.percent)
      const contextPercent = contextPercentLabel(contextInfo?.percent)
      const contextStale = Boolean(contextInfo?.stale)
      const contextPending = Boolean(contextInfo?.pendingInjection)
      const contextDegraded = Boolean(contextInfo?.degraded)
      const contextNotes = [
        contextInfo && contextPercentNumber === null ? t('contextNoSample') : null,
        contextStale ? t('contextStale') : null,
        contextPending ? t('contextPendingInjection') : null,
        contextDegraded ? t('contextDegraded') : null,
      ].filter(Boolean)
      const contextTone = !contextAvailable
        ? ' is-error'
        : contextInfo?.critical || contextInfo?.gate
          ? ' is-error'
          : contextStale || contextDegraded || contextInfo?.warn
            ? ' is-warn'
            : ''
      const contextLabel = contextInfo
        ? `${t('contextLine')
            .replace('{percent}', contextPercent)
            .replace('{pack}', packLabel)
            .replace('{count}', String(contextInfo?.compactionCount ?? 0))}${contextNotes.length ? ` · ${contextNotes.join(' · ')}` : ''}${contextAvailable ? '' : ` · ${t('contextUnavailable')}`}`
        : contextData
          ? t('contextUnavailable')
          : null
      const submitDecision = async (path, body, successKey) => {
        if (decisionBusy) return
        if (!writesAllowed) {
          setDecisionError(writeBlockedMessage)
          return
        }
        setDecisionError(null)
        setDecisionNotice(null)
        const epoch = sessionEpochRef.current
        const isCurrent = () => sessionEpochRef.current === epoch
        await runWithBusy(
          setDecisionBusy,
          async () => {
            try {
              const response = await fetchWithTimeout(`/plugins/dsh-personal-bot${path}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
              })
              const result = await response.json().catch(() => null)
              if (!response.ok || result?.ok !== true) {
                if (isWriteRouteMissing(response, result)) {
                  setHostState('outdated')
                  hostControlRef.current.retry()
                  const outdated = new Error(t('hostOutdated'))
                  outdated.code = 'HOST_OUTDATED'
                  throw outdated
                }
                throw responseError(response, result, `HTTP ${response.status}`)
              }
              if (!isCurrent()) return
              if (typeof snap.reload === 'function') await snap.reload()
              if (!isCurrent()) return
              setDecisionNotice(t(successKey))
              setSupersedeKey(null)
              clearDraft(supersedeDraftKey)
            } catch (error) {
              if (isCurrent()) setDecisionError(humanizeError(error, t))
            }
          },
          isCurrent,
        )
      }

      const rowShell = (key, tag, tagClass, content, actions, extra) =>
        h(
          'div',
          { key, className: 'pb-wb-item pb-wb-row' + (tagClass ? ' ' + tagClass : '') },
          tag ? h('span', { className: 'pb-wb-tag ' + tagClass }, tag) : null,
          h(
            'div',
            { className: 'pb-wb-body' },
            content,
            actions && actions.length ? h('div', { className: 'pb-wb-actions' }, actions) : null,
            extra ? extra : null,
          ),
        )

      const hostBanner =
        hostState !== 'ready'
          ? h(
              'div',
              { className: 'pb-drawer-banner' },
              h(
                'span',
                null,
                hostState === 'checking'
                  ? t('hostChecking')
                  : hostState === 'unreachable'
                    ? t('hostUnreachable')
                    : `${t('hostOutdated')} ${t('hostCapabilities')}`,
              ),
              hostState !== 'checking'
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'pb-drawer-text-button',
                      onClick: () => hostControlRef.current.retry(),
                    },
                    t('retry'),
                  )
                : null,
            )
          : null
      const sessionHint = !currentSessionId
        ? h('p', { className: 'pb-drawer-banner' }, t('openSessionFirstHint'))
        : null
      const stateErrorDetail = snap.errorDetail ?? {}
      const stateErrorCode =
        snap.errorCode === 'STATE_MISSING' || snap.errorCode === 'STATE_CORRUPT'
          ? snap.errorCode
          : null
      const stateBackupPath =
        typeof stateErrorDetail.backup === 'string' ? stateErrorDetail.backup : ''
      const stateCorruptPath =
        typeof stateErrorDetail.corruptCopy === 'string' ? stateErrorDetail.corruptCopy : ''
      const stateLogPath = typeof stateErrorDetail.log === 'string' ? stateErrorDetail.log : ''
      const stateErrorBanner = stateErrorCode
        ? h(
            'p',
            { className: 'pb-drawer-banner is-error', role: 'alert' },
            h(
              'span',
              null,
              stateErrorCode === 'STATE_MISSING' ? t('stateMissing') : t('stateCorrupt'),
              ' ',
              stateBackupPath
                ? t('stateBackup').replace('{path}', stateBackupPath)
                : t('stateNoBackup'),
              stateLogPath ? ` ${t('stateLog').replace('{path}', stateLogPath)}` : '',
              stateErrorCode === 'STATE_CORRUPT' && stateCorruptPath
                ? ` ${t('stateCorruptCopy').replace('{path}', stateCorruptPath)}`
                : '',
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'pb-drawer-text-button',
                onClick: refreshAll,
                disabled: refreshingAll,
              },
              t('retry'),
            ),
          )
        : null
      const refreshingBanner = refreshingAll
        ? h('p', { className: 'pb-drawer-banner' }, t('refreshing'))
        : null
      const actionErrorBanner = actionError
        ? h('p', { className: 'pb-drawer-banner is-error', role: 'alert' }, actionError)
        : null
      const snapErrorText =
        snap.errorCode === 'STATE_MISSING' || snap.errorCode === 'STATE_CORRUPT'
          ? ''
          : snap.error === REQUEST_TIMEOUT_CODE
            ? t('requestTimeout')
            : snap.error
      const dataStateBlock =
        dataState === 'loading'
          ? h('div', { className: 'pb-drawer-state' }, h('p', null, t('drawerLoading')))
          : dataState === 'error'
            ? h(
                'div',
                { className: 'pb-drawer-state' },
                h(
                  'p',
                  null,
                  `${t('drawerLoadFailed')}${snapErrorText ? `：${snapErrorText}` : ''}`,
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'pb-drawer-text-button',
                    onClick: refreshAll,
                    disabled: refreshingAll,
                  },
                  t('retry'),
                ),
              )
            : null
      const staleBanner =
        dataState === 'stale'
          ? h(
              'p',
              { className: 'pb-drawer-banner is-warn', role: 'status' },
              h('span', null, t('drawerStale').replace('{time}', fmtClock(snap.at))),
              h(
                'button',
                {
                  type: 'button',
                  className: 'pb-drawer-text-button',
                  onClick: refreshAll,
                  disabled: refreshingAll,
                },
                t('retry'),
              ),
            )
          : null
      const contextBanner = contextLabel
        ? h('p', { className: `pb-drawer-banner${contextTone}`, role: 'status' }, contextLabel)
        : null
      const migrationBanner = data?.migrationRequired
        ? h('p', { className: 'pb-drawer-banner is-error', role: 'alert' }, t('migrationRequired'))
        : null
      const freshBanner = data?.missing
        ? h('p', { className: 'pb-drawer-banner' }, t('freshInstallHint'))
        : null

      if (dataStateBlock) {
        return h(
          'div',
          { className: 'pb-drawer' },
          h('style', null, CSS),
          header,
          hostBanner,
          sessionHint,
          stateErrorBanner,
          actionErrorBanner,
          refreshingBanner,
          dataStateBlock,
          settingsModal,
        )
      }

      return h(
        'div',
        { className: 'pb-drawer' },
        h('style', null, CSS),
        header,
        hostBanner,
        sessionHint,
        stateErrorBanner,
        actionErrorBanner,
        refreshingBanner,
        staleBanner,
        contextBanner,
        migrationBanner,
        freshBanner,
        h(
          'section',
          { className: 'pb-drawer-section' },
          sectionHead(t('runningNow'), runningTasks.length + runningSessions.length),
          runningTasks.length === 0 && runningSessions.length === 0
            ? emptyBlock(t('nothingRunningTasks'))
            : [
                ...runningTasks.map((task) =>
                  h(
                    'button',
                    {
                      key: task.key,
                      type: 'button',
                      className: 'pb-wb-item pb-wb-run',
                      title: task.sessionId ? undefined : t('taskNoSession'),
                      disabled: !task.sessionId,
                      onClick: () => {
                        if (task.sessionId) openSession(task.sessionId)
                      },
                    },
                    h('span', { className: 'pb-wb-dot', 'aria-hidden': true }),
                    h(
                      'span',
                      { className: 'pb-wb-main' },
                      h('span', { className: 'pb-wb-title', title: task.space }, task.space),
                      h('span', { className: 'pb-wb-sub', title: task.title }, task.title),
                    ),
                    task.startedAt
                      ? h(
                          'span',
                          { className: 'pb-wb-meta' },
                          fmtElapsed(Date.now() - Number(task.startedAt)),
                        )
                      : null,
                  ),
                ),
                ...runningSessions.map((session) => {
                  const started = session.status?.startedAt ?? session.updatedAt ?? Date.now()
                  return h(
                    'button',
                    {
                      key: session.id,
                      type: 'button',
                      className: 'pb-wb-item pb-wb-run',
                      onClick: () => openSession(session.id),
                    },
                    h('span', {
                      className: `pb-wb-dot${session.status?.pendingInteraction ? ' is-waiting' : ''}`,
                      'aria-hidden': true,
                    }),
                    h(
                      'span',
                      { className: 'pb-wb-main' },
                      h('span', { className: 'pb-wb-title', title: session.workspace?.title || t('ungrouped') }, session.workspace?.title || t('ungrouped')),
                      h('span', { className: 'pb-wb-sub', title: session.title || session.displayTitle || t('noSessionTitle') }, session.title || session.displayTitle || t('noSessionTitle')),
                    ),
                    h('span', { className: 'pb-wb-meta' }, fmtElapsed(Date.now() - started)),
                  )
                }),
              ],
        ),﻿        h(
          'section',
          { className: 'pb-drawer-section' },
          sectionHead(t('handling'), handlingTotal),
          decisionCandidates.length
            ? h(
                'p',
                { className: 'pb-drawer-hint' },
                t('candidateElsewhere').replace('{count}', String(decisionCandidates.length)),
              )
            : null,
          replyError
            ? h('p', { className: 'pb-drawer-error', role: 'alert' }, replyError)
            : null,
          replyNotice
            ? h('p', { className: 'pb-drawer-success', role: 'status', 'aria-live': 'polite' }, replyNotice)
            : null,
          acceptError
            ? h('p', { className: 'pb-drawer-error', role: 'alert' }, acceptError)
            : null,
          acceptNotice
            ? h('p', { className: 'pb-drawer-success', role: 'status', 'aria-live': 'polite' }, acceptNotice)
            : null,
          draftFeedback?.where === 'handling'
            ? h(
                'p',
                {
                  className:
                    draftFeedback.tone === 'error' ? 'pb-drawer-error' : 'pb-drawer-success',
                  role: draftFeedback.tone === 'error' ? 'alert' : 'status',
                  'aria-live': draftFeedback.tone === 'error' ? 'assertive' : 'polite',
                },
                draftFeedback.text,
              )
            : null,
          handlingTotal === 0
            ? emptyBlock(t('noHandling'))
            : [
                ...waiting.map((item) => {
                  if (item.kind === 'session') {
                    return rowShell(
                      item.key,
                      t('typeDecision'),
                      'is-decision',
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'pb-wb-content',
                          onClick: () => openSession(item.sessionId),
                        },
                        h('span', { className: 'pb-wb-title' }, item.space),
                        h('span', { className: 'pb-wb-desc', title: item.text }, item.text),
                      ),
                      [
                        h(
                          'button',
                          { type: 'button', className: 'pb-wb-text', onClick: () => openSession(item.sessionId) },
                          t('openSession'),
                        ),
                      ],
                    )
                  }
                  const expanded = expandedQuestions.has(item.key)
                  const wait = waitOf(item.at)
                  return rowShell(
                    item.key,
                    t('typeDecision'),
                    'is-decision',
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'pb-wb-content',
                        'aria-expanded': expanded,
                        onClick: () => toggleSet(setExpandedQuestions, item.key),
                      },
                      h('span', { className: 'pb-wb-title' }, item.space),
                      h('span', { className: 'pb-wb-desc' + (expanded ? ' is-expanded' : ''), title: item.text }, item.text),
                    ),
                    [
                      item.sessionId
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'pb-wb-text',
                              onClick: () => openSession(item.sessionId),
                            },
                            t('openSession'),
                          )
                        : null,
                      wait
                        ? h(
                            'span',
                            { className: 'pb-wb-meta' + (wait.overdue ? ' is-overdue' : '') },
                            wait.label,
                          )
                        : h('span', { className: 'pb-wb-meta' }, t('waitingAnswer')),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'pb-wb-text',
                          'aria-expanded': expanded,
                          onClick: () => toggleSet(setExpandedQuestions, item.key),
                        },
                        expanded ? t('collapse') : t('expand'),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'pb-wb-text',
                          disabled: !writesAllowed,
                          onClick: () => {
                            setReplyKey((current) => (current === item.key ? null : item.key))
                            setReplyError(null)
                            setReplyNotice(null)
                          },
                        },
                        replyKey === item.key ? t('cancel') : t('reply'),
                      ),
                    ],
                    replyKey === item.key
                      ? h(
                          'div',
                          { className: 'pb-wb-rework' },
                          h('textarea', {
                            rows: 3,
                            value: replyText,
                            placeholder: t('replyPlaceholder'),
                            disabled: replyBusy || !writesAllowed,
                            onChange: (event) => setDraftValue(replyDraftKey, event.target.value),
                          }),
                          h(
                            'div',
                            { className: 'pb-wb-rework-actions' },
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'pb-wb-accept-btn',
                                disabled: replyBusy || !replyText.trim() || !writesAllowed,
                                onClick: () => submitAnswer(item),
                              },
                              t('submit'),
                            ),
                          ),
                        )
                      : null,
                  )
                }),
                ...visiblePending.map(({ key, question }) => {
                  const expanded = expandedQuestions.has(key)
                  const wait = waitOf(question.at)
                  return rowShell(
                    key,
                    t('typeUnanswered'),
                    'is-unanswered',
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'pb-wb-content',
                        title: t('draftToComposer'),
                        onClick: () => draftQuestion(question),
                      },
                      h('span', { className: 'pb-wb-pending-text' },
                        h('span', { className: 'pb-wb-num' }, '#' + question.index),
                        h('span', { className: 'pb-wb-desc' + (expanded ? ' is-expanded' : ''), title: question.text }, question.text),
                      ),
                    ),
                    [
                      wait
                        ? h(
                            'span',
                            { className: 'pb-wb-meta' + (wait.overdue ? ' is-overdue' : '') },
                            wait.label,
                          )
                        : h('span', { className: 'pb-wb-meta' }, t('waitingAnswer')),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'pb-wb-text',
                          'aria-expanded': expanded,
                          onClick: () => toggleSet(setExpandedQuestions, key),
                        },
                        expanded ? t('collapse') : t('expand'),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'pb-wb-text',
                          onClick: () => {
                            if (!isConfirming('ignore-question', key)) {
                              askConfirm('ignore-question', key)
                              return
                            }
                            clearConfirm()
                            ignoreQuestion(question)
                          },
                        },
                        isConfirming('ignore-question', key) ? t('confirmIgnore') : t('ignore'),
                      ),
                      isConfirming('ignore-question', key)
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'pb-wb-text',
                              onClick: clearConfirm,
                            },
                            t('cancel'),
                          )
                        : null,
                    ],
                  )
                }),
                pendingQuestions.length > DRAWER_PAGE_SIZE
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'pb-wb-text',
                        onClick: () => setPendingExpanded((value) => !value),
                      },
                      pendingExpanded
                        ? t('collapse')
                        : `${t('more')} ${pendingQuestions.length - DRAWER_PAGE_SIZE} ${t('items')}`,
                    )
                  : null,
                ...reviewTasks.map(({ key, task, space }) => {
                  const open = acceptOpen.has(key)
                  const confirmingAccept = isConfirming('accept', key)
                  const checks = (space.verifications ?? []).filter((record) => record.taskId === task.id)
                  const deliverables = checks.flatMap((record) => record.deliverables ?? []).map((item) => item.path)
                  const doneWhenText = (task.doneWhen && task.doneWhen.length ? task.doneWhen.join('；') : task.description) || '—'
                  return rowShell(
                    key,
                    t('typeAccept'),
                    'is-accept',
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'pb-wb-content',
                        'aria-expanded': open,
                        onClick: () => toggleSet(setAcceptOpen, key),
                      },
                      h('span', { className: 'pb-wb-title', title: task.title }, task.title),
                      h('span', { className: 'pb-wb-desc' + (open ? ' is-expanded' : '') }, doneWhenText),
                    ),
                    [
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'pb-wb-accept-btn',
                          disabled: acceptBusy || !writesAllowed,
                          onClick: () => {
                            if (!confirmingAccept) {
                              askConfirm('accept', key)
                              return
                            }
                            clearConfirm()
                            submitAcceptance(task, 'accept')
                          },
                        },
                        confirmingAccept ? t('confirmAccept') : t('acceptPass'),
                      ),
                      confirmingAccept
                        ? h(
                            'button',
                            {
                              type: 'button',
                              className: 'pb-wb-text',
                              onClick: clearConfirm,
                            },
                            t('cancel'),
                          )
                        : null,
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'pb-wb-text',
                          disabled: acceptBusy || !writesAllowed,
                          onClick: () => {
                            setReworkKey(reworkKey === key ? null : key)
                            setAcceptNotice(null)
                            setAcceptError(null)
                            setDraftFeedback(null)
                          },
                        },
                        t('requestRework'),
                      ),
                    ],
                    open
                      ? h(
                          'div',
                          { className: 'pb-wb-accept-detail' },
                          h('p', null, h('b', null, t('taskGoal') + '：'), task.description || '—'),
                          h('p', null, h('b', null, t('taskDoneWhen') + '：'), (task.doneWhen ?? []).join('；') || '—'),
                          task.sessionId
                            ? h(
                                'p',
                                null,
                                h('b', null, t('taskSession') + '：'),
                                h(
                                  'button',
                                  { type: 'button', className: 'pb-wb-link', onClick: () => openSession(task.sessionId) },
                                  task.sessionId,
                                ),
                              )
                            : null,
                          h(
                            'p',
                            null,
                            h('b', null, t('taskChecks') + '：'),
                            checks.length
                              ? checks
                                  .map((record) => record.verdict + (record.evidence?.length ? '（' + record.evidence.join('；') + '）' : ''))
                                  .join(' / ')
                              : t('noChecks'),
                          ),
                          deliverables.length
                            ? h('p', null, h('b', null, t('taskDeliverables') + '：'), deliverables.join('；'))
                            : null,
                        )
                      : null,
                    reworkKey === key
                      ? h(
                          'div',
                          { className: 'pb-wb-rework' },
                          h('textarea', {
                            rows: 2,
                            value: reworkText,
                            placeholder: t('reworkPlaceholder'),
                            disabled: acceptBusy || !writesAllowed,
                            onChange: (event) => setDraftValue(reworkDraftKey, event.target.value),
                          }),
                          h(
                            'div',
                            { className: 'pb-wb-rework-actions' },
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'pb-wb-accept-btn',
                                disabled: acceptBusy || !writesAllowed || !reworkText.trim(),
                                onClick: () => submitAcceptance(task, 'rework'),
                              },
                              t('submitRework'),
                            ),
                          ),
                        )
                      : null,
                  )
                }),
              ],
        ),

﻿        h(
          'section',
          { className: 'pb-drawer-section' },
          h(
            'h3',
            null,
            t('decisions'),
            h('span', { className: 'pb-wb-count' }, String(decisionRows.length)),
            decisionCandidates.length
              ? h(
                  'span',
                  { className: 'pb-wb-count' },
                  `${decisionCandidates.length} ${t('decisionCandidate')}`,
                )
              : null,
          ),
          data?.decisions?.length >= 100
            ? h('p', { className: 'pb-drawer-hint' }, t('decisionsCapped'))
            : null,
          decisionNotice
            ? h('p', { className: 'pb-drawer-success', role: 'status', 'aria-live': 'polite' }, decisionNotice)
            : null,
          decisionError
            ? h('p', { className: 'pb-drawer-error', role: 'alert' }, decisionError)
            : null,
          decisionRows.length === 0
            ? emptyBlock(t('noDecisions'))
            : [
                ...visibleDecisions.map((decision) => {
                const isCandidate = decision.status === 'candidate'
                const expanded = expandedDecision.has(decision.id)
                const scopeType = decision.scope && typeof decision.scope === 'object' ? decision.scope.type : null
                const scopeId = decision.scope && typeof decision.scope === 'object' ? decision.scope.id : null
                const scopeName =
                  scopeType === 'space'
                    ? spaces.find((space) => space.id === scopeId)?.name || scopeId
                    : scopeId
                const scopeLabel =
                  scopeType === 'global'
                    ? t('scopeAll')
                    : scopeType === 'space'
                      ? scopeName
                      : scopeType === 'project'
                        ? scopeId
                        : String(decision.scope ?? t('scopeAll'))
                const source = [
                  decision.sourceQuote ? `「${decision.sourceQuote}」` : null,
                  decision.sourceMessageId
                    ? `${t('sourceMessage')} ${shortRef(decision.sourceMessageId)}`
                    : null,
                  decision.evidenceRef
                    ? `${t('sourceEvidence')} ${shortRef(decision.evidenceRef)}`
                    : null,
                  decision.supersedes?.length
                    ? `${t('replaces')} ${decision.supersedes.map(shortRef).join('、')}`
                    : null,
                ].filter(Boolean)
                return rowShell(
                  `decision:${decision.id}`,
                  isCandidate ? t('decisionCandidate') : t('decisionActive'),
                  isCandidate ? 'is-decision' : 'is-accept',
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'pb-wb-content',
                      'aria-expanded': expanded,
                      onClick: () => toggleSet(setExpandedDecision, decision.id),
                    },
                    h('span', { className: 'pb-wb-title', title: decision.text }, decision.text),
                    h(
                      'span',
                      { className: 'pb-wb-desc' + (expanded ? ' is-expanded' : '') },
                      `${scopeLabel}${decision.origin ? ` · ${originLabel(decision.origin, t)}` : ''}`,
                    ),
                  ),
                  [
                    isCandidate
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'pb-wb-accept-btn',
                            disabled: decisionBusy || !writesAllowed,
                            onClick: () =>
                              submitDecision('/decisions/confirm', { entryId: decision.id }, 'decisionConfirmed'),
                          },
                          t('confirmDecision'),
                        )
                      : null,
                    isCandidate
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'pb-wb-text',
                            disabled: decisionBusy || !writesAllowed,
                            onClick: () => {
                              if (!isConfirming('ignore-decision', decision.id)) {
                                askConfirm('ignore-decision', decision.id)
                                return
                              }
                              clearConfirm()
                              submitDecision(
                                '/decisions/retire',
                                { entryId: decision.id, reason: 'user-ignored' },
                                'decisionIgnored',
                              )
                            },
                          },
                          isConfirming('ignore-decision', decision.id)
                            ? t('confirmIgnore')
                            : t('ignoreDecision'),
                        )
                      : h(
                          'button',
                          {
                            type: 'button',
                            className: 'pb-wb-text',
                            disabled: decisionBusy || !writesAllowed,
                            onClick: () => {
                              setSupersedeKey(supersedeKey === decision.id ? null : decision.id)
                              setDecisionError(null)
                            },
                          },
                          t('supersedeDecision'),
                        ),
                    isCandidate && isConfirming('ignore-decision', decision.id)
                      ? h(
                          'button',
                          {
                            type: 'button',
                            className: 'pb-wb-text',
                            onClick: clearConfirm,
                          },
                          t('cancel'),
                        )
                      : null,
                  ].filter(Boolean),
                  h(
                    'div',
                    { className: 'pb-wb-accept-detail' },
                    expanded
                      ? h('p', { className: 'pb-wb-decision-full' }, decision.text)
                      : null,
                    expanded
                      ? h(
                          'p',
                          null,
                          h('b', null, t('decisionSource') + '：'),
                          source.length ? source.join(' · ') : decision.rationale || '—',
                        )
                      : null,
                    supersedeKey === decision.id
                      ? h(
                          'div',
                          { className: 'pb-wb-rework' },
                          h('textarea', {
                            rows: 2,
                            value: supersedeText,
                            placeholder: t('supersedePlaceholder'),
                            disabled: decisionBusy || !writesAllowed,
                            onChange: (event) => setDraftValue(supersedeDraftKey, event.target.value),
                          }),
                          h(
                            'div',
                            { className: 'pb-wb-rework-actions' },
                            h(
                              'button',
                              {
                                type: 'button',
                                className: 'pb-wb-accept-btn',
                                disabled: decisionBusy || !writesAllowed || !supersedeText.trim(),
                                onClick: () =>
                                  submitDecision(
                                    '/decisions/supersede',
                                    {
                                      entryId: decision.id,
                                      text: supersedeText.trim(),
                                      reason: t('supersedeReason'),
                                    },
                                    'decisionSuperseded',
                                  ),
                              },
                              t('supersedeDecision'),
                            ),
                          ),
                        )
                      : null,
                  ),
                )
              }),
                orderedDecisions.length > DRAWER_PAGE_SIZE
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'pb-wb-text',
                        onClick: () => setDecisionsExpanded((value) => !value),
                      },
                      decisionsExpanded
                        ? t('collapse')
                        : `${t('more')} ${orderedDecisions.length - DRAWER_PAGE_SIZE} ${t('items')}`,
                    )
                  : null,
              ],
        ),

        h(
          'section',
          { className: 'pb-drawer-section' },
          sectionHead(t('todos'), todos.length),
          draftFeedback?.where === 'todos'
            ? h(
                'p',
                {
                  className:
                    draftFeedback.tone === 'error' ? 'pb-drawer-error' : 'pb-drawer-success',
                  role: draftFeedback.tone === 'error' ? 'alert' : 'status',
                  'aria-live': draftFeedback.tone === 'error' ? 'assertive' : 'polite',
                },
                draftFeedback.text,
              )
            : null,
          todos.length === 0
            ? emptyBlock(t('nothingTodos'))
            : [
                ...visibleTodos.map((todo) =>
                rowShell(
                  todo.key,
                  null,
                  '',
                  h(
                    'span',
                    { className: 'pb-wb-title', title: todo.title },
                    todo.title,
                  ),
                  [
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'pb-wb-text',
                        disabled: !currentSessionId || typeof props.insertDraft !== 'function',
                        onClick: () => {
                          insertDraftIntoCurrentSession(todo.title, 'todos')
                        },
                      },
                      t('startTodo'),
                    ),
                  ],
                ),
              ),
                todos.length > DRAWER_PAGE_SIZE
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'pb-wb-text',
                        onClick: () => setTodosExpanded((value) => !value),
                      },
                      todosExpanded
                        ? t('collapse')
                        : `${t('more')} ${todos.length - DRAWER_PAGE_SIZE} ${t('items')}`,
                    )
                  : null,
              ],
        ),

        settingsModal,
      )
    }

    function Launcher(props = {}) {
      const t =
        typeof props.t === 'function'
          ? props.t
          : typeof translate === 'function'
            ? translate
            : (key) => en[key] ?? key
      const snap = useSnapshot()
      const sessionState = typeof props.useSessions === 'function' ? props.useSessions(selectAll) : null
      const [mode, setMode] = React.useState('checking')
      const [error, setError] = React.useState(null)
      const [text, setText] = React.useState('')
      const attempt = React.useRef(0)
      const inputRef = React.useRef(null)

      const openExisting = (found) => {
        storeSession(found.id)
        setMode('opening')
        if (typeof props.openSession === 'function') props.openSession(found.id)
        setTimeout(() => {
          if (typeof props.openStatus === 'function') props.openStatus()
        }, 250)
      }

      const enter = React.useCallback(async () => {
        attempt.current += 1
        const attemptId = attempt.current
        setError(null)
        setMode('checking')
        try {
          const assistantPath = await readAssistantWorkspacePath()
          if (!assistantPath) throw new Error(t('assistantWorkspaceMissing'))
          const found = findAssistantSession(sessionState)
          if (found) {
            openExisting(found)
            return
          }
          if (typeof props.ensurePersonalSession !== 'function') throw new Error(t('enterUnavailable'))
          await props.ensurePersonalSession()
          if (attempt.current === attemptId) setMode('opening')
        } catch (failure) {
          if (attempt.current !== attemptId) return
          setError(String(failure?.message ?? failure))
          setMode('fallback')
        }
      }, [sessionState, props.openSession, props.openStatus, props.ensurePersonalSession, t])

      const sessionsReady = Array.isArray(sessionState?.ids)
      React.useEffect(() => {
        if (!sessionsReady || attempt.current > 0) return
        void enter()
      }, [sessionsReady, enter])

      React.useEffect(() => {
        if (mode === 'fallback' && inputRef.current && typeof inputRef.current.focus === 'function') {
          inputRef.current.focus()
        }
      }, [mode])

      const retry = () => {
        attempt.current = 0
        void enter()
      }

      const examples = [t('example1'), t('example2'), t('example3')]
      const send = () => {
        const value = text.trim()
        if (!value || mode === 'sending') return
        setError(null)
        setMode('sending')
        Promise.resolve(props.startPersonalChat?.(value)).catch((failure) => {
          setError(String(failure?.message ?? failure))
          setMode('fallback')
        })
      }

      if (mode !== 'fallback') {
        return h(
          'div',
          { className: 'pb-page' },
          h('style', null, CSS),
          h('div', { className: 'pb-launch-loading' }, t('launchPreparing')),
        )
      }

      const dataError = !snap.data && snap.error ? String(snap.error) : null

      return h(
        'div',
        { className: 'pb-page' },
        h('style', null, CSS),
        h(
          'div',
          { className: 'pb-launch' },
          h(
            'div',
            { className: 'pb-launch-head' },
            h('h1', { className: 'pb-launch-title' }, t('title')),
            h('p', { className: 'pb-launch-desc' }, t('launchDescription')),
            h(
              'p',
              { className: 'pb-launch-status pb-launch-reason' },
              `${t('enterFailed')}${error ? `: ${error}` : ''}`,
              h('button', { type: 'button', className: 'pb-launch-retry', onClick: retry }, t('retry')),
            ),
          ),
          h(
            'div',
            { className: 'pb-launch-composer' },
            h('textarea', {
              ref: inputRef,
              className: 'pb-launch-input',
              rows: 3,
              value: text,
              placeholder: t('launchPlaceholder'),
              disabled: mode === 'sending',
              onChange: (event) => setText(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  send()
                } else if (event.key === 'Escape') {
                  event.preventDefault()
                  setText('')
                }
              },
            }),
            h(
              'div',
              { className: 'pb-launch-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'pb-launch-send',
                  disabled: mode === 'sending' || !text.trim(),
                  onClick: send,
                },
                mode === 'sending' ? t('launchSending') : t('launchSend'),
              ),
            ),
          ),
          h(
            'div',
            { className: 'pb-launch-examples' },
            examples.map((example, index) =>
              h(
                'button',
                {
                  key: `example-${index}`,
                  type: 'button',
                  className: 'pb-launch-example',
                  onClick: () => {
                    setText(example)
                    if (inputRef.current && typeof inputRef.current.focus === 'function') {
                      inputRef.current.focus()
                    }
                  },
                },
                example,
              ),
            ),
          ),
          dataError
            ? h(
                'p',
                { className: 'pb-launch-status' },
                t('loadFailed'),
                h(
                  'button',
                  { type: 'button', className: 'pb-launch-retry', onClick: () => snap.reload?.() },
                  t('retry'),
                ),
              )
            : null,
          error ? h('p', { className: 'pb-launch-status' }, `${t('launchError')}: ${error}`) : null,
        ),
      )
    }

    /**
     * UI-only welcome for a blank Personal Bot conversation. It lives in the
     * conversation hero slot, so it disappears as soon as the first message
     * exists and never enters the model context.
     */
    function PersonalBotWelcome(props = {}) {
      const t =
        typeof props.t === 'function'
          ? props.t
          : typeof translate === 'function'
            ? translate
            : (key) => en[key] ?? key
      const preset = typeof props.useProjection === 'function' ? props.useProjection('agentPreset') : undefined
      if (preset !== 'personal-bot') return null
      const examples = [t('example1'), t('example2'), t('example3')]
      const sessionId = props.sessionId
      return h(
        'div',
        { className: 'pb-welcome' },
        h('p', { className: 'pb-welcome-lead' }, t('welcomeLead')),
        h(
          'div',
          { className: 'pb-welcome-examples' },
          examples.map((example, index) =>
            h(
              'button',
              {
                key: `welcome-example-${index}`,
                type: 'button',
                className: 'pb-launch-example',
                onClick: () => {
                  if (typeof props.insertDraft === 'function') props.insertDraft(sessionId, example)
                },
              },
              example,
            ),
          ),
        ),
      )
    }

    /**
     * One-line acknowledgement under the composer while a turn is still
     * running. Pure UI: it reads the derived pair counts and writes nothing back
     * to the session, so it never enters the model context.
     */
    function ComposerPendingAck(props = {}) {
      const t =
        typeof props.t === 'function'
          ? props.t
          : typeof translate === 'function'
            ? translate
            : (key) => en[key] ?? key
      const sessionId = props.sessionId
      const [counts, setCounts] = React.useState(null)
      const inbox = typeof props.useProjection === 'function' ? props.useProjection('inbox') : undefined
      const pendingSubmissions =
        typeof props.useSession === 'function'
          ? props.useSession((session) => session?.pendingSubmissions ?? [])
          : undefined
      React.useEffect(() => {
        if (!sessionId) return undefined
        let cancelled = false
        const load = () => {
          fetch(`/plugins/dsh-personal-bot/pairs?sessionId=${encodeURIComponent(sessionId)}`, {
            cache: 'no-store',
            headers: { accept: 'application/json' },
          })
            .then((response) => (response.ok ? response.json() : null))
            .then((value) => {
              if (!cancelled && value?.ok === true) setCounts(value.counts)
            })
            .catch(() => {})
        }
        load()
        const timer = setInterval(load, 4000)
        return () => {
          cancelled = true
          clearInterval(timer)
        }
      }, [sessionId])
      const waiting = counts?.waiting ?? 0
      // Queued messages are client state until they are admitted as turns, so
      // the session event log sees them only later; count them here. During a
      // running turn the queue sits under `next-step`, between turns under
      // `next-turn` — count both.
      const queuedRows = ['next-turn', 'next-step'].reduce(
        (total, key) => total + (Array.isArray(inbox?.[key]) ? inbox[key].length : 0),
        0,
      )
      const queuedPending = Array.isArray(pendingSubmissions)
        ? pendingSubmissions.filter((item) => item?.placement === 'queued').length
        : 0
      const queued = queuedRows + queuedPending
      if (!sessionId || (queued === 0 && waiting === 0)) return null
      if (queued > 0) {
        return h(
          'div',
          { className: 'pb-composer-ack' },
          t('pendingAckQueue').replace('{n}', String(queued)),
        )
      }
      return h('div', { className: 'pb-composer-ack' }, t('pendingAck'))
    }

    function MemoryPage(props = {}) {
      const t =
        typeof props.t === 'function'
          ? props.t
          : typeof translate === 'function'
            ? translate
            : (key) => en[key] ?? key
      const snap = useSnapshot()
      const inventory = useInventory(props)
      const data = snap.data
      const spaces = data?.spaces ?? []
      const ledger = data?.ledger ?? []
      const activeSpaces = spaces.filter((space) => space.status === 'active')
      const archivedSpaces = spaces.filter((space) => space.status !== 'active')
      const [tab, setTab] = React.useState('workspaces')
      const [showArchived, setShowArchived] = React.useState(false)
      const [showClosed, setShowClosed] = React.useState(false)
      const [open, setOpen] = React.useState(() => new Set())
      const [copied, setCopied] = React.useState(false)
      const initialised = React.useRef(false)

      React.useEffect(() => {
        if (!initialised.current && data && activeSpaces.length > 0) {
          initialised.current = true
          setOpen(new Set([activeSpaces[0].id]))
        }
      }, [data])

      const openSession = typeof props.openSession === 'function' ? props.openSession : null
      const backToChat = React.useCallback(() => {
        if (typeof props.showLauncher === 'function') props.showLauncher()
      }, [props.showLauncher])

      const visible = showArchived ? spaces : activeSpaces
      const openQuestions = activeSpaces.reduce(
        (count, space) =>
          count + (space.brief?.openQuestions ?? []).filter((question) => question.status === 'open').length,
        0,
      )
      const verificationCount = activeSpaces.reduce(
        (count, space) => count + (space.verifications?.length ?? 0),
        0,
      )
      const activeRules = ledger.filter((entry) => entry.status === 'active').length
      const runningSessions = inventory.sessions.filter(
        (session) => session.status?.running ?? session.running,
      ).length
      const waitingSessions = inventory.sessions.filter((session) =>
        Boolean(session.status?.pendingInteraction),
      ).length

      const toggleSpace = React.useCallback((id) => {
        setOpen((prev) => {
          const next = new Set(prev)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }, [])

      const copyDir = React.useCallback(() => {
        const text = data?.dataDir
        if (!text) return
        const done = () => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(() => {})
        }
      }, [data])

      if (!data && snap.loading) {
        return h(
          'div',
          { className: 'pb-page' },
          h('style', null, CSS),
          h('div', { className: 'pb-inner' }, h('div', { className: 'pb-loading' }, t('loading'))),
        )
      }

      if (!data && snap.error) {
        return h(
          'div',
          { className: 'pb-page' },
          h('style', null, CSS),
          h(
            'div',
            { className: 'pb-inner' },
            h(
              'div',
              { className: 'pb-banner is-error' },
              h('span', null, `${t('errorTitle')}: ${snap.error}`),
              h('button', { type: 'button', className: 'pb-btn pb-btn-small', onClick: snap.reload }, t('retry')),
            ),
          ),
        )
      }

      const tabs = STATUS_TAB_IDS.map((id) => [id, t(STATUS_TAB_LABEL_KEYS[id])])

      const body = (() => {
        if (tab === 'workspaces') return h(WorkspaceGrid, { t, inventory })
        if (tab === 'sessions') return h(SessionGroups, { t, inventory, onOpen: openSession })
        if (tab === 'spaces') {
          return h(
            'div',
            null,
            h(
              'div',
              { className: 'pb-stats' },
              h(Stat, { value: activeSpaces.length, label: t('statSpaces') }),
              h(Stat, { value: openQuestions, label: t('statQuestions'), tone: openQuestions ? 'is-warn' : '' }),
              h(Stat, { value: activeRules, label: t('statRules') }),
              h(Stat, { value: verificationCount, label: t('statChecks'), tone: 'is-pass' }),
            ),
            h(
              'div',
              { className: 'pb-section-head' },
              h('h2', { className: 'pb-h2' }, t('spaces')),
              h('span', { className: 'pb-count' }, String(activeSpaces.length)),
              h('span', { className: 'pb-spacer' }),
              archivedSpaces.length > 0
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'pb-btn pb-btn-small',
                      onClick: () => setShowArchived((value) => !value),
                    },
                    `${showArchived ? t('hideArchived') : t('showArchived')} (${archivedSpaces.length})`,
                  )
                : null,
            ),
            spaces.length === 0
              ? h(Empty, { t })
              : visible.length === 0
                ? h('p', { className: 'pb-muted' }, t('none'))
                : visible.map((space) =>
                    h(SpaceCard, {
                      key: space.id,
                      t,
                      space,
                      open: open.has(space.id),
                      onToggle: () => toggleSpace(space.id),
                    }),
                  ),
          )
        }
        if (tab === 'ledger') {
          return h(Ledger, {
            t,
            entries: ledger,
            showClosed,
            onToggleClosed: () => setShowClosed((value) => !value),
          })
        }
        return h(
          'div',
          { className: 'pb-card pb-settings' },
          h('h3', null, t('settingsHint')),
          h('p', null, t('statusSubtitle')),
          h('h3', { style: { marginTop: '16px' } }, t('limitTitle')),
          h(
            'ul',
            { className: 'pb-limits' },
            h('li', null, t('limitContinue')),
            h('li', null, t('limitNoNotice')),
            h('li', null, t('limitSubagent')),
            h('li', null, t('limitReadOnly')),
          ),
          h(
            'div',
            { className: 'pb-dir', style: { marginTop: '0' } },
            h('span', { className: 'pb-dir-label' }, t('dataDir')),
            h('code', { className: 'pb-dir-path', title: data?.dataDir }, data?.dataDir || '…'),
            h(
              'button',
              { type: 'button', className: 'pb-btn pb-btn-small', onClick: copyDir, disabled: !data?.dataDir },
              copied ? t('copied') : t('copy'),
            ),
          ),
          snap.error
            ? h(
                'div',
                { className: 'pb-banner is-error', style: { marginTop: '14px' } },
                h('span', null, `${t('errorTitle')}: ${snap.error}`),
                h('button', { type: 'button', className: 'pb-btn pb-btn-small', onClick: snap.reload }, t('retry')),
              )
            : null,
          data?.recovered
            ? h(
                'div',
                { className: 'pb-banner is-warn', style: { marginTop: '14px' } },
                h('span', null, `${t('recovered')}: ${data.recovered.backup ?? ''}`),
              )
            : null,
        )
      })()

      return h(
        'div',
        { className: 'pb-page' },
        h('style', null, CSS),
        h(
          'div',
          { className: 'pb-inner' },
          h(
            'header',
            { className: 'pb-head' },
            h(
              'div',
              { className: 'pb-brand' },
              h('div', { className: 'pb-logo' }, h(MemoryIcon, { size: 28, active: true })),
              h(
                'div',
                null,
                h('h1', { className: 'pb-h1' }, t('statusTitle')),
                h('p', { className: 'pb-sub' }, t('statusSubtitle')),
              ),
            ),
            h(
              'div',
              { className: 'pb-head-actions' },
              h('button', { type: 'button', className: 'pb-btn is-primary', onClick: backToChat }, t('backToChat')),
              h(
                'button',
                { type: 'button', className: 'pb-btn', onClick: snap.reload, disabled: snap.loading },
                snap.loading ? t('refreshing') : t('refresh'),
              ),
            ),
          ),
          h(
            'div',
            { className: 'pb-stats pb-status-summary' },
            h(Stat, { value: runningSessions, label: t('railRunning'), tone: runningSessions ? 'is-pass' : '' }),
            h(Stat, {
              value: waitingSessions,
              label: t('railWaiting'),
              tone: waitingSessions ? 'is-warn' : '',
            }),
            h(Stat, { value: activeSpaces.length, label: t('railSpaces') }),
            h(Stat, {
              value: openQuestions,
              label: t('railQuestions'),
              tone: openQuestions ? 'is-warn' : '',
            }),
            h(Stat, { value: activeRules, label: t('railRules') }),
          ),
          h(
            'div',
            { className: 'pb-tabs' },
            tabs.map(([id, label]) =>
              h(
                'button',
                {
                  key: id,
                  type: 'button',
                  className: `pb-tab${tab === id ? ' is-active' : ''}`,
                  onClick: () => setTab(id),
                },
                label,
              ),
            ),
          ),
          h('div', { className: 'pb-tab-body' }, body),
        ),
      )
    }

    function PersonalBotStatusAction(props = {}) {
      const projected = typeof props.useProjection === 'function' ? props.useProjection('agentPreset') : undefined
      let listed
      if (typeof props.useSessions === 'function') {
        const summary = props.useSessions((state) =>
          state?.byId ? state.byId[props.sessionId] : undefined,
        )
        listed = summary?.projectionValues?.agentPreset
      }
      const preset = projected ?? listed
      if (preset !== 'personal-bot') return null
      const t = typeof props.t === 'function' ? props.t : (key) => en[key] ?? key
      return h(
        'button',
        {
          type: 'button',
          title: t('statusNav'),
          onClick: () => {
            if (typeof props.openStatus === 'function') props.openStatus()
          },
          style: {
            appearance: 'none',
            border: '1px solid var(--dsw-alias-border-l1)',
            background: 'transparent',
            color: 'var(--dsw-alias-label-secondary)',
            borderRadius: '8px',
            padding: '4px 10px',
            font: 'inherit',
            fontSize: '11.5px',
            lineHeight: '1.4',
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          },
        },
        t('statusNav'),
      )
    }

    /** Sessions already offered to the assistant-space preset adoption. */
    const assistantAdoptions = new Set()
    let assistantWorkspacePathPromise = null

    const comparablePath = (value) =>
      String(value ?? '')
        .replace(/\\/g, '/')
        .replace(/\/+$/, '')
        .toLowerCase()

    /**
     * Resolve the dedicated assistant workspace path once. The host snapshot
     * already carries it, so this does not create anything.
     */
    const readAssistantWorkspacePath = () => {
      if (assistantWorkspacePathPromise === null) {
        assistantWorkspacePathPromise = fetch(ROUTE, { method: 'GET' })
          .then((response) => (response.ok ? response.json() : null))
          .then((data) =>
            typeof data?.assistantWorkspace?.path === 'string' ? data.assistantWorkspace.path : null,
          )
          .catch(() => null)
      }
      return assistantWorkspacePathPromise
    }

    /**
     * The most relevant Personal Bot session inside the assistant workspace:
     * a started conversation first (newest), else a reusable blank one.
     * Detection deliberately reads the raw session store so blank sessions
     * cannot cause a duplicate on the next entry click.
     */
    /**
     * Pick the Personal Bot session the entry should open. The dedicated
     * assistant space is where new sessions are created, but older
     * conversations may live in any workspace — they must never be replaced by
     * a fresh empty session. The most recently active started conversation
     * anywhere wins; a reusable blank one is used only when no started
     * conversation exists.
     */
    const findAssistantSession = (sessionState) => {
      const byId = sessionState?.byId ?? {}
      const ids = Array.isArray(sessionState?.ids) ? sessionState.ids : Object.keys(byId)
      const projections = sessionState?.projectionsBySession ?? {}
      const candidates = []
      for (const id of ids) {
        const summary = byId[id]
        if (!summary) continue
        if (summary.origin === 'subagent') continue
        if (summary.removed === true) continue
        const preset = summary.projectionValues?.agentPreset ?? projections[id]?.values?.agentPreset
        if (preset !== 'personal-bot') continue
        candidates.push({ id, blank: summary.blank === true, updatedAt: Number(summary.updatedAt ?? 0) })
      }
      if (candidates.length === 0) return null
      candidates.sort((left, right) =>
        left.blank === right.blank ? right.updatedAt - left.updatedAt : left.blank ? 1 : -1,
      )
      return candidates[0]
    }

    return {
      inject: [
        'slots',
        'locale',
        'uiWorkspace',
        'layout',
        'sessions',
        'remote',
        'remote:agentPresets',
        'uiSession:sessionStatus',
        'uiConversation',
        'sidebarRightTabs',
        'sidebarRight',
        'inputTriggers',
        'workspaces',
      ],
      statusTabIds: STATUS_TAB_IDS,
      /** Read-only helpers used by the Node regression tests. */
      testing: {
        deriveDataState,
        resolveHostStatus,
        classifyHostFailure,
        isWriteRouteMissing,
        nextHostRetryDelay,
        requestErrorMessage,
        humanizeError,
        originLabel,
        readContextPercent,
        contextPercentLabel,
        fetchWithTimeout,
        runWithBusy,
        HOST_RETRY_DELAYS,
        REQUEST_TIMEOUT_CODE,
        MIN_HOST_API,
        REQUIRED_HOST_CAPABILITIES,
      },
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'personal-bot: dictionaries')
        if (ctx.uiConversation?.events?.register) {
          ctx.effect(
            () => ctx.uiConversation.events.register(INTERNAL_NOTIFICATION_DEFINITION),
            'personal-bot: hidden cross-session receipts',
          )
          ctx.effect(
            () => ctx.uiConversation.events.register(STATE_PACK_DEFINITION),
            'personal-bot: hidden state packs',
          )
        }
        const t = ctx.locale.bind(NS)
        translate = t

        /**
         * Re-apply the responsive drawer width. DSH keeps a per-pixel rightbar
         * preference and falls back to 45% of the frame when none exists, so
         * the width has to be written on every load (the old one-shot
         * localStorage guard let later loads reopen at 45vw). It is also
         * refreshed before an open when the viewport changed, while a width
         * the user dragged at the same size survives a close/reopen.
         */
        let statusDrawerViewport = null
        const syncStatusDrawerWidth = (force = false) => {
          const viewport =
            typeof window !== 'undefined' ? Number(window.innerWidth) : 0
          if (!Number.isFinite(viewport) || viewport <= 0) return null
          if (!force && viewport === statusDrawerViewport) return null
          const width = resolveStatusDrawerWidth(viewport)
          if (width === null) {
            statusDrawerViewport = viewport
            return null
          }
          try {
            const setRightbar = ctx.layout?.panels?.setRightbar
            if (typeof setRightbar !== 'function') return null
            setRightbar(width)
          } catch {
            /* the layout frame may not expose its private action set */
            return null
          }
          statusDrawerViewport = viewport
          return width
        }

        syncStatusDrawerWidth(true)

        const readWorkspaces = () => {
          try {
            const service = ctx.get?.('workspaces') ?? ctx.workspaces
            const snapshot = service?.list?.getSnapshot?.()
            return Array.isArray(snapshot?.items) ? snapshot.items : []
          } catch {
            return []
          }
        }
        const isPersonalSession = (sessionId) => {
          try {
            const summary = ctx.sessions?.list?.getSnapshot?.()?.byId?.[sessionId]
            return summary?.projectionValues?.agentPreset === 'personal-bot'
          } catch {
            return false
          }
        }
        const projectSource = {
          trigger: '@',
          name: 'personal-bot-project',
          order: -1,
          showGroupTitle: false,
          async candidates(session, req) {
            if (!isPersonalSession(session.sessionId)) return []
            const query = String(req.query ?? '').trim().toLowerCase()
            const items = readWorkspaces().filter((workspace) => {
              if (!query) return true
              const title = String(workspace.title ?? '').toLowerCase()
              const path = String(workspace.path ?? '').toLowerCase()
              return title.includes(query) || path.includes(query)
            })
            if (items.length === 0) {
              return [
                {
                  name: '__no-project-match__',
                  label: t('noProjectMatch'),
                  icon: 'folder',
                  value: '',
                },
              ]
            }
            return items.map((workspace) => {
              const segments = String(workspace.path ?? '').split(/[\\/]/).filter(Boolean)
              const tail = segments.at(-1) ?? workspace.path
              return {
                name: String(workspace.title ?? tail),
                label: String(workspace.title ?? tail),
                description: tail,
                icon: 'folder',
                section: t('projectSection'),
                value: JSON.stringify({
                  kind: 'project',
                  workspaceId: workspace.workspaceId,
                  path: workspace.path,
                  title: workspace.title ?? tail,
                }),
              }
            })
          },
          onPick(pick) {
            let value
            try {
              value = JSON.parse(pick.candidate.value ?? '')
            } catch {
              return undefined
            }
            if (!value || value.kind !== 'project' || !value.path) return undefined
            return {
              insert: {
                source: 'personal-bot-project',
                ref: JSON.stringify(value),
                label: value.title,
                appearance: 'folder',
                clipboardText: `@${value.title}`,
              },
            }
          },
          codec: {
            clipboardText(ref) {
              try {
                const value = JSON.parse(ref)
                return `@${value.title ?? value.path}`
              } catch {
                return ref
              }
            },
            async serialize(ref) {
              try {
                const value = JSON.parse(ref)
                return `@project ${value.title ?? ''} (${value.path ?? ''})`
              } catch {
                return ref
              }
            },
          },
        }
        if (ctx.inputTriggers?.registerSource) {
          ctx.effect(
            () => ctx.inputTriggers.registerSource(projectSource),
            'personal-bot: @ project source',
          )
        }

        const ensureAssistantWorkspaceAction = async () => {
          const workspaces = ctx.get?.('workspaces')
          if (!workspaces || typeof workspaces.create !== 'function') {
            throw new Error('当前客户端不支持工作区管理，无法创建助手空间。')
          }
          const response = await fetch('/plugins/dsh-personal-bot/assistant-workspace', { method: 'POST' })
          let data = {}
          try {
            data = await response.json()
          } catch {
            data = {}
          }
          if (!response.ok || data.ok !== true || !data.path) {
            throw new Error(data.error || '无法创建助手工作区，请检查 DSH 数据目录权限。')
          }
          let created
          try {
            created = await workspaces.create({ path: data.path })
          } catch (error) {
            const existing = workspaces.list
              ?.getSnapshot?.()
              ?.items?.find(
                (item) => item.workspaceId === data.workspaceId || item.path === data.path,
              )
            if (!existing) throw error
            created = existing
          }
          const id = created?.workspaceId ?? created?.id
          if (!id) throw new Error('助手工作区创建后没有返回 workspaceId。')
          try {
            await workspaces.rename?.(id, translate?.('assistantWorkspaceName') ?? '助手空间')
          } catch {
            /* the directory name is still usable */
          }
          return id
        }

        startPersonalChatAction = async (text, workspaceId) => {
          if (!ctx.uiWorkspace) throw new Error('client workspace service is unavailable')
          if (!ctx.sessions) throw new Error('client session service is unavailable')
          const workspaces = ctx.get?.('workspaces')
          const resolveWorkspace = async () => {
            if (readWorkspaceMode() === 'project') {
              const wanted = readWorkspaceId()
              const items = workspaces?.list?.getSnapshot?.()?.items ?? []
              const picked = items.find((item) => item.workspaceId === wanted)
              if (picked) {
                try {
                  const checked = await fetch('/plugins/dsh-personal-bot/workspace-check', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ path: picked.path }),
                  })
                  if (checked.ok) return picked.workspaceId
                } catch {
                  /* fall through to the dedicated workspace */
                }
              }
            }
            return ensureAssistantWorkspaceAction()
          }
          if (!workspaceId) workspaceId = await resolveWorkspace()
          const sessionId = await ctx.uiWorkspace.connectWorkspace(workspaceId, { agentPreset: 'personal-bot' })
          if (!sessionId) throw new Error('could not create the Personal Bot session')
          storeSession(sessionId)
          await ctx.sessions.using(sessionId, { source: 'gateway' }, async () => {
            const scope = ctx.sessions.scope(sessionId)
            const conversation = scope?.get?.('conversation')
            if (!conversation || typeof conversation.send !== 'function') {
              throw new Error('conversation input is unavailable')
            }
            await conversation.send(text)
          })
          ctx.uiWorkspace.openSession(sessionId)
          setTimeout(() => showStatusDrawerAction(), 250)
        }

        /**
         * Create one blank Personal Bot session inside the assistant workspace
         * and open it. `connectWorkspace` reuses an existing blank session in
         * that workspace, so a double click cannot stack blank sessions.
         */
        ensurePersonalSessionAction = async () => {
          if (!ctx.uiWorkspace || typeof ctx.uiWorkspace.connectWorkspace !== 'function') {
            throw new Error('当前客户端不支持工作区管理，无法进入个人助手会话。')
          }
          let workspaceId = null
          try {
            const response = await fetch(ROUTE, { cache: 'no-store', headers: { accept: 'application/json' } })
            if (response.ok) {
              const data = await response.json()
              if (data?.assistantWorkspace?.workspaceId) workspaceId = data.assistantWorkspace.workspaceId
            }
          } catch {
            /* register the workspace through the host below */
          }
          if (!workspaceId) workspaceId = await ensureAssistantWorkspaceAction()
          const sessionId = await ctx.uiWorkspace.connectWorkspace(workspaceId, {
            agentPreset: 'personal-bot',
          })
          if (!sessionId) throw new Error('无法创建个人助手会话。')
          storeSession(sessionId)
          ctx.uiWorkspace.openSession(sessionId)
          setTimeout(() => showStatusDrawerAction(), 250)
          return sessionId
        }

        /** Insert a welcome example into the composer draft without sending it. */
        insertDraftAction = (sessionId, text) => {
          if (!sessionId) return { ok: false, reason: 'no-session' }
          try {
            const actx = ctx.sessions?.scope?.(sessionId)
            if (!actx) return { ok: false, reason: 'no-session' }
            const conversation = actx.get?.('conversation')
            const input = conversation?.input?.for?.(actx)
            if (!input || typeof input.setDraft !== 'function') {
              console.warn('personal-bot: composer input facade unavailable', {
                sessionId,
                hasConversation: Boolean(conversation),
                hasResolver: Boolean(conversation?.input),
                hasFor: typeof conversation?.input?.for === 'function',
                hasSetDraft: typeof input?.setDraft === 'function',
              })
              return { ok: false, reason: 'no-input' }
            }
            input.setDraft(text)
            if (typeof input.focus === 'function') {
              try {
                input.focus()
              } catch {
                /* focusing must not turn a successful draft into a failure */
              }
            }
            return { ok: true }
          } catch (error) {
            console.warn('personal-bot: could not insert the draft into the composer', error)
            return { ok: false, reason: 'failed' }
          }
        }

        /**
         * DSH binds no agent preset to a workspace: a workspace's own "new
         * session" button creates a blank session with the deployment default.
         * The assistant space only exists for the coordinator, so a blank
         * session created there is switched to the Personal Bot preset before
         * the user types anything. `agentPresets.select` accepts blank
         * sessions; a session that already started a turn is left alone.
         */
        const adoptAssistantSpaceSession = async (sessionId, summary) => {
          if (assistantAdoptions.has(sessionId)) return
          if (summary?.blank !== true) return
          if (summary?.projectionValues?.agentPreset === 'personal-bot') return
          const cwd = summary?.cwd
          if (typeof cwd !== 'string' || cwd.length === 0) return
          const assistantPath = await readAssistantWorkspacePath()
          if (!assistantPath) return
          if (comparablePath(cwd) !== comparablePath(assistantPath)) return
          if (assistantAdoptions.has(sessionId)) return
          assistantAdoptions.add(sessionId)
          try {
            const remote = ctx.remote?.agentPresets
            if (!remote || typeof remote.select !== 'function') {
              console.warn(
                'personal-bot: the agent-preset remote is unavailable; the assistant-space session keeps its default preset',
              )
              return
            }
            const result = await remote.select(sessionId, 'personal-bot')
            if (result && result.ok === false) {
              const reason = result.error?.message ?? result.error?.code ?? 'unknown'
              console.warn(
                `personal-bot: could not switch the assistant-space session to the personal-bot preset: ${String(reason)}`,
              )
            }
          } catch (error) {
            console.warn('personal-bot: assistant-space preset switch failed', error)
          }
        }

        const adoptAssistantSpaceSessions = () => {
          try {
            const sessionsService = ctx.sessions ?? ctx.get?.('sessions')
            const snapshot = sessionsService?.list?.getSnapshot?.()
            const byId = snapshot?.byId
            if (!byId) return
            for (const [id, summary] of Object.entries(byId)) {
              if (summary?.blank === true) void adoptAssistantSpaceSession(id, summary)
            }
          } catch (error) {
            console.warn('personal-bot: could not scan sessions for the assistant space', error)
          }
        }

        {
          const sessionsList = (ctx.sessions ?? ctx.get?.('sessions'))?.list
          if (sessionsList && typeof sessionsList.subscribe === 'function') {
            ctx.effect(() => {
              adoptAssistantSpaceSessions()
              return sessionsList.subscribe(adoptAssistantSpaceSessions)
            }, 'personal-bot: adopt blank assistant-space sessions')
          }
        }

        openSessionAction = (sessionId) => {
          try {
            if (!ctx.uiWorkspace) return false
            ctx.uiWorkspace.openSession(sessionId)
            return true
          } catch (error) {
            console.error('personal-bot: open session failed', error)
            return false
          }
        }

        const showStatusDrawerAction = () => {
          try {
            syncStatusDrawerWidth()
            ctx.sidebarRight?.openTab(STATUS_DRAWER_KIND)
            if (
              typeof window !== 'undefined' &&
              window.innerWidth < STATUS_DRAWER_FULLSCREEN_BREAKPOINT
            ) {
              ctx.layout?.openRightbar?.(false, true)
            }
          } catch (error) {
            console.error('personal-bot: open status drawer failed', error)
          }
        }

        const toggleStatusDrawerAction = () => {
          try {
            const right = ctx.sidebarRight
            if (!right) return false
            const active = right.active()
            if (right.isExpanded() && active?.kind === STATUS_DRAWER_KIND) {
              right.hide(active.id)
            } else {
              syncStatusDrawerWidth()
              right.openTab(STATUS_DRAWER_KIND)
            }
            return true
          } catch (error) {
            console.error('personal-bot: toggle status drawer failed', error)
            return false
          }
        }

        if (ctx.sidebarRightTabs?.register) {
          ctx.effect(
            () =>
              ctx.sidebarRightTabs.register({
                id: STATUS_DRAWER_ID,
                kind: STATUS_DRAWER_KIND,
                title: () => t('statusNav'),
              }),
            'personal-bot: status drawer type',
          )
        }

        ctx.slots.inject('sidebar.right.pane.tab', () =>
          ctx.slots.register(
            {
              name: 'sidebar.right.pane.tab',
              key: STATUS_DRAWER_ID,
              locale: NS,
              inject: () => ({
                openSession: openSessionAction,
                closeDrawer: toggleStatusDrawerAction,
                insertDraft: insertDraftAction,
              }),
            },
            StatusDrawer,
          ),
        )

        ctx.slots.inject('sidebar.right.pane.tab.title', () =>
          ctx.slots.register(
            {
              name: 'sidebar.right.pane.tab.title',
              key: STATUS_DRAWER_ID,
              locale: NS,
            },
            StatusDrawerTitle,
          ),
        )

        ctx.slots.inject('main', () =>
          ctx.slots.register(
            {
              name: 'main',
              key: PANEL_ID,
              locale: NS,
              inject: () => ({
                t,
                startPersonalChat: startPersonalChatAction,
                ensurePersonalSession: ensurePersonalSessionAction,
                openSession: openSessionAction,
                openStatus: showStatusDrawerAction,
              }),
            },
            Launcher,
          ),
        )

        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: -1,
              label: () => t('nav'),
              locale: NS,
            },
            (owner = {}) => h(BotIcon, { size: owner.size ?? 16, active: owner.active === true }),
          ),
        )

        ctx.slots.inject('conversation.session.header.actions', () =>
          ctx.slots.register(
            {
              name: 'conversation.session.header.actions',
              id: 'personal-bot-status',
              order: 5,
              label: () => t('statusNav'),
              locale: NS,
              inject: () => ({ t, openStatus: toggleStatusDrawerAction }),
            },
            PersonalBotStatusAction,
          ),
        )

        ctx.slots.inject('conversation.hero.options', () =>
          ctx.slots.register(
            {
              name: 'conversation.hero.options',
              id: 'personal-bot-welcome',
              locale: NS,
              inject: () => ({ t, insertDraft: insertDraftAction }),
            },
            PersonalBotWelcome,
          ),
        )

        ctx.slots.inject('conversation.input.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.input.dock',
              id: 'personal-bot-pending-ack',
              locale: NS,
              inject: () => ({ t }),
            },
            ComposerPendingAck,
          ),
        )

        fetch('/plugins/dsh-personal-bot/client-loaded', { method: 'POST', keepalive: true }).catch(() => {})
      },
    }
  },
})
