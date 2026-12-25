/**
 * dsh-personal-bot — preset tool half (`dsh-personal-bot/tools`).
 *
 * Registers the coordinator memory tools (spaces, tasks, ledger, verification)
 * on the calling Agent's tool registry, plus the `/personal-bot` overview command.
 * Every tool renders a bounded Markdown result, because that text is what the
 * model actually receives back from the tool call.
 */
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { accessSync, constants as fsConstants, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { classifyReleaseFailure, releaseConfirmation, validateReleaseConfirmation } from './lib/release.js'
import { auditQuestionCoverage, findQuestionLikeSentences } from './lib/hitl.js'
import { formatAttempts, isUnhelpfulAnswer, rankCandidates } from './lib/routing.js'
import {
  BRIEF_SECTIONS,
  LEDGER_ACTIVE_LIMIT,
  LEDGER_KINDS,
  LEDGER_STATUSES,
  MemoryStore,
  TASK_STATUSES,
  VERDICTS,
  appendLedgerEntry,
  createLedgerEntry,
  createSpace,
  createVerification,
  dataRoot,
  findActiveDuplicate,
  formatLedgerEntry,
  formatSpaceDetail,
  formatSpaceSummary,
  isExpired,
  newId,
  normalizeScope,
  nowIso,
  renderSpaceViews,
  requireLedgerEntry,
  requireSpace,
  scopeKeyOf,
  syncBriefSectionToLedger,
  today,
  verdictLabel,
} from './lib/store.js'
import { buildContextTools } from './lib/context-tools.js'
import { resolveContextService } from './lib/context-service.js'
import { resolveDecisionScope, resolveSupersedeTargets } from './lib/decisions.js'
import { runReconcile } from './lib/reconcile.js'
import { waitForSessionEnd } from './lib/notifications.js'
import { workspaceDirectory, workspaceIdOf } from './lib/workspace-compat.js'

export const name = 'personal-bot-tools'
export const inject = ['tools']

/** Keep in sync with package.json; asserted by the test suite. */
export const VERSION = '0.2.0'

const releasePlans = new Map()

/* ------------------------------------------------------------------ */
/* Argument validation                                                 */
/* ------------------------------------------------------------------ */

function argumentError(field, message) {
  return new Error(`参数 ${field} ${message}`)
}

function readText(value, field, { required = false, max = 12000, allowEmpty = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw argumentError(field, '必填')
    return undefined
  }
  if (typeof value !== 'string') throw argumentError(field, '必须是字符串')
  const trimmed = value.trim()
  if (!trimmed && !allowEmpty) {
    if (required) throw argumentError(field, '不能为空')
    return ''
  }
  if (trimmed.length > max) throw argumentError(field, `不能超过 ${max} 字`)
  return trimmed
}

function readInteger(value, field, { required = false, min = -Infinity, max = Infinity } = {}) {
  if (value === undefined || value === null) {
    if (required) throw argumentError(field, '必填')
    return undefined
  }
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(number)) throw argumentError(field, '必须是整数')
  if (number < min || number > max) throw argumentError(field, `必须在 ${min}–${max} 之间`)
  return number
}

function readBoolean(value, field) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'boolean') throw argumentError(field, '必须是布尔值')
  return value
}

function readTextList(value, field, { maxItems = 50, itemMax = 2000 } = {}) {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) throw argumentError(field, '必须是字符串数组')
  if (value.length > maxItems) throw argumentError(field, `最多 ${maxItems} 项`)
  return value
    .map((item, index) => {
      if (typeof item !== 'string') throw argumentError(`${field}[${index}]`, '必须是字符串')
      const trimmed = item.trim()
      if (trimmed.length > itemMax) throw argumentError(`${field}[${index}]`, `不能超过 ${itemMax} 字`)
      return trimmed
    })
    .filter((item) => item.length > 0)
}

function readQuestions(value) {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) throw argumentError('openQuestions', '必须是数组')
  if (value.length > 30) throw argumentError('openQuestions', '最多 30 项')
  return value.map((item, index) => {
    if (typeof item === 'string') {
      const question = item.trim()
      if (!question) throw argumentError(`openQuestions[${index}]`, '不能为空')
      return { question, status: 'open', askedCount: 0 }
    }
    if (!item || typeof item !== 'object') throw argumentError(`openQuestions[${index}]`, '必须是对象')
    const question = readText(item.question, `openQuestions[${index}].question`, { required: true, max: 500 })
    const status = item.status === undefined ? 'open' : item.status
    if (!['open', 'answered', 'shelved'].includes(status)) {
      throw argumentError(`openQuestions[${index}].status`, '必须是 open/answered/shelved')
    }
    const askedCount = readInteger(item.askedCount, `openQuestions[${index}].askedCount`, {
      min: 0,
      max: 99,
    })
    const answer = readText(item.answer, `openQuestions[${index}].answer`, { max: 2000 })
    return {
      question,
      status,
      askedCount: askedCount ?? 0,
      ...(answer ? { answer } : {}),
    }
  })
}

function readLogEntries(value, field = 'log') {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) throw argumentError(field, '必须是数组')
  if (value.length > 100) throw argumentError(field, '最多 100 条')
  return value.map((item, index) => {
    if (!item || typeof item !== 'object') throw argumentError(`${field}[${index}]`, '必须是对象')
    const summary = readText(item.summary, `${field}[${index}].summary`, { required: true, max: 500 })
    const date = item.date ? readTimestamp(item.date, `${field}[${index}].date`) : today()
    const reportPath = readText(item.reportPath, `${field}[${index}].reportPath`, { max: 1000 })
    return { date, summary, ...(reportPath ? { reportPath } : {}) }
  })
}

function readDeliverables(value) {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value)) throw argumentError('deliverables', '必须是数组')
  return value.map((item, index) => {
    if (!item || typeof item !== 'object') throw argumentError(`deliverables[${index}]`, '必须是对象')
    const path = readText(item.path, `deliverables[${index}].path`, { required: true, max: 1000 })
    const role = item.role === undefined ? 'deliverable' : item.role
    if (!['deliverable', 'evidence'].includes(role)) {
      throw argumentError(`deliverables[${index}].role`, '必须是 deliverable 或 evidence')
    }
    return { path, role }
  })
}

function readKind(value, field, allowed, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw argumentError(field, '必填')
    return undefined
  }
  if (!allowed.includes(value)) throw argumentError(field, `必须是 ${allowed.join('/')} 之一`)
  return value
}

function readTimestamp(value, field) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw argumentError(field, '必须是日期字符串')
  const trimmed = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed) && !Number.isFinite(Date.parse(trimmed))) {
    throw argumentError(field, '必须是 YYYY-MM-DD 或 ISO 时间')
  }
  return trimmed
}

/* ------------------------------------------------------------------ */
/* Schema helpers                                                      */
/* ------------------------------------------------------------------ */

const json = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})
const string = (description, extra = {}) => ({ type: 'string', description, ...extra })
const integer = (description, extra = {}) => ({ type: 'integer', description, ...extra })
const boolean = (description) => ({ type: 'boolean', description })
const arrayOf = (items, description) => ({ type: 'array', description, items })

const OUTPUT = {
  schema: {
    type: 'object',
    properties: { text: { type: 'string' } },
    required: ['text'],
    additionalProperties: true,
  },
  render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
}

/* ------------------------------------------------------------------ */
/* Tool implementations                                                */
/* ------------------------------------------------------------------ */

function createTools(store, ctx) {
  /**
   * Resolve the canonical service on every call: the injector plugin may load
   * after this tool plugin and publish a new instance, so caching the first
   * fallback would split the focus map and the tool budget.
   */
  const resolveBudget = () => resolveContextService(ctx, store, {})
  const budget = {
    get: resolveBudget,
    beforeTool: (...args) => resolveBudget().beforeTool(...args),
    afterTool: (...args) => resolveBudget().afterTool(...args),
    setFocus: (...args) => resolveBudget().setFocus(...args),
    getFocus: (...args) => resolveBudget().getFocus(...args),
    status: (...args) => resolveBudget().status(...args),
    logEvent: (...args) => resolveBudget().logEvent(...args),
    readLastEvent: (...args) => resolveBudget().readLastEvent(...args),
    get config() {
      return resolveBudget().config
    },
    get compactionCount() {
      return resolveBudget().compactionCount
    },
    get injectionFailures() {
      return resolveBudget().injectionFailures
    },
  }
  /** Sync every space's hand-edited mirror before a read. */
  const sortByUpdated = (a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))

  const noteFocus = (exec, spaceId) => {
    const sessionId = exec?.agent?.session?.id ?? exec?.agent?.id
    if (sessionId && spaceId) budget.setFocus(sessionId, spaceId)
  }

  const tools = []
  const add = (definition) =>
    tools.push({
      name: definition.name,
      description: definition.description,
      parameters: definition.parameters,
      output: OUTPUT,
      execute: async (args, exec) => {
        const gate = budget.beforeTool(exec, definition.name, ctx)
        if (!gate.allowed) return gate.result
        const value = await definition.run(args ?? {}, exec)
        return budget.afterTool(exec, value, ctx)
      },
    })

  const dispatchToSession = async ({ sessionId, text, mode = 'queue', timeoutMinutes = 15, exec, silent = false }) => {
    const originSessionId = exec?.agent?.session?.id ?? exec?.agent?.id
    if (!originSessionId) throw new Error('无法确定发起会话，不能登记完成通知。')
    const controller = ctx.get?.('sessionController')
    if (!controller || typeof controller.prompt !== 'function') {
      throw new Error('当前 DSH 进程没有 sessionController，无法续接已有会话。')
    }
    const waiter = waitForSessionEnd(ctx, {
      targetSessionId: sessionId,
      originSessionId,
      timeoutMs: timeoutMinutes * 60_000,
      silent,
    })
    try {
      const result = await controller.prompt(
        {
          requestId: randomUUID(),
          sessionId,
          mode,
          content: [{ type: 'text', text }],
        },
        new AbortController().signal,
      )
      return {
        accepted: result?.accepted === true,
        notification: waiter.installed,
        timeoutMinutes,
        installed: waiter.installed,
        result: waiter.result,
      }
    } catch (error) {
      waiter.cancel()
      throw new Error(`向会话 ${sessionId} 投递失败：${error?.message ?? error}`)
    }
  }

  const runCommand = (command, args, cwd, timeout = 120_000) => {
    try {
      const stdout = execFileSync(command, args, {
        cwd,
        encoding: 'utf8',
        timeout,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      return { ok: true, stdout: String(stdout), stderr: '', status: 0 }
    } catch (error) {
      return {
        ok: false,
        stdout: String(error?.stdout ?? ''),
        stderr: String(error?.stderr ?? error?.message ?? ''),
        status: typeof error?.status === 'number' ? error.status : 1,
      }
    }
  }
  const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const findReleasePackage = (input) => {
    const registry = ctx.get?.('workspaceRegistry')
    let base = input
    if (registry?.list) {
      const matches = resolveProject(registry, input)
      if (matches.length > 0) base = workspaceDirectory(registry, matches[0]) ?? base
    }
    const direct = join(base, 'package.json')
    if (existsSync(direct)) {
      return {
        root: base,
        dir: base,
        pkg: JSON.parse(readFileSync(direct, 'utf8')),
      }
    }
    for (const group of ['containers', 'packages']) {
      const parent = join(base, group)
      if (!existsSync(parent)) continue
      for (const entry of readdirSync(parent, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const dir = join(parent, entry.name)
        const file = join(dir, 'package.json')
        if (existsSync(file)) {
          return { root: base, dir, pkg: JSON.parse(readFileSync(file, 'utf8')) }
        }
      }
    }
    throw new Error(`项目「${input}」下没有找到 package.json（已查根目录、containers/、packages/）`)
  }
  const releasePlanText = (plan) => releaseConfirmation(plan)

  const normalizeProject = (value) =>
    String(value ?? '')
      .trim()
      .replaceAll('\\', '/')
      .replace(/\/+$/, '')
      .toLowerCase()

  const resolveProject = (registry, input) => {
    const needle = normalizeProject(input)
    const workspaces = registry.list()
    const directoryOf = (workspace) => normalizeProject(workspaceDirectory(registry, workspace))
    const exact = workspaces.find(
      (workspace) => directoryOf(workspace) === needle || normalizeProject(workspace.title) === needle,
    )
    if (exact) return [exact]
    return workspaces.filter(
      (workspace) =>
        directoryOf(workspace).endsWith(`/${needle}`) ||
        directoryOf(workspace).includes(needle) ||
        normalizeProject(workspace.title).includes(needle),
    )
  }

  const listProjectCandidates = async (workspace, question, exclude, originSessionId) => {
    const registry = ctx.get?.('workspaceRegistry')
    const projectPath = workspaceDirectory(registry, workspace) ?? ''
    const query = ctx.get?.('sessionQuery')
    let records = []
    try {
      records = query?.listSessions ? await query.listSessions() : []
    } catch {
      records = []
    }
    const headerById = new Map(records.map((record) => [record.header.id, record.header]))
    const ids = [...(workspace.sessionIds ?? [])].filter(
      (id) => id !== originSessionId && !exclude.has(id),
    )
    let titleResults = []
    try {
      titleResults = query?.readTitleSnapshots ? await query.readTitleSnapshots(ids) : []
    } catch {
      titleResults = []
    }
    const titleById = new Map(
      titleResults
        .filter((result) => result.status === 'fulfilled')
        .map((result) => [result.sessionId, result.value?.title?.title]),
    )
    const liveIds = new Set((ctx.get?.('agents')?.list?.() ?? []).map((agent) => agent.id))
    const recentById = new Map()
    const lastActivityById = new Map()
    for (const id of ids.slice(0, 20)) {
      try {
        const surface = query?.readSurface ? await query.readSurface(id) : undefined
        const events = Array.isArray(surface?.events) ? surface.events.slice(-12) : []
        recentById.set(id, JSON.stringify(events).slice(0, 12_000))
        let lastActivity = 0
        for (const event of Array.isArray(surface?.events) ? surface.events : []) {
          const time = Number(event?.time)
          if (Number.isFinite(time) && time > lastActivity) lastActivity = time
        }
        lastActivityById.set(id, lastActivity)
      } catch {
        recentById.set(id, '')
        lastActivityById.set(id, 0)
      }
    }
    const candidates = ids
      .map((id) => {
        const header = headerById.get(id)
        if (header?.origin === 'subagent') return undefined
        const updatedAt = Math.max(
          Number(header?.createdAt ?? 0) || 0,
          lastActivityById.get(id) ?? 0,
        )
        return {
          id,
          title: titleById.get(id) ?? header?.cwd ?? id,
          preset: header?.agentPreset ?? '',
          running: liveIds.has(id),
          updatedAt,
          path: projectPath,
          recentText: recentById.get(id) ?? '',
        }
      })
      .filter(Boolean)
    const withProjectContext = candidates.filter((candidate) => candidate.preset !== 'personal-bot')
    const source = withProjectContext.length > 0 ? withProjectContext : candidates
    return rankCandidates(source, question).slice(0, 5)
  }

  add({
    name: 'personal_bot_space_create',
    description:
      '建立一个新事项（space）：一件委托工作的容器，含目标、项目目录和固定七节简报。任何任务都必须先归属到某个事项。',
    parameters: json(
      {
        name: string('事项名称，用户能看懂的名词短语'),
        goal: string('这件事要达成什么结果，写给用户看的完整目标'),
        projects: arrayOf(string('项目绝对路径'), '关联的工作目录（可多个）'),
        conventions: arrayOf(string('长期有效的规则，如技术栈、素材路线、红线'), '事项约定（可选）'),
      },
      ['name', 'goal'],
    ),
    run: async (args, exec) => {
      const spaceName = readText(args.name, 'name', { required: true, max: 120 })
      const goal = readText(args.goal, 'goal', { required: true, max: 2000 })
      const projects = readTextList(args.projects, 'projects', { maxItems: 10, itemMax: 500 }) ?? []
      const conventions = readTextList(args.conventions, 'conventions', { maxItems: 30, itemMax: 300 }) ?? []
      const space = await store.mutate(async (state) => {
        const created = createSpace(spaceName, goal, { projects, conventions: [] })
        state.spaces[created.id] = created
        if (state.version >= 2 && conventions.length) {
          // Conventions are ledger constraints; the brief is only their view.
          syncBriefSectionToLedger(state, created, 'conventions', conventions, { origin: 'user' })
        } else {
          created.brief.conventions = conventions
        }
        await store.writeBrief(created)
        return created
      })
      noteFocus(exec, space.id)
      return {
        text: `已建立事项「${space.name}」（${space.id}），修订 ${space.revision}。\n\n${formatSpaceDetail(space)}`,
        spaceId: space.id,
        revision: space.revision,
      }
    },
  })

  add({
    name: 'personal_bot_space_list',
    description:
      '列出事项及其最新进展，默认只看活跃事项。开始工作、判断归属、或上下文压缩后恢复状态时先调用它。',
    parameters: json({
      includeArchived: boolean('是否包含已归档事项，默认 false'),
      limit: integer('最多返回几项，1–50，默认 20'),
    }),
    run: async (args) => {
      const includeArchived = readBoolean(args.includeArchived, 'includeArchived') ?? false
      const limit = readInteger(args.limit, 'limit', { min: 1, max: 50 }) ?? 20
      const spaces = await store.mutate(async (state) => {
        const all = Object.values(state.spaces).filter((space) => includeArchived || space.status === 'active')
        for (const space of all) await store.syncSpaceEdits(space, state)
        return all.sort(sortByUpdated).slice(0, limit)
      })
      const text = spaces.length
        ? `事项（${spaces.length}）\n${spaces.map(formatSpaceSummary).join('\n')}`
        : '还没有事项。用 personal_bot_space_create 建立第一个。'
      return { text, count: spaces.length, spaces: spaces.map((space) => ({ id: space.id, name: space.name })) }
    },
  })

  add({
    name: 'personal_bot_space_get',
    description:
      '读取一个事项的完整七节简报、任务与最近核对记录。写简报前、冲突后、或用户手工改过简报文件后使用。',
    parameters: json(
      {
        spaceId: string('事项 ID，如 sp_1a2b3c4d5e'),
        taskLimit: integer('最多显示多少条任务，1–200，默认 20；看旧任务时调大'),
        sections: arrayOf(
          string('要读取的节', {
            enum: ['progress', 'suggestions', 'conventions', 'decisions', 'log', 'openQuestions', 'nextSteps', 'tasks', 'verifications'],
          }),
          '只返回这些节；省略返回完整七节 + 任务 + 核对',
        ),
        sinceRevision: integer('若事项修订仍等于该值，返回“无变化”'),
        verificationLimit: integer('最多显示多少条核对，1–20，默认 6'),
      },
      ['spaceId'],
    ),
    run: async (args, exec) => {
      const spaceId = readText(args.spaceId, 'spaceId', { required: true, max: 100 })
      const taskLimit = readInteger(args.taskLimit, 'taskLimit', { min: 1, max: 200 }) ?? 20
      const sinceRevision = readInteger(args.sinceRevision, 'sinceRevision', { min: 0 })
      const verificationLimit = readInteger(args.verificationLimit, 'verificationLimit', { min: 1, max: 20 }) ?? 6
      const space = await store.mutate(async (state) => {
        const found = requireSpace(state, spaceId)
        await store.syncSpaceEdits(found, state)
        return found
      })
      noteFocus(exec, space.id)
      if (Number.isInteger(sinceRevision) && space.revision === sinceRevision) {
        return { text: `无变化（修订 ${space.revision}）`, unchanged: true, revision: space.revision }
      }
      return {
        text: formatSpaceDetail(space, {
          taskLimit,
          verificationLimit,
          ...(Array.isArray(args.sections) && args.sections.length ? { sections: args.sections } : {}),
        }),
        revision: space.revision,
      }
    },
  })

  add({
    name: 'personal_bot_space_update',
    description:
      '更新事项简报。必须带当前 revision；冲突时不要盲目重试，先读最新简报合并，再带新版本重写。列表字段是整体替换。派任务、核对通过、用户推翻全局决策、任务关闭时都要刷新简报，且前两节必刷新。',
    parameters: json(
      {
        spaceId: string('事项 ID'),
        revision: integer('读取简报时拿到的 revision；用于并发控制'),
        name: string('事项名称（改名时填，整体替换）'),
        goal: string('事项目标（改写时填，整体替换）'),
        projects: arrayOf(string('项目绝对路径'), '关联工作目录（整体替换；派发时作为子 Agent 的 cwd）'),
        progress: string('最新进展：一句话 ≤30 字，写给用户看，禁止会话 ID、路径、内部工具名'),
        suggestions: arrayOf(
          string('推进建议，每条 ≤30 字，用户视角动宾短语；最多 2 条'),
          '推进建议（整体替换；任务运行中且用户无事可做时留空）',
        ),
        conventions: arrayOf(string('约定'), '长期有效的规则（整体替换）'),
        decisions: arrayOf(string('已定事项'), '用户拍板过、影响整个事项的决策（整体替换）'),
        log: arrayOf(
          {
            type: 'object',
            properties: {
              date: { type: 'string', description: 'YYYY-MM-DD，默认今天' },
              summary: { type: 'string', description: '一句结论' },
              reportPath: { type: 'string', description: '报告位置（可为空）' },
            },
            required: ['summary'],
            additionalProperties: false,
          },
          '进展流水（整体替换；合并压缩、过程细节蒸发时用）',
        ),
        openQuestions: arrayOf(
          {
            type: 'object',
            properties: {
              question: { type: 'string', description: '问题原文' },
              status: { type: 'string', enum: ['open', 'answered', 'shelved'] },
              askedCount: { type: 'integer', description: '已问过几次' },
              answer: { type: 'string', description: '用户答复（已答时填）' },
            },
            required: ['question'],
            additionalProperties: false,
          },
          '待定问题（整体替换）；每条标注问过几次',
        ),
        nextSteps: arrayOf(string('尚未派发的步骤'), '下一步（整体替换）'),
        appendLog: {
          type: 'object',
          properties: {
            date: { type: 'string', description: 'YYYY-MM-DD，默认今天' },
            summary: { type: 'string', description: '一句结论' },
            reportPath: { type: 'string', description: '报告位置（可为空）' },
          },
          required: ['summary'],
          additionalProperties: false,
        },
        status: string('active 或 archived', { enum: ['active', 'archived'] }),
      },
      ['spaceId', 'revision'],
    ),
    run: async (args, exec) => {
      const spaceId = readText(args.spaceId, 'spaceId', { required: true, max: 100 })
      const revision = readInteger(args.revision, 'revision', { required: true, min: 0 })
      const name = readText(args.name, 'name', { max: 120 })
      const goal = readText(args.goal, 'goal', { max: 2000 })
      const projects = readTextList(args.projects, 'projects', { maxItems: 10, itemMax: 500 })
      const progress = readText(args.progress, 'progress', { max: 30, allowEmpty: true })
      const suggestions = readTextList(args.suggestions, 'suggestions', { maxItems: 2, itemMax: 120 })
      const conventions = readTextList(args.conventions, 'conventions', { maxItems: 50, itemMax: 500 })
      const decisions = readTextList(args.decisions, 'decisions', { maxItems: 50, itemMax: 500 })
      const log = readLogEntries(args.log)
      const openQuestions = readQuestions(args.openQuestions)
      const nextSteps = readTextList(args.nextSteps, 'nextSteps', { maxItems: 50, itemMax: 500 })
      const status = readText(args.status, 'status', { max: 20 })
      if (status !== undefined && !['active', 'archived'].includes(status)) {
        throw argumentError('status', '必须是 active 或 archived')
      }
      if (name !== undefined && !name) throw argumentError('name', '不能为空')
      if (goal !== undefined && !goal) throw argumentError('goal', '不能为空')
      let appendLog
      if (args.appendLog !== undefined) {
        if (!args.appendLog || typeof args.appendLog !== 'object') throw argumentError('appendLog', '必须是对象')
        const summary = readText(args.appendLog.summary, 'appendLog.summary', { required: true, max: 500 })
        const date = args.appendLog.date ? readTimestamp(args.appendLog.date, 'appendLog.date') : today()
        appendLog = {
          date,
          summary,
          ...(readText(args.appendLog.reportPath, 'appendLog.reportPath', { max: 1000 })
            ? { reportPath: readText(args.appendLog.reportPath, 'appendLog.reportPath', { max: 1000 }) }
            : {}),
        }
      }

      const outcome = await store.mutate(async (state) => {
        const space = requireSpace(state, spaceId)
        await store.syncSpaceEdits(space, state)
        if (space.revision !== revision) return { conflict: true, space }
        if (name !== undefined) space.name = name
        if (goal !== undefined) space.goal = goal
        if (projects !== undefined) space.projects = projects
        if (progress !== undefined) space.brief.progress = progress
        if (suggestions !== undefined) space.brief.suggestions = suggestions
        let synced = null
        if (state.version >= 2) {
          const nextDecisions = decisions !== undefined ? decisions : null
          const nextConventions = conventions !== undefined ? conventions : null
          const decisionSync = nextDecisions
            ? syncBriefSectionToLedger(state, space, 'decisions', nextDecisions, { origin: 'user-edit' })
            : null
          const conventionSync = nextConventions
            ? syncBriefSectionToLedger(state, space, 'conventions', nextConventions, { origin: 'user-edit' })
            : null
          if (decisionSync || conventionSync) {
            const view = renderSpaceViews(state, space)
            synced = {
              decisions: view.decisions,
              conventions: view.conventions,
              added: (decisionSync?.added ?? 0) + (conventionSync?.added ?? 0),
              removed: (decisionSync?.removed ?? 0) + (conventionSync?.removed ?? 0),
            }
          }
        } else {
          if (conventions !== undefined) space.brief.conventions = conventions
          if (decisions !== undefined) space.brief.decisions = decisions
        }
        if (log !== undefined) space.brief.log = log
        if (openQuestions !== undefined) space.brief.openQuestions = openQuestions
        if (nextSteps !== undefined) space.brief.nextSteps = nextSteps
        if (appendLog) space.brief.log = [...space.brief.log, appendLog]
        if (status !== undefined) space.status = status
        space.revision += 1
        space.updatedAt = nowIso()
        renderSpaceViews(state, space)
        await store.writeBrief(space)
        return { conflict: false, space, synced }
      })

      noteFocus(exec, outcome.space.id)
      if (outcome.conflict) {
        return {
          text: `版本冲突：简报当前修订 ${outcome.space.revision}，你提交的是 ${revision}。简报可能被用户手工改过或由另一个会话更新。请以下面最新版为准合并改动，再带 revision=${outcome.space.revision} 重写。\n\n${formatSpaceDetail(outcome.space)}`,
          conflict: true,
          revision: outcome.space.revision,
        }
      }
      return {
        text: `已更新事项「${outcome.space.name}」，修订 ${revision} → ${outcome.space.revision}。${outcome.synced ? ` 决定/约定已同步到账本（新增 ${outcome.synced.added}，关闭 ${outcome.synced.removed}）。` : ''}`,
        revision: outcome.space.revision,
        conflict: false,
        ...(outcome.synced ? { synced: outcome.synced } : {}),
      }
    },
  })

  add({
    name: 'personal_bot_task_add',
    description:
      '把一次派发记录到事项下。标题用 2–6 词名词短语；描述是子 Agent 唯一的需求来源，必须自包含。派发成功后立即记录。',
    parameters: json(
      {
        spaceId: string('所属事项 ID'),
        title: string('任务标题：2–6 词名词短语，不含进度或句子'),
        description: string('自包含任务描述：做什么、为什么、谁用结果、已有决策、材料位置、完成标准'),
        doneWhen: arrayOf(string('用户能看见并可验证的结果'), '完成标准'),
        agentName: string('子 Agent 的激活名（subagent 工具返回的 name），用于 send_message 续派与接管'),
        sessionId: string('子 Agent 会话 ID；只有确实拿到时才填'),
        userWords: string('用户原话里的目标/约束/验收标准，接管与核对时对照用'),
        status: string('状态', { enum: TASK_STATUSES }),
      },
      ['spaceId', 'title', 'description'],
    ),
    run: async (args) => {
      const spaceId = readText(args.spaceId, 'spaceId', { required: true, max: 100 })
      const title = readText(args.title, 'title', { required: true, max: 120 })
      const description = readText(args.description, 'description', { required: true, max: 12000 })
      const doneWhen = readTextList(args.doneWhen, 'doneWhen') ?? []
      if (doneWhen.length === 0) {
        throw new Error('doneWhen 必填：写清用户能看见、能验证的完成结果；没有完成标准的任务不能派发。')
      }
      const agentName = readText(args.agentName, 'agentName', { max: 200 })
      const sessionId = readText(args.sessionId, 'sessionId', { max: 200 })
      const userWords = readText(args.userWords, 'userWords', { max: 4000 })
      const status = readKind(args.status, 'status', TASK_STATUSES) ?? 'queued'
      const task = await store.mutate(async (state) => {
        const space = requireSpace(state, spaceId)
        const at = nowIso()
        const created = {
          id: newId('tk'),
          title,
          description,
          doneWhen,
          status,
          ...(agentName ? { agentName } : {}),
          ...(sessionId ? { sessionId } : {}),
          ...(userWords ? { userWords } : {}),
          createdAt: at,
          updatedAt: at,
        }
        space.tasks.push(created)
        space.updatedAt = at
        return { task: created, space }
      })
      return {
        text: `已记录任务「${task.task.title}」（${task.task.id}）到事项「${task.space.name}」，状态 ${task.task.status}。`,
        taskId: task.task.id,
      }
    },
  })

  add({
    name: 'personal_bot_task_update',
    description:
      '更新任务状态或回传内容。续派一律发回原任务，不要为追加需求新开任务；只有原任务不可续、与原工作无关、或会话过长时才接管开新任务。',
    parameters: json(
      {
        taskId: string('任务 ID，如 tk_1a2b3c4d5e'),
        status: string('新状态', { enum: TASK_STATUSES }),
        agentName: string('子 Agent 激活名（续派或接管后更新）'),
        sessionId: string('子 Agent 会话 ID'),
        title: string('任务标题（需要改名时填）'),
        description: string('任务描述（追加需求或接管时更新）'),
        doneWhen: arrayOf(string('用户能看见并可验证的结果'), '完成标准（整体替换）'),
        report: string('任务回传结论（长文可截断，完整内容留在任务会话）'),
        note: string('补充备注'),
      },
      ['taskId'],
    ),
    run: async (args) => {
      const taskId = readText(args.taskId, 'taskId', { required: true, max: 100 })
      const status = readKind(args.status, 'status', TASK_STATUSES)
      const agentName = readText(args.agentName, 'agentName', { max: 200 })
      const sessionId = readText(args.sessionId, 'sessionId', { max: 200 })
      const title = readText(args.title, 'title', { max: 120 })
      const description = readText(args.description, 'description', { max: 12000 })
      const doneWhen = readTextList(args.doneWhen, 'doneWhen')
      const report = readText(args.report, 'report', { max: 4000 })
      const note = readText(args.note, 'note', { max: 2000 })
      const found = await store.mutate(async (state) => {
        for (const space of Object.values(state.spaces)) {
          const task = space.tasks.find((item) => item.id === taskId)
          if (!task) continue
          if (['completed', 'canceled', 'closed_verified'].includes(status)) {
            const openQuestions = (space.brief?.openQuestions ?? []).filter((item) => item.status === 'open')
            if (openQuestions.length > 0) {
              throw new Error(
                `不能带着 ${openQuestions.length} 个 open 待决问题关闭任务；先用 personal_bot_question_update 标 answered/shelved/expired，或继续等。`,
              )
            }
          }
          if (status !== undefined) task.status = status
          if (agentName !== undefined && agentName) task.agentName = agentName
          if (sessionId !== undefined && sessionId) task.sessionId = sessionId
          if (title !== undefined && title) task.title = title
          if (description !== undefined && description) task.description = description
          if (doneWhen !== undefined) task.doneWhen = doneWhen
          if (report !== undefined) task.report = report
          if (note !== undefined) task.note = note
          task.updatedAt = nowIso()
          space.updatedAt = task.updatedAt
          return { task, space }
        }
        throw new Error(`找不到任务 ${taskId}。先用 personal_bot_space_get 查看事项下的任务。`)
      })
      return {
        text: `已更新任务「${found.task.title}」（${found.task.id}）：${found.task.status}。事项「${found.space.name}」。`,
        taskId,
        status: found.task.status,
      }
    },
  })

﻿  const userMessagesOf = async (sessionId) => {
    const session = ctx.get?.('sessions')?.get?.(sessionId)
    let events = typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : null
    if (!Array.isArray(events)) {
      const query = ctx.get?.('sessionQuery')
      if (query && typeof query.readSession === 'function') {
        try {
          const snapshot = await query.readSession(sessionId)
          events = snapshot?.events ?? snapshot?.snapshotEvents ?? snapshot?.session?.events ?? null
        } catch {
          events = null
        }
      }
    }
    if (!Array.isArray(events)) return null
    const messages = []
    for (const event of events) {
      if (event?.type !== 'user/message') continue
      const kind = event.data?.source?.kind
      if (kind !== 'user' && kind !== undefined) continue
      const content = event.data?.content ?? event.data?.message?.content
      const text =
        typeof content === 'string'
          ? content
          : Array.isArray(content)
            ? content
                .filter((part) => part?.type === 'text')
                .map((part) => part.text)
                .join('\n')
            : ''
      messages.push({ id: String(event.data?.id ?? event.data?.message?.id ?? event.seq ?? ''), text })
    }
    return messages
  }

  add({
    name: 'personal_bot_ledger_add',
    description:
      '向跨事项账本追加一条长期记忆。必须带 sourceQuote（用户原话逐字片段）和 sourceConversation；correction/constraint 还要 evidenceRef。四类：correction 纠正（必须写 replaces 旧做法）、constraint 约束、open_question 待答问题、context_gap 待写决定。规则变更用 personal_bot_ledger_update 改写原条目，不要新增平行条目。',
    parameters: json(
      {
        kind: string('条目类型', { enum: ['correction', 'constraint', 'open_question', 'context_gap'] }),
        text: string('现行规则 / 问题原文 / 待写决定（≤200 字）'),
        sourceQuote: string('用户原话片段，必须逐字出现在对应会话的用户消息里（≤200 字）'),
        sourceConversation: string('该原话所在的会话 ID'),
        sourceMessageId: string('该原话所在的消息 ID（可得时填）'),
        evidenceRef: string('证据：对应消息 ID 或核对记录 ID（correction/constraint 必填）'),
        replaces: string('被否定的旧做法（旧字段，兼容保留）'),
        supersedes: arrayOf(string('被取代的条目 ID'), '被本条取代的账本条目 ID'),
        scope: string('适用范围：事项 ID、项目路径或 all'),
        expiresAt: string('过期时间 YYYY-MM-DD 或 ISO（限时约束）'),
        note: string('备注；open_question 可记问了什么'),
        askedCount: integer('open_question 已追问次数，默认 0'),
      },
      ['kind', 'text', 'sourceQuote', 'sourceConversation'],
    ),
    run: async (args) => {
      const kind = readKind(args.kind, 'kind', LEDGER_KINDS, { required: true })
      const text = readText(args.text, 'text', { required: true, max: 200 })
      const sourceQuote = readText(args.sourceQuote, 'sourceQuote', { required: true, max: 200 })
      const sourceConversation = readText(args.sourceConversation, 'sourceConversation', {
        required: true,
        max: 200,
      })
      const sourceMessageId = readText(args.sourceMessageId, 'sourceMessageId', { max: 200 })
      const evidenceRef = readText(args.evidenceRef, 'evidenceRef', { max: 200 })
      const replaces = readText(args.replaces, 'replaces', { max: 2000 })
      const scope = readText(args.scope, 'scope', { max: 500 })
      const expiresAt = readTimestamp(args.expiresAt, 'expiresAt')
      const note = readText(args.note, 'note', { max: 2000 })
      const askedCount = readInteger(args.askedCount, 'askedCount', { min: 0, max: 99 })
      if (expiresAt !== undefined && kind !== 'constraint') {
        throw argumentError('expiresAt', '只用于 constraint（限时约束）')
      }
      if ((kind === 'correction' || kind === 'constraint') && !evidenceRef) {
        throw new Error('correction/constraint 必须带 evidenceRef（对应消息 ID 或核对记录 ID）；没有证据的“规则”不能进账本。')
      }
      const messages = await userMessagesOf(sourceConversation)
      if (!messages || messages.length === 0) {
        throw new Error(
          `无法核对出处：读不到会话「${sourceConversation}」的用户消息。请把 sourceConversation 填成这条原话所在的会话 ID，并引用其中原文。`,
        )
      }
      const candidates = sourceMessageId ? messages.filter((message) => message.id === sourceMessageId) : messages
      if (candidates.length === 0) {
        throw new Error(`未在原文中找到该引用：会话「${sourceConversation}」里没有消息 ${sourceMessageId}。请引用原文片段，不要改写。`)
      }
      const quote = sourceQuote.trim()
      if (!candidates.some((message) => message.text.includes(quote))) {
        throw new Error(
          '未在原文中找到该引用：sourceQuote 必须逐字出现在对应会话的用户消息里（大小写、标点、空格敏感，只去掉首尾空白）。请引用原文片段，不要改写。',
        )
      }
      const supersedes = readTextList(args.supersedes, 'supersedes', { maxItems: 20, itemMax: 100 }) ?? []
      const snapshot = await store.read()
      let normalizedScope
      if (scope === undefined || scope === null || scope === '') {
        normalizedScope = undefined
      } else if (snapshot.spaces?.[scope]) {
        // Baseline accepted a bare space id; keep that call site working.
        normalizedScope = { type: 'space', id: scope }
      } else {
        normalizedScope = await resolveDecisionScope(snapshot, scope, { allowLabel: true })
      }
      const outcome = await store.mutate(async (state) => {
        const duplicate = findActiveDuplicate(state, { kind, scope: normalizedScope, text })
        if (duplicate) return { entry: duplicate, duplicate: true, superseded: [], ledgerRevision: state.ledgerRevision }
        const targets = supersedes.length ? resolveSupersedeTargets(state, supersedes) : []
        if (kind === 'correction' && targets.length === 0 && !replaces) {
          throw new Error('correction（纠正）必须 supersedes 一个现有条目，或填 replaces 记录被否定的旧做法。')
        }
        if (kind === 'correction' || kind === 'constraint') {
          const fromMessage = messages.some((message) => message.id === evidenceRef)
          const verificationExists = /^vr_/.test(evidenceRef)
            ? Object.values(state.spaces).some((space) =>
                (space.verifications ?? []).some((record) => record.id === evidenceRef),
              )
            : false
          if (!fromMessage && !verificationExists) {
            throw new Error('evidenceRef 必须是对应的用户消息 ID，或一条已存在的核对记录 ID（vr_…）。')
          }
        }
        const created = createLedgerEntry({
          kind,
          text,
          sourceQuote,
          sourceConversation,
          sourceMessageId,
          evidenceRef,
          replaces,
          scope: normalizedScope,
          expiresAt,
          note,
          askedCount,
          origin: 'user',
          supersedes: targets.map((target) => target.id),
        })
        const appended = appendLedgerEntry(state, created)
        if (appended.duplicate) {
          return { entry: appended.entry, duplicate: true, superseded: [], ledgerRevision: state.ledgerRevision }
        }
        for (const target of targets) {
          target.status = 'superseded'
          target.supersededBy = created.id
          target.updatedAt = nowIso()
          target.revision = (Number.isInteger(target.revision) ? target.revision : 1) + 1
        }
        renderSpaceViews(state, created.scope?.type === 'space' ? state.spaces[created.scope.id] : undefined)
        return {
          entry: appended.entry,
          duplicate: false,
          superseded: targets.map((target) => target.id),
          ledgerRevision: state.ledgerRevision,
        }
      })
      return {
        text: `已记入账本：\n${formatLedgerEntry(outcome.entry)}`,
        entryId: outcome.entry.id,
        superseded: outcome.superseded,
        ledgerRevision: outcome.ledgerRevision,
      }
    },
  })

  add({
    name: 'personal_bot_ledger_list',
    description:
      '查看账本。默认只列现行（active）条目；待答问题、约束、纠正按更新排序。上下文压缩后、数小时空档后、或开始新一轮前先读账本。',
    parameters: json({
      kind: string('只看某一类', { enum: LEDGER_KINDS }),
      status: string('只看某一状态', { enum: LEDGER_STATUSES }),
      scope: string('只看某个范围：all / space:<id> / project:<path>'),
      sinceRevision: integer('若账本修订仍等于该值，返回“无变化”'),
      includeCandidates: boolean('是否包含待确认候选，默认 false'),
      includeClosed: boolean('是否包含 7 天内关闭的条目，默认 false'),
      includeExpired: boolean('是否包含已过期的约束，默认 false'),
      limit: integer('最多返回几条，1–100，默认 40'),
    }),
    run: async (args) => {
      const kind = readKind(args.kind, 'kind', LEDGER_KINDS)
      const status = readKind(args.status, 'status', LEDGER_STATUSES)
      const includeClosed = readBoolean(args.includeClosed, 'includeClosed') ?? false
      const includeCandidates = readBoolean(args.includeCandidates, 'includeCandidates') ?? false
      const includeExpired = readBoolean(args.includeExpired, 'includeExpired') ?? false
      const limit = readInteger(args.limit, 'limit', { min: 1, max: 100 }) ?? 40
      const sinceRevision = readInteger(args.sinceRevision, 'sinceRevision', { min: 0 })
      const state = await store.read()
      if (Number.isInteger(sinceRevision) && Number.isInteger(state.ledgerRevision) && state.ledgerRevision === sinceRevision) {
        return { text: `无变化（修订 ${state.ledgerRevision}）`, unchanged: true, ledgerRevision: state.ledgerRevision }
      }
      const scopeFilter = args.scope ? scopeKeyOf(args.scope) : null
      const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
      const ledger = state.ledger
        .filter((entry) => (kind ? entry.kind === kind : true))
        .filter((entry) => (scopeFilter ? scopeKeyOf(entry.scope) === scopeFilter : true))
        .filter((entry) => {
          if (status) return entry.status === status
          if (entry.status === 'active') return true
          if (entry.status === 'candidate') return includeCandidates
          return includeClosed
        })
        .filter((entry) => includeExpired || entry.kind !== 'constraint' || !isExpired(entry))
        .filter((entry) => {
          if (entry.status === 'active' || status) return true
          const closed = Date.parse(entry.closedAt ?? entry.updatedAt ?? '')
          return !Number.isFinite(closed) || closed >= sevenDaysAgo
        })
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .slice(0, limit)
      if (!ledger.length) {
        return { text: '账本里没有符合条件的条目。' }
      }
      const groups = new Map()
      for (const entry of ledger) {
        if (!groups.has(entry.kind)) groups.set(entry.kind, [])
        groups.get(entry.kind).push(entry)
      }
      const text = [...groups.entries()]
        .map(([entryKind, entries]) => `## ${entryKind}（${entries.length}）\n${entries.map(formatLedgerEntry).join('\n')}`)
        .join('\n\n')
      return { text, entries: ledger.map((entry) => ({ id: entry.id, kind: entry.kind, status: entry.status })) }
    },
  })

  add({
    name: 'personal_bot_ledger_update',
    description:
      '改写一条账本条目（用于规则变更：写完整现行规则含例外）。整条失效请用 personal_bot_ledger_close。',
    parameters: json(
      {
        entryId: string('账本条目 ID，如 lg_1a2b3c4d5e'),
        text: string('新的完整表述'),
        replaces: string('被否定的旧做法'),
        scope: string('适用范围'),
        note: string('备注'),
        askedCount: integer('open_question 已追问次数'),
        expiresAt: string('过期时间 YYYY-MM-DD 或 ISO'),
        rationale: string('理由（可原地修改，≤500 字）'),
        evidenceRef: string('证据引用（可原地修改）'),
        status: string('active 或 shelved', { enum: ['active', 'shelved'] }),
      },
      ['entryId'],
    ),
    run: async (args) => {
      const entryId = readText(args.entryId, 'entryId', { required: true, max: 100 })
      const text = readText(args.text, 'text', { max: 4000 })
      if (text !== undefined && text.length > 200) {
        throw new Error('LEDGER_TEXT_INVALID: 账本正文不能超过 200 字；长说明请写在 note 或 rationale。')
      }
      const replaces = readText(args.replaces, 'replaces', { max: 2000 })
      const scope = readText(args.scope, 'scope', { max: 500 })
      const note = readText(args.note, 'note', { max: 2000 })
      const rationale = readText(args.rationale, 'rationale', { max: 500 })
      const evidenceRef = readText(args.evidenceRef, 'evidenceRef', { max: 200 })
      const askedCount = readInteger(args.askedCount, 'askedCount', { min: 0, max: 99 })
      const expiresAt = readTimestamp(args.expiresAt, 'expiresAt')
      const status = readKind(args.status, 'status', ['active', 'shelved'])
      const outcome = await store.mutate(async (state) => {
        const found = requireLedgerEntry(state, entryId)
        const nextReplaces = replaces !== undefined ? replaces : found.replaces
        const nextExpires = expiresAt !== undefined ? expiresAt : found.expiresAt
        if (found.kind === 'correction' && !nextReplaces) {
          throw new Error('correction 条目必须保留 replaces（被否定的旧做法）；要整条失效请用 personal_bot_ledger_close。')
        }
        if (nextExpires !== undefined && nextExpires !== '' && found.kind !== 'constraint') {
          throw new Error('expiresAt 只用于 constraint（限时约束）。')
        }
        if (text !== undefined && state.version >= 2 && text !== found.text) {
          // Text is immutable: a wording change is a new fact plus supersede.
          const created = createLedgerEntry({
            kind: found.kind,
            text,
            rationale: rationale ?? found.rationale,
            alternatives: found.alternatives,
            scope: found.scope,
            status: status ?? found.status,
            origin: 'user-edit',
            sourceConversation: found.sourceConversation,
            sourceMessageId: found.sourceMessageId,
            sourceQuote: found.sourceQuote,
            evidenceRef: evidenceRef ?? found.evidenceRef,
            evidenceNote: found.evidenceNote,
            replaces: nextReplaces,
            expiresAt: nextExpires,
            note: note ?? found.note,
            askedCount: askedCount ?? found.askedCount,
            supersedes: [found.id],
          })
          const appended = appendLedgerEntry(state, created)
          found.status = 'superseded'
          found.supersededBy = created.id
          found.updatedAt = nowIso()
          found.revision = (Number.isInteger(found.revision) ? found.revision : 1) + 1
          renderSpaceViews(state, created.scope?.type === 'space' ? state.spaces[created.scope.id] : undefined)
          return { entry: appended.entry, previous: found }
        }
        if (replaces !== undefined) found.replaces = replaces
        if (scope !== undefined) found.scope = normalizeScope(scope) ?? scope
        if (note !== undefined) found.note = note
        if (rationale !== undefined) found.rationale = rationale
        if (evidenceRef !== undefined) found.evidenceRef = evidenceRef
        if (askedCount !== undefined) found.askedCount = askedCount
        if (expiresAt !== undefined) found.expiresAt = expiresAt
        if (status !== undefined) found.status = status
        found.updatedAt = nowIso()
        found.revision = (Number.isInteger(found.revision) ? found.revision : 1) + 1
        renderSpaceViews(state, found.scope?.type === 'space' ? state.spaces[found.scope.id] : undefined)
        return { entry: found, previous: null }
      })
      return {
        text: `已更新账本条目：\n${formatLedgerEntry(outcome.entry)}${outcome.previous ? `\n（旧条目 ${outcome.previous.id} 已标记 superseded）` : ''}`,
        entryId: outcome.entry.id,
        ...(outcome.previous ? { superseded: outcome.previous.id } : {}),
      }
    },
  })

  add({
    name: 'personal_bot_ledger_close',
    description:
      '关闭一条账本条目并写原因（条目保留 7 天可查）。待答问题关闭时把用户答案写进 answer；用户说搁置也在这里记原因。',
    parameters: json(
      {
        entryId: string('账本条目 ID'),
        reason: string('关闭原因：已答 / 已搁置 / 已被新规则取代 / 不再适用'),
        answer: string('用户答复（待答问题关闭时填）'),
      },
      ['entryId', 'reason'],
    ),
    run: async (args) => {
      const entryId = readText(args.entryId, 'entryId', { required: true, max: 100 })
      const reason = readText(args.reason, 'reason', { required: true, max: 2000 })
      const answer = readText(args.answer, 'answer', { max: 4000 })
      const outcome = await store.mutate(async (state) => {
        const found = requireLedgerEntry(state, entryId)
        found.status = 'done'
        found.closeReason = reason
        if (answer !== undefined && answer) {
          found.note = [found.note, `用户答复：${answer}`].filter(Boolean).join('；')
        }
        found.closedAt = nowIso()
        found.updatedAt = found.closedAt
        found.revision = (Number.isInteger(found.revision) ? found.revision : 1) + 1
        const current = Number.isInteger(state.ledgerRevision) ? state.ledgerRevision : 0
        state.ledgerRevision = current + 1
        renderSpaceViews(state, found.scope?.type === 'space' ? state.spaces[found.scope.id] : undefined)
        return { entry: found, ledgerRevision: state.ledgerRevision }
      })
      return {
        text: `已关闭账本条目 ${outcome.entry.id}：${reason}`,
        entryId: outcome.entry.id,
        ledgerRevision: outcome.ledgerRevision,
      }
    },
  })

  add({
    name: 'personal_bot_verify_record',
    description:
      '记录一次独立核对的结论。verdict 四档：pass 通过 / pass_with_issues 通过但有遗留 / rework 发回返工 / unverified 未验证。核对对象是用户实际会看到和用到的东西，不是“文件存在”。',
    parameters: json(
      {
        spaceId: string('事项 ID'),
        taskId: string('被核对的任务 ID'),
        sessionId: string('任务会话 ID'),
        verdict: string('结论', { enum: ['pass', 'pass_with_issues', 'rework', 'unverified'] }),
        evidence: arrayOf(string('证据要点：读了什么、跑了什么、看到什么'), '核对证据'),
        outstandingIssues: arrayOf(string('不影响使用的剩余问题'), '遗留问题'),
        deliverables: arrayOf(
          {
            type: 'object',
            properties: {
              path: { type: 'string' },
              role: { type: 'string', enum: ['deliverable', 'evidence'] },
            },
            required: ['path'],
            additionalProperties: false,
          },
          '交付物与环境证据',
        ),
      },
      ['spaceId', 'verdict'],
    ),
    run: async (args) => {
      const spaceId = readText(args.spaceId, 'spaceId', { required: true, max: 100 })
      const taskId = readText(args.taskId, 'taskId', { max: 100 })
      const sessionId = readText(args.sessionId, 'sessionId', { max: 200 })
      const verdict = readKind(args.verdict, 'verdict', VERDICTS, { required: true })
      const evidence = readTextList(args.evidence, 'evidence', { maxItems: 30, itemMax: 1000 }) ?? []
      const outstandingIssues = readTextList(args.outstandingIssues, 'outstandingIssues', { maxItems: 30, itemMax: 1000 }) ?? []
      const deliverables = readDeliverables(args.deliverables) ?? []
      if (verdict !== 'unverified' && evidence.length === 0) {
        throw new Error('核对结论必须有证据：在 evidence 里写清读了什么、跑了什么、看到什么；确实核不动就用 verdict=unverified。')
      }
      if (verdict === 'rework' && outstandingIssues.length === 0) {
        throw new Error('返工必须说明差距：在 outstandingIssues 里写清缺失/错误/不可用的点。')
      }
      const result = await store.mutate(async (state) => {
        const space = requireSpace(state, spaceId)
        const record = createVerification({ verdict, taskId, sessionId, evidence, outstandingIssues, deliverables })
        space.verifications.push(record)
        if (space.verifications.length > 100) space.verifications = space.verifications.slice(-100)
        const task = taskId ? space.tasks.find((item) => item.id === taskId) : undefined
        if (task) {
          if (!['canceled', 'closed_takeover'].includes(task.status)) {
            if (verdict === 'pass' || verdict === 'pass_with_issues') {
              const openQuestions = (space.brief?.openQuestions ?? []).filter((item) => item.status === 'open')
              if (openQuestions.length > 0) {
                throw new Error(
                  `不能带着 ${openQuestions.length} 个 open 待决问题把任务提交验收；先处理问题或继续等。`,
                )
              }
              // 助手核对通过只代表“可以交给用户验收”，最终关闭必须由用户点击验收通过。
              task.status = 'review_ready'
            } else if (verdict === 'rework') {
              task.status = 'rework'
              task.reworkReason = outstandingIssues.join('；')
            }
          }
          task.verifiedAt = record.at
          task.updatedAt = record.at
        }
        space.updatedAt = record.at
        return { record, space, task }
      })
      const lines = [`已记录核对：${verdictLabel(verdict)} · 事项「${result.space.name}」`]
      if (result.task) lines.push(`任务：${result.task.title}（${result.task.id}）→ ${result.task.status}`)
      if (evidence.length) lines.push(`证据：${evidence.join('；')}`)
      if (outstandingIssues.length) lines.push(`遗留：${outstandingIssues.join('；')}`)
      if (deliverables.length) lines.push(`交付物：${deliverables.map((item) => `${item.path}（${item.role}）`).join('；')}`)
      return { text: lines.join('\n'), verificationId: result.record.id, verdict }
    },
  })

  add({
    name: 'personal_bot_verify_amend',
    description:
      '修正一条已有核对记录：结论改了、证据补了、或交付物角色标错时用。不要删除重记，保留核对历史。',
    parameters: json(
      {
        verificationId: string('核对记录 ID，如 vr_1a2b3c4d5e'),
        verdict: string('新的结论', { enum: VERDICTS }),
        evidence: arrayOf(string('证据要点'), '核对证据（整体替换）'),
        outstandingIssues: arrayOf(string('不影响使用的剩余问题'), '遗留问题（整体替换）'),
        deliverables: arrayOf(
          {
            type: 'object',
            properties: {
              path: { type: 'string' },
              role: { type: 'string', enum: ['deliverable', 'evidence'] },
            },
            required: ['path'],
            additionalProperties: false,
          },
          '交付物与环境证据（整体替换）',
        ),
      },
      ['verificationId'],
    ),
    run: async (args) => {
      const verificationId = readText(args.verificationId, 'verificationId', { required: true, max: 100 })
      const verdict = readKind(args.verdict, 'verdict', VERDICTS)
      const evidence = readTextList(args.evidence, 'evidence', { maxItems: 30, itemMax: 1000 })
      const outstandingIssues = readTextList(args.outstandingIssues, 'outstandingIssues', { maxItems: 30, itemMax: 1000 })
      const deliverables = readDeliverables(args.deliverables)
      const result = await store.mutate(async (state) => {
        for (const space of Object.values(state.spaces)) {
          const record = space.verifications.find((item) => item.id === verificationId)
          if (!record) continue
          const nextVerdict = verdict ?? record.verdict
          const nextEvidence = evidence ?? record.evidence
          if (nextVerdict !== 'unverified' && nextEvidence.length === 0) {
            throw new Error('核对结论必须有证据：在 evidence 里写清读了什么、跑了什么、看到什么；确实核不动就用 verdict=unverified。')
          }
          if (verdict !== undefined) record.verdict = verdict
          if (evidence !== undefined) record.evidence = evidence
          if (outstandingIssues !== undefined) record.outstandingIssues = outstandingIssues
          if (deliverables !== undefined) record.deliverables = deliverables
          record.amendedAt = nowIso()
          space.updatedAt = record.amendedAt
          return { record, space }
        }
        throw new Error(`找不到核对记录 ${verificationId}。先用 personal_bot_verify_list 查看。`)
      })
      return {
        text: `已修正核对 ${result.record.id}：${verdictLabel(result.record.verdict)} · 事项「${result.space.name}」`,
        verificationId: result.record.id,
        verdict: result.record.verdict,
      }
    },
  })

  add({
    name: 'personal_bot_verify_list',
    description: '查看一个事项的最近核对记录，确认哪些任务已核对、哪些还缺证据。',
    parameters: json(
      {
        spaceId: string('事项 ID'),
        since: string('只看该 ISO 时间之后的核对记录'),
        verdict: string('只看某一结论', { enum: VERDICTS }),
        limit: integer('最多返回几条，1–20，默认 8'),
      },
      ['spaceId'],
    ),
    run: async (args) => {
      const spaceId = readText(args.spaceId, 'spaceId', { required: true, max: 100 })
      const limit = readInteger(args.limit, 'limit', { min: 1, max: 20 }) ?? 8
      const since = readTimestamp(args.since, 'since')
      const verdict = readKind(args.verdict, 'verdict', VERDICTS)
      const space = await store.mutate(async (state) => {
        const found = requireSpace(state, spaceId)
        await store.syncSpaceEdits(found, state)
        return found
      })
      const sinceTime = since ? Date.parse(since) : NaN
      let records = space.verifications
        .filter((record) => (verdict ? record.verdict === verdict : true))
        .filter((record) => {
          if (!Number.isFinite(sinceTime)) return true
          const at = Date.parse(record.at ?? '')
          return Number.isFinite(at) && at >= sinceTime
        })
        .slice(-limit)
        .reverse()
      if (!records.length) return { text: `事项「${space.name}」还没有核对记录。` }
      const lines = records.map((record) => {
        const task = record.taskId ? space.tasks.find((item) => item.id === record.taskId) : undefined
        const head = `- ${verdictLabel(record.verdict)} · ${record.at} · ${record.id}${task ? ` · ${task.title}（${task.id}）` : ''}`
        const tail = []
        if (record.evidence?.length) tail.push(`  证据：${record.evidence.join('；')}`)
        if (record.outstandingIssues?.length) tail.push(`  遗留：${record.outstandingIssues.join('；')}`)
        if (record.deliverables?.length) {
          tail.push(`  交付物：${record.deliverables.map((item) => `${item.path}（${item.role}）`).join('；')}`)
        }
        return [head, ...tail].join('\n')
      })
      return {
        text: `## ${space.name} 最近核对（${records.length}）\n${lines.join('\n')}`,
        count: records.length,
        refs: records.map((record) => record.id),
      }
    },
  })

  add({
    name: 'personal_bot_session_send',
    description:
      '向已经存在的 DSH 会话投递一段消息，让它接着工作；不会新建会话。sessionId 从 personal_bot_dsh_inventory 的会话列表获取。默认 queue（追加到当前轮之后）；目标空闲则立即开始。目标这一轮结束后会自动把最终结论通知回本对话；回执是内部消息（source kind personal-bot/notification），用户聊天界面不显示，只有协调者的正式回复可见；正常完成、失败、超时仍在运行都会通知，超时通知不代表成功。',
    parameters: json(
      {
        sessionId: string('目标会话 ID（personal_bot_dsh_inventory 列出）'),
        text: string('要投递的消息正文，作为用户消息追加到目标会话'),
        mode: string('投递方式：queue 追加（默认）或 steer 打断当前轮', { enum: ['queue', 'steer'] }),
        timeoutMinutes: integer('多久没结束就发“仍在运行”通知，默认 15，范围 1–240'),
      },
      ['sessionId', 'text'],
    ),
    run: async (args, exec) => {
      const sessionId = readText(args.sessionId, 'sessionId', { required: true, max: 200 })
      const text = readText(args.text, 'text', { required: true, max: 12000 })
      const mode = readKind(args.mode, 'mode', ['queue', 'steer']) ?? 'queue'
      const timeoutMinutes = readInteger(args.timeoutMinutes, 'timeoutMinutes', { min: 1, max: 240 }) ?? 15
      const outcome = await dispatchToSession({
        sessionId,
        text,
        mode,
        timeoutMinutes,
        exec,
      })
      return {
        text: outcome.notification
          ? `已向会话 ${sessionId} 投递消息（${mode}），目标会话会继续执行。\n\n目标这一轮结束后，本对话会自动收到通知：正常完成带最终结论，失败带原因，超过 ${timeoutMinutes} 分钟未结束会先收到“仍在运行”。不需要轮询。`
          : `已向会话 ${sessionId} 投递消息（${mode}），目标会话会继续执行。\n\n注意：当前进程没有安装跨会话通知监听，本次不会自动回传结果；请用 personal_bot_dsh_inventory 查看状态。`,
        sessionId,
        mode,
        accepted: outcome.accepted,
        notification: outcome.notification,
      }
    },
  })

  add({
    name: 'personal_bot_ask_project',
    description:
      '按项目路径或名称定位最可能掌握上下文的已有会话，把用户的问题投给它；协调者只负责路由、转达和判断，不自己扫项目文件回答进展。候选按标题+最近消息+工作区路径的关键词相关性排序，活跃度只作同分次序；自动最多试 3 条，拒绝/空答/答非所问会重按相关性换下一条，最后给出已问会话与各自回答。excludeSessionIds 仍可用于手动跳过。',
    parameters: json(
      {
        project: string('项目路径或工作区名称，例如 D:\\work\\app 或 game-project'),
        question: string('要问该项目会话的问题，原样转达用户关心的内容'),
        excludeSessionIds: arrayOf(
          string('已经问过且无法回答的会话 ID'),
          '排除这些会话，换下一条候选择',
        ),
        timeoutMinutes: integer('等待目标回答的超时，默认 15，范围 1–240'),
      },
      ['project', 'question'],
    ),
    run: async (args, exec) => {
      const project = readText(args.project, 'project', { required: true, max: 500 })
      const question = readText(args.question, 'question', { required: true, max: 4000 })
      const excluded = new Set(readTextList(args.excludeSessionIds, 'excludeSessionIds', { maxItems: 20 }) ?? [])
      const timeoutMinutes = readInteger(args.timeoutMinutes, 'timeoutMinutes', { min: 1, max: 240 }) ?? 15
      const registry = ctx.get?.('workspaceRegistry')
      if (!registry || typeof registry.list !== 'function') {
        throw new Error('当前 DSH 进程没有 workspaceRegistry，无法按项目定位会话。')
      }
      const matches = resolveProject(registry, project)
      if (matches.length === 0) {
        return {
          text: `没有找到项目「${project}」。当前可用项目：${registry
            .list()
            .map((workspace) => workspace.title)
            .join('、')}。请给出更准确的路径或名称。`,
          found: false,
        }
      }
      const workspace = matches[0]
      const projectPath = workspaceDirectory(registry, workspace)
      const projectPathLabel = projectPath ?? '未知目录'
      const candidates = await listProjectCandidates(
        workspace,
        question,
        excluded,
        exec?.agent?.session?.id ?? exec?.agent?.id,
      )
      if (candidates.length === 0) {
        return {
          text: `项目「${workspace.title}」（${projectPathLabel}）下没有可提问的已有会话；我不能替它回答进展，请让用户指定一条会话或先在该项目开一个会话。`,
          found: false,
          workspace: workspace.title,
        }
      }
      const promptFor = (candidate) =>
        `用户想了解「${workspace.title}」的进展，问：${question}\n\n请只根据你手头已有的项目上下文回答；如果不知道，请直接说“不知道”，不要编造，也不要执行与回答无关的写操作。`
      const alternatives = candidates
        .slice(1)
        .map(
          (candidate) =>
            `${candidate.title}（${candidate.id}${candidate.running ? '，运行中' : ''}；${candidate.reasons.join('，') || '无命中关键词'}）`,
        )
        .join('、')
      const attempts = []
      const maxAttempts = Math.min(3, candidates.length)
      for (let index = 0; index < maxAttempts; index += 1) {
        const candidate = candidates[index]
        const outcome = await dispatchToSession({
          sessionId: candidate.id,
          text: promptFor(candidate),
          mode: 'queue',
          timeoutMinutes,
          exec,
          silent: true,
        })
        if (!outcome.installed) {
          return {
            text: [
              `已定位项目「${workspace.title}」（${projectPathLabel}），选择相关性最高的会话「${candidate.title}」（${candidate.id}）。`,
              `选择理由：${candidate.reasons.join('；') || '无关键词命中，按活跃度排序'}。`,
              `已把问题投递给它；注意当前进程没有启用跨会话通知监听，无法自动判断回答质量或重试。`,
              alternatives ? `备选会话：${alternatives}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
            found: true,
            workspace: workspace.title,
            sessionId: candidate.id,
            title: candidate.title,
            accepted: outcome.accepted,
            notification: false,
            reasoning: candidate.reasons,
            alternatives: candidates.slice(1),
          }
        }
        const result = await outcome.result
        const conclusion = String(result?.conclusion ?? '').trim()
        const unhelpful = result?.kind !== 'completed' || isUnhelpfulAnswer(conclusion, question)
        attempts.push({
          sessionId: candidate.id,
          title: candidate.title,
          answer: conclusion,
          kind: result?.kind ?? 'unknown',
          unhelpful,
          score: candidate.score,
          matchedKeywords: candidate.matchedKeywords,
          reasons: candidate.reasons,
        })
        if (!unhelpful) {
          return {
            text: [
              `已定位项目「${workspace.title}」（${projectPathLabel}），选择并验证了会话「${candidate.title}」（${candidate.id}）。`,
              `选择理由：${candidate.reasons.join('；') || '无关键词命中，按活跃度排序'}。`,
              `回答：${conclusion}`,
              attempts.length > 1 ? `自动重试记录：\n${formatAttempts(attempts)}` : '',
              alternatives ? `备选会话：${alternatives}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
            found: true,
            workspace: workspace.title,
            sessionId: candidate.id,
            title: candidate.title,
            accepted: outcome.accepted,
            notification: true,
            answer: conclusion,
            attempts,
            reasoning: candidate.reasons,
            alternatives: candidates.slice(index + 1),
          }
        }
        // Re-rank the remaining sessions by the same question + the failed
        // answer's terms, so the next pick is not just the next list item.
        candidates.splice(index + 1, candidates.length, ...rankCandidates(
          candidates.slice(index + 1),
          `${question} ${conclusion}`.slice(0, 2000),
        ))
      }
      return {
        text: [
          `项目「${workspace.title}」（${projectPathLabel}）没有能回答的会话。`,
          `已自动问过 ${attempts.length} 条，均答非所问、拒绝或超时：`,
          formatAttempts(attempts),
          alternatives ? `其余候选：${alternatives}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        found: false,
        workspace: workspace.title,
        attempts,
        triedSessionIds: attempts.map((attempt) => attempt.sessionId),
      }
    },
  })

  add({
    name: 'personal_bot_release_check',
    description:
      '发布前只读检查：定位项目包，读取 package name/version/CHANGELOG，检查 npm registry、npm 登录（npm whoami）、包名/版本是否已被占用、git 工作区/上游/标签/远端。不登录、不发布、不修改任何文件。返回明确的下一步和确认串；任何 tag/push/publish/release 都必须用户当下确认。',
    parameters: json({
      project: string('项目路径或工作区名称，例如 D:\\Workspace\\dsh-projdict-wp'),
    }, ['project']),
    run: async (args) => {
      const project = readText(args.project, 'project', { required: true, max: 1000 })
      const found = findReleasePackage(project)
      const name = String(found.pkg.name ?? '')
      const version = String(found.pkg.version ?? '')
      if (!name || !version) throw new Error(`package.json 缺少 name 或 version：${join(found.dir, 'package.json')}`)
      const registryResult = runCommand(npmCommand, ['config', 'get', 'registry'], found.dir)
      const registry = registryResult.stdout.trim() || 'https://registry.npmjs.org/'
      const who = runCommand(npmCommand, ['whoami'], found.dir, 30_000)
      const view = runCommand(npmCommand, ['view', name, 'version'], found.dir, 30_000)
      const versionView = runCommand(npmCommand, ['view', `${name}@${version}`, 'version'], found.dir, 30_000)
      const nameAvailable = !view.ok && /E404|404/i.test(`${view.stdout}\n${view.stderr}`)
      const versionAvailable = !versionView.ok && /E404|404/i.test(`${versionView.stdout}\n${versionView.stderr}`)
      const gitStatus = runCommand('git', ['status', '--porcelain'], found.dir)
      const ahead = runCommand('git', ['rev-list', '--count', '@{u}..'], found.dir)
      const behind = runCommand('git', ['rev-list', '--count', '..@{u}'], found.dir)
      const tags = runCommand('git', ['tag', '--list'], found.dir)
      const remote = runCommand('git', ['remote', 'get-url', 'origin'], found.dir)
      const changelog =
        [join(found.dir, 'CHANGELOG.md'), join(found.root, 'CHANGELOG.md')].find((file) => existsSync(file)) ?? null
      const clean = gitStatus.ok && gitStatus.stdout.trim() === ''
      const loggedIn = who.ok
      const registryIsNpm = registry.replace(/\/+$/, '') === 'https://registry.npmjs.org'
      const repo = String(found.pkg.repository?.url ?? remote.stdout.trim() ?? '')
      const planToken = randomUUID()
      const plan = {
        token: planToken,
        dir: found.dir,
        name,
        version,
        registry: registry.replace(/\/+$/, ''),
        repo,
        createdAt: Date.now(),
        expiresAt: Date.now() + 20 * 60_000,
      }
      releasePlans.set(planToken, plan)
      const next = []
      if (!loggedIn) {
        next.push('npm 未登录。请在终端执行 `npm login`，或把 Access Token 写入 `~/.npmrc`（`//registry.npmjs.org/:_authToken=...`）；不要把 token 发给我，也不要让我代输。')
      }
      if (!registryIsNpm) {
        next.push(`当前 registry 不是 npm 官方源（${registry}）。镜像/私服是 403 的常见原因；请先确认是否应执行 \`npm config set registry https://registry.npmjs.org/\`。我不会自动改。`)
      }
      if (!clean) next.push('git 工作区不干净；先提交或处理改动，再发布。')
      if (Number(ahead.stdout.trim() || 0) > 0) next.push(`本地领先远端 ${String(ahead.stdout.trim())} 个提交；先 push 或确认要发布的提交。`)
      if (Number(behind.stdout.trim() || 0) > 0) next.push(`本地落后远端 ${String(behind.stdout.trim())} 个提交；先 pull/rebase。`)
      if (!changelog) next.push('未找到 CHANGELOG.md；发布前补一份变更记录（至少写本版本）。')
      if (!versionAvailable) next.push(`npm 上已存在 ${name}@${version}；先提升版本并更新 CHANGELOG。`)
      const canApply = loggedIn && versionAvailable && clean && registryIsNpm
      const text = [
        `## 发布检查：${name}@${version}`,
        '',
        `- 包目录：${found.dir}`,
        `- registry：${registry}`,
        `- npm 登录：${loggedIn ? `已登录（${who.stdout.trim()}）` : '未登录（npm whoami 返回 ENEEDAUTH）'}`,
        `- 包名：${nameAvailable ? '可用（npm view 404）' : `已存在（最新 ${view.stdout.trim() || 'unknown'}）`}`,
        `- 本版本：${versionAvailable ? '未被占用' : '已存在，需升版本'}`,
        `- git：${clean ? '工作区干净' : '有未提交改动'}；领先 ${ahead.stdout.trim() || '?'} / 落后 ${behind.stdout.trim() || '?'}`,
        `- tags：${tags.stdout.trim() || '无'}`,
        `- 仓库：${repo || '无'}`,
        `- CHANGELOG：${changelog ?? '未找到'}`,
        '',
        canApply ? '检查通过，可以进入发布确认。' : '暂不能自动发布，先处理下列事项：',
        ...next.map((line) => `- ${line}`),
        '',
        `确认串（只有在用户明确同意后才能用于发布）：${releaseConfirmation(plan)}`,
        `planToken：${planToken}`,
      ].join('\n')
      return { text, planToken, name, version, registry, repo, loggedIn, nameAvailable, versionAvailable, clean, canApply }
    },
  })

  add({
    name: 'personal_bot_release_apply',
    description:
      '在用户明确同意后执行不可逆发布：构建、git tag/push、npm publish、GitHub release，并在结束后验证 npm view、远端 tag 与 GitHub release。必须带 release_check 返回的 planToken 和完全一致的确认串；未登录/registry 镜像/工作区不干净会拒绝执行，不会代做 npm login 或读取 token。',
    parameters: json(
      {
        planToken: string('release_check 返回的 planToken'),
        confirmation: string('用户确认的完整串：PUBLISH <name>@<version> -> <registry>'),
        confirmed: boolean('必须为 true，表示用户当下明确同意发布'),
      },
      ['planToken', 'confirmation', 'confirmed'],
    ),
    run: async (args) => {
      const token = readText(args.planToken, 'planToken', { required: true, max: 100 })
      const confirmation = readText(args.confirmation, 'confirmation', { required: true, max: 500 })
      const confirmed = readBoolean(args.confirmed, 'confirmed')
      if (confirmed !== true) throw new Error('发布被拒绝：必须由用户当下明确确认（confirmed=true）。')
      const plan = releasePlans.get(token)
      if (!plan) throw new Error('planToken 无效或已使用；请重新执行 release_check。')
      if (Date.now() > plan.expiresAt) {
        releasePlans.delete(token)
        throw new Error('发布计划已过期；请重新执行 release_check。')
      }
      if (!validateReleaseConfirmation(plan, confirmation)) {
        throw new Error(`确认串不匹配。必须精确为：${releaseConfirmation(plan)}`)
      }
      const file = join(plan.dir, 'package.json')
      const pkg = JSON.parse(readFileSync(file, 'utf8'))
      if (String(pkg.name) !== plan.name || String(pkg.version) !== plan.version) {
        throw new Error('package.json 的 name/version 已变化；请重新检查。')
      }
      const who = runCommand(npmCommand, ['whoami'], plan.dir, 30_000)
      if (!who.ok) {
        return {
          text: `拒绝发布：npm 仍未登录。\n\n请在终端执行 npm login，或把 Access Token 写入 ~/.npmrc。\n${classifyReleaseFailure(`${who.stdout}\n${who.stderr}`)}`,
          ok: false,
        }
      }
      const registryNow = runCommand(npmCommand, ['config', 'get', 'registry'], plan.dir).stdout.trim().replace(/\/+$/, '')
      if (registryNow !== plan.registry) {
        throw new Error(`registry 已变化：计划是 ${plan.registry}，当前是 ${registryNow}；请重新检查。`)
      }
      if (registryNow !== 'https://registry.npmjs.org') {
        throw new Error(`拒绝发布到非 npm 官方 registry：${registryNow}。请先确认并修正 registry。`)
      }
      const gitStatus = runCommand('git', ['status', '--porcelain'], plan.dir)
      if (!gitStatus.ok || gitStatus.stdout.trim()) throw new Error('git 工作区不干净，拒绝发布。')
      const tag = `v${plan.version}`
      const existingTag = runCommand('git', ['tag', '--list', tag], plan.dir)
      if (existingTag.stdout.trim()) throw new Error(`tag ${tag} 已存在，拒绝覆盖。`)
      const steps = []
      const fail = (title, result) => ({
        text: `发布中止：${title}\n\n${classifyReleaseFailure(`${result.stdout}\n${result.stderr}`)}`,
        ok: false,
        steps,
      })
      releasePlans.delete(token)
      if (pkg.scripts?.build) {
        const build = runCommand(npmCommand, ['run', 'build'], plan.dir, 300_000)
        if (!build.ok) return fail('构建失败', build)
        steps.push('构建通过')
      }
      const tagResult = runCommand('git', ['tag', tag], plan.dir)
      if (!tagResult.ok) return fail(`创建 tag ${tag} 失败`, tagResult)
      steps.push(`tag ${tag}`)
      const pushHead = runCommand('git', ['push', 'origin', 'HEAD'], plan.dir, 180_000)
      if (!pushHead.ok) return fail('push 分支失败', pushHead)
      steps.push('push HEAD')
      const pushTag = runCommand('git', ['push', 'origin', tag], plan.dir, 180_000)
      if (!pushTag.ok) return fail(`push tag ${tag} 失败`, pushTag)
      steps.push(`push ${tag}`)
      const publish = runCommand(npmCommand, ['publish', '--access', 'public'], plan.dir, 300_000)
      if (!publish.ok) return fail('npm publish 失败', publish)
      steps.push('npm publish')
      let release = { ok: false, stdout: '', stderr: 'gh unavailable' }
      try {
        release = runCommand(
          'gh',
          ['release', 'create', tag, '--title', tag, '--notes', `Release ${tag}`],
          plan.dir,
          120_000,
        )
      } catch {
        /* reported below */
      }
      if (release.ok) steps.push('GitHub release')
      const verifyVersion = runCommand(npmCommand, ['view', `${plan.name}@${plan.version}`, 'version'], plan.dir, 30_000)
      const verifyTag = runCommand('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`], plan.dir, 60_000)
      let verifyRelease = { ok: false, stdout: '', stderr: '' }
      try {
        verifyRelease = runCommand('gh', ['release', 'view', tag, '--json', 'tagName,url'], plan.dir, 60_000)
      } catch {
        /* optional */
      }
      return {
        text: [
          `发布完成：${plan.name}@${plan.version}`,
          `- 构建/tag/push/publish：${steps.join('、')}`,
          `- npm 验证：${verifyVersion.ok ? `已查到 ${plan.name}@${plan.version}` : '未查到，需检查'}`,
          `- 远端 tag：${verifyTag.ok && verifyTag.stdout.trim() ? '已存在' : '未确认'}`,
          `- GitHub release：${verifyRelease.ok ? verifyRelease.stdout.trim() : '未创建/未确认'}`,
          release.ok ? '' : `- GitHub release 失败：${release.stderr.trim().slice(-500)}`,
        ]
          .filter(Boolean)
          .join('\n'),
        ok: verifyVersion.ok,
        steps,
      }
    },
  })

  add({
    name: 'personal_bot_create_session',
    description:
      '在指定工作区/项目下新建一条可见会话（与用户手动点“新会话”同形态，会出现在左侧列表、可点开/插话/监督），并把首条任务发给它。用于需要用户看得见的项目工作；一次性重活可用 subagent。返回新会话 sessionId，后续可用 personal_bot_session_send 继续追踪。',
    parameters: json(
      {
        project: string('项目路径或工作区名称，例如 D:\\Workspace\\app 或 game-project'),
        task: string('首条任务文本，作为新会话的第一条用户消息'),
        agentPreset: string('可选预设，默认 standard；可填 standard/minimal/cordis/ptc，不要用 personal-bot'),
        timeoutMinutes: integer('等待首条任务完成的超时，默认 15，范围 1–240'),
      },
      ['project', 'task'],
    ),
    run: async (args, exec) => {
      const project = readText(args.project, 'project', { required: true, max: 1000 })
      const task = readText(args.task, 'task', { required: true, max: 12000 })
      const requestedPreset = readText(args.agentPreset, 'agentPreset', { max: 100 }) || 'standard'
      if (requestedPreset === 'personal-bot') {
        throw new Error('不要用 personal-bot 预设创建项目工作会话；请用 standard/minimal/cordis/ptc。')
      }
      const timeoutMinutes = readInteger(args.timeoutMinutes, 'timeoutMinutes', { min: 1, max: 240 }) ?? 15
      const originSessionId = exec?.agent?.session?.id ?? exec?.agent?.id
      if (!originSessionId) throw new Error('无法确定发起会话，不能登记完成通知。')
      const registry = ctx.get?.('workspaceRegistry')
      if (!registry || typeof registry.list !== 'function') {
        throw new Error('当前 DSH 进程没有 workspaceRegistry，无法定位项目。')
      }
      const matches = resolveProject(registry, project)
      if (matches.length === 0) {
        return { text: `没有找到项目「${project}」，未创建会话。`, created: false }
      }
      const workspace = matches[0]
      const workspaceId = workspaceIdOf(workspace)
      if (!workspaceId) {
        throw new Error(`项目「${workspace.title}」没有可用的 Host workspace id，拒绝创建会话。`)
      }
      const projectPath = workspaceDirectory(registry, workspace)
      if (!projectPath) {
        throw new Error(`项目「${workspace.title}」无法从 Host 工作区环境解析主目录，拒绝创建会话。`)
      }
      try {
        const stat = statSync(projectPath)
        if (!stat.isDirectory()) throw new Error('路径不是目录')
        accessSync(projectPath, fsConstants.W_OK)
      } catch (error) {
        throw new Error(`目标项目目录不可用：${projectPath}（${String(error?.message ?? error)}）`)
      }
      const controller = ctx.get?.('sessionController')
      if (!controller || typeof controller.create !== 'function' || typeof controller.prompt !== 'function') {
        throw new Error('当前 DSH 进程没有可用的 sessionController.create/prompt。')
      }
      const created = await controller.create({
        workspaceId,
        agentPreset: requestedPreset,
      })
      const sessionId = created?.sessionId
      if (!sessionId) throw new Error('创建会话失败：没有返回 sessionId。')
      const normalizePath = (value) =>
        String(value ?? '')
          .trim()
          .replaceAll('/', '\\')
          .replace(/\\+$/, '')
          .toLowerCase()
      let actualPath = null
      let readbackError = null
      try {
        const query = ctx.get?.('sessionQuery')
        if (!query || typeof query.readSession !== 'function') {
          readbackError = '当前 Host 没有 sessionQuery.readSession，无法回读会话工作区'
        } else {
          const snapshot = await query.readSession(sessionId)
          actualPath = snapshot?.session?.cwd ?? null
        }
      } catch (error) {
        readbackError = String(error?.message ?? error)
      }
      if (readbackError || !actualPath || normalizePath(actualPath) !== normalizePath(projectPath)) {
        return {
          text: [
            `已创建会话 ${sessionId}，但回读到的 cwd 是「${actualPath ?? '未知'}」`,
            `而不是请求的项目路径「${projectPath}」。`,
            readbackError ? `回读失败：${readbackError}` : '会话已存在，但可能没有落到目标工作区。',
            '可处理：在左侧确认该会话实际所在工作区；不要把它当成目标项目的会话继续派活，必要时归档/删除后重试。',
          ].join('\n'),
          created: true,
          sessionId,
          workspace: workspace.title,
          taskSent: false,
          workspaceMismatch: true,
          actualPath,
        }
      }
      const waiter = waitForSessionEnd(ctx, {
        targetSessionId: sessionId,
        originSessionId,
        timeoutMs: timeoutMinutes * 60_000,
      })
      try {
        await controller.prompt(
          {
            requestId: randomUUID(),
            sessionId,
            mode: 'queue',
            content: [{ type: 'text', text: task }],
          },
          new AbortController().signal,
        )
      } catch (error) {
        waiter.cancel()
        return {
          text: `已创建会话 ${sessionId}，但首条任务发送失败：${classifyReleaseFailure(`${error?.message ?? error}`)}。会话不会被删除，请用户或协调者手动检查。`,
          created: true,
          sessionId,
          taskSent: false,
        }
      }
      return {
        text: [
          `已在项目「${workspace.title}」（${projectPath}）新建可见会话。`,
          `会话 ID：${sessionId}`,
          `预设：${created.agentPreset ?? requestedPreset}`,
          `回读工作区：${actualPath}`,
          `首条任务已投递；用户可在左侧该工作区看到这条会话并点开/插话/监督。`,
          waiter.installed ? '该会话结束时，内部回执会自动回到本对话。' : '注意：当前进程没有安装跨会话通知监听。',
        ].join('\n'),
        created: true,
        sessionId,
        workspace: workspace.title,
        agentPreset: created.agentPreset ?? requestedPreset,
        taskSent: true,
        notification: waiter.installed,
      }
    },
  })

  add({
    name: 'personal_bot_ask_user',
    description:
      '原子地记录并发出一个待决问题：把问题以 open 状态写入事项简报（含 id、问过次数、最近提问时间、关联会话），并让它出现在右侧抽屉「等你决定」。这是持久 HITL 提问的唯一入口；不要只在对话里问而漏写简报。记录失败则整个动作失败。同一问题已 open 时只递增询问次数，最多 3 次。',
    parameters: json(
      {
        spaceId: string('事项 ID，例如 sp_...'),
        question: string('要问用户的具体问题'),
        sessionId: string('可选：与该问题关联的会话 ID'),
      },
      ['spaceId', 'question'],
    ),
    run: async (args, exec) => {
      const spaceId = readText(args.spaceId, 'spaceId', { required: true, max: 100 })
      const question = readText(args.question, 'question', { required: true, max: 2000 })
      const sessionId = readText(args.sessionId, 'sessionId', { max: 200 })
      const result = await store.mutate(async (state) => {
        const space = requireSpace(state, spaceId)
        await store.syncSpaceEdits(space, state)
        space.brief.openQuestions ??= []
        const existing = space.brief.openQuestions.find(
          (item) => item.status === 'open' && item.question === question,
        )
        if (existing) {
          if ((existing.askedCount ?? 0) >= 3) {
            throw new Error(`这个问题已经问过 ${existing.askedCount} 次，不能继续追问；请用户回答或标 shelved/expired。`)
          }
          existing.askedCount = (existing.askedCount ?? 0) + 1
          existing.lastAskedAt = nowIso()
          if (sessionId) existing.sessionId = sessionId
          existing.id ??= newId('q')
          await store.writeBrief(space)
          return { question: existing, created: false, space }
        }
        const created = {
          id: newId('q'),
          question,
          status: 'open',
          askedCount: 1,
          lastAskedAt: nowIso(),
          ...(sessionId ? { sessionId } : {}),
        }
        space.brief.openQuestions.push(created)
        await store.writeBrief(space)
        return { question: created, created: true, space }
      })
      noteFocus(exec, result.space.id)
      return {
        text: [
          `${result.created ? '已记录并发出' : '已再次发出'}待决问题「${question}」（${result.question.id}）。`,
          `它现在在右侧抽屉「等你决定」和事项「${result.space.name}」简报里，状态 open，问过 ${result.question.askedCount} 次。`,
          '请结束本轮等待用户回答；不要只把问题留在对话文本里。',
        ].join('\n'),
        questionId: result.question.id,
        askedCount: result.question.askedCount,
      }
    },
  })

  add({
    name: 'personal_bot_question_update',
    description:
      '更新待决问题状态：open（追问，最多 3 次）、answered（必须带 answer）、shelved 或 expired（必须带 reason）。用于生命周期和结项前显式处理，不能带着 open 问题收尾。',
    parameters: json(
      {
        spaceId: string('事项 ID'),
        questionId: string('问题 ID，例如 q_...'),
        status: string('新状态', { enum: ['open', 'answered', 'shelved', 'expired'] }),
        answer: string('status=answered 时的原始答复'),
        reason: string('shelved/expired 的原因'),
      },
      ['spaceId', 'questionId', 'status'],
    ),
    run: async (args) => {
      const spaceId = readText(args.spaceId, 'spaceId', { required: true, max: 100 })
      const questionId = readText(args.questionId, 'questionId', { required: true, max: 100 })
      const status = readKind(args.status, 'status', ['open', 'answered', 'shelved', 'expired'])
      const answer = readText(args.answer, 'answer', { max: 12000 })
      const reason = readText(args.reason, 'reason', { max: 2000 })
      if (status === 'answered' && !answer) throw new Error('answered 状态必须带 answer。')
      if ((status === 'shelved' || status === 'expired') && !reason) throw new Error(`${status} 状态必须带 reason。`)
      const result = await store.mutate(async (state) => {
        const space = requireSpace(state, spaceId)
        await store.syncSpaceEdits(space, state)
        const question = (space.brief.openQuestions ?? []).find((item) => item.id === questionId)
        if (!question) throw new Error(`事项 ${spaceId} 里没有问题 ${questionId}。`)
        if (status === 'open') {
          if ((question.askedCount ?? 0) >= 3) throw new Error('同一问题最多追问 3 次。')
          question.askedCount = (question.askedCount ?? 0) + 1
          question.lastAskedAt = nowIso()
        }
        question.status = status
        if (status === 'answered') {
          question.answer = answer
          question.answeredAt = nowIso()
        }
        if (reason) question.reason = reason
        await store.writeBrief(space)
        return { question, space }
      })
      return {
        text: `问题「${questionId}」已更新为 ${status}。`,
        questionId,
        status,
      }
    },
  })

  add({
    name: 'personal_bot_question_audit',
    description:
      '软自检：扫描一段准备汇报给用户的文本，找出像“要不要/是否/建议你/需要你”这样的问句，并核对事项简报里是否有对应 open 待决问题。只告警，不阻断正常陈述；有告警时应在汇报前用 personal_bot_ask_user 补记录，或确认这是普通陈述。',
    parameters: json({
      text: string('准备发给用户的汇报/草稿文本'),
      spaceId: string('只检查某个事项；省略则检查所有活跃事项'),
    }),
    run: async (args) => {
      const text = readText(args.text, 'text', { required: true, max: 20000 })
      const spaceId = readText(args.spaceId, 'spaceId', { max: 100 })
      const state = await store.read()
      const spaces = spaceId
        ? [requireSpace(state, spaceId)]
        : Object.values(state.spaces ?? {}).filter((space) => space.status === 'active')
      const questions = spaces.flatMap((space) => space.brief?.openQuestions ?? [])
      const warnings = auditQuestionCoverage(text, questions)
      const candidates = findQuestionLikeSentences(text)
      return {
        text: warnings.length === 0
          ? `问句自检通过：${candidates.length} 个问句式片段都有对应 open 待决问题，或没有问句。`
          : `问句自检发现 ${warnings.length} 个问句不在待决问题里：\n${warnings.map((item) => `- ${item}`).join('\n')}\n\n请先用 personal_bot_ask_user 记录，或确认它们只是普通陈述。`,
        warnings,
        candidates,
      }
    },
  })

  add({
    name: 'personal_bot_dsh_inventory',
    description:
      '盘点当前 DSH 的所有工作区（项目目录）与会话：标题、路径、在线状态、所属工作区与预设。做跨项目规划、判断归属或派发前先调用；它只读取，不改任何会话。列出的会话 ID 可直接用于 personal_bot_session_send 续接已有会话。',
    parameters: json({
      includeEmpty: boolean('是否列出没有会话的工作区，默认 true'),
    }),
    run: async (args) => {
      const registry = ctx.get?.('workspaceRegistry')
      if (!registry || typeof registry.list !== 'function') {
        throw new Error('当前 DSH 进程没有 workspaceRegistry，无法盘点工作区。')
      }
      const workspaces = registry.list()
      const includeEmpty = readBoolean(args.includeEmpty, 'includeEmpty') ?? true
      const query = ctx.get?.('sessionQuery')
      const liveIds = new Set((ctx.get?.('agents')?.list?.() ?? []).map((agent) => agent.id))
      let records = []
      try {
        records = query?.listSessions ? await query.listSessions() : []
      } catch {
        records = []
      }
      const headerById = new Map(records.map((record) => [record.header.id, record.header]))
      const ownedIds = [...new Set(workspaces.flatMap((workspace) => [...(workspace.sessionIds ?? [])]))]
      let titleResults = []
      try {
        titleResults = query?.readTitleSnapshots ? await query.readTitleSnapshots(ownedIds) : []
      } catch {
        titleResults = []
      }
      const titleById = new Map(
        titleResults
          .filter((result) => result.status === 'fulfilled')
          .map((result) => [result.sessionId, result.value?.title?.title]),
      )
      const lines = [`## 工作区（${workspaces.length}）`]
      let sessionCount = 0
      for (const workspace of workspaces) {
        const ids = [...(workspace.sessionIds ?? [])]
        if (!includeEmpty && ids.length === 0) continue
        const directory = workspaceDirectory(registry, workspace) ?? '未知目录'
        lines.push('', `### ${workspace.title}`, `路径：${directory} · 会话 ${ids.length}`)
        for (const id of ids.slice(0, 30)) {
          const header = headerById.get(id)
          const title = titleById.get(id) ?? header?.cwd ?? id
          const live = liveIds.has(id) ? ' · 在线' : ''
          const preset = header?.agentPreset ? ` · ${header.agentPreset}` : ''
          lines.push(`- ${title}（${id}）${live}${preset}`)
          sessionCount += 1
        }
        if (ids.length > 30) lines.push(`- …另有 ${ids.length - 30} 个会话未列出`)
      }
      const grouped = new Set(workspaces.flatMap((workspace) => [...(workspace.sessionIds ?? [])]))
      const ungrouped = records.map((record) => record.header).filter((header) => !grouped.has(header.id))
      if (ungrouped.length) {
        lines.push('', '### 未分组会话')
        for (const header of ungrouped.slice(0, 30)) {
          const title = titleById.get(header.id) ?? header.cwd ?? header.id
          lines.push(`- ${title}（${header.id}）${liveIds.has(header.id) ? ' · 在线' : ''}`)
        }
      }
      lines.push('', `共 ${workspaces.length} 个工作区，${sessionCount} 个已归属会话。要打开某个会话，让用户在左侧栏选择；要续接已有会话，用 personal_bot_session_send（sessionId 已列出），不要为续接新建会话。`)
      return { text: lines.join('\n'), workspaces: workspaces.length, sessions: sessionCount }
    },
  })

  for (const definition of buildContextTools({
    store,
    ctx,
    budget,
    userMessagesOf,
    helpers: {
      readText,
      readInteger,
      readTextList,
      json,
      string,
      integer,
      boolean,
      arrayOf,
    },
  })) {
    add(definition)
  }

  return tools
}

/* ------------------------------------------------------------------ */
/* /personal-bot overview command                                             */
/* ------------------------------------------------------------------ */

async function overviewText(store) {
  const state = await store.mutate(async (draft) => {
    const spaces = Object.values(draft.spaces).filter((space) => space.status === 'active')
    for (const space of spaces) await store.syncSpaceEdits(space, draft)
    return draft
  })
  const spaces = Object.values(state.spaces)
    .filter((space) => space.status === 'active')
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  const activeLedger = state.ledger.filter(
    (entry) => entry.status === 'active' && (entry.kind !== 'constraint' || !isExpired(entry)),
  )
  const openQuestions = []
  for (const space of spaces) {
    for (const question of space.brief.openQuestions) {
      if (question.status === 'open') openQuestions.push(question)
    }
  }

  const lines = ['**Personal Bot · 事项总览**']
  if (state.recovered) {
    lines.push('', `注意：状态文件损坏，已备份到 ${state.recovered.backup}，当前从空白重新开始。`)
  }
  if (!spaces.length) {
    lines.push('', '还没有活跃事项。直接告诉我要做什么，我会先建一个事项再派活。')
  } else {
    lines.push('', `活跃事项 ${spaces.length} 个：`)
    for (const space of spaces.slice(0, 8)) {
      const open = space.brief.openQuestions.filter((question) => question.status === 'open').length
      lines.push(
        `- **${space.name}** — ${space.brief.progress || '（暂无进展）'}${open ? `（${open} 个待答问题）` : ''}`,
      )
    }
    if (spaces.length > 8) lines.push(`- 另有 ${spaces.length - 8} 个事项未显示`)
  }
  if (openQuestions.length) {
    lines.push('', '**待您回答**')
    for (const question of openQuestions.slice(0, 4)) {
      lines.push(`- ${question.question}（问过 ${question.askedCount ?? 0} 次）`)
    }
    if (openQuestions.length > 4) lines.push(`- 另有 ${openQuestions.length - 4} 个问题`)
  }
  if (activeLedger.length) {
    lines.push('', '**长期规则与提醒**')
    for (const entry of activeLedger.slice(0, 6)) {
      const label =
        entry.kind === 'correction'
          ? '纠正'
          : entry.kind === 'constraint'
            ? '约束'
            : entry.kind === 'open_question'
              ? '待答'
              : '待写'
      lines.push(`- [${label}] ${entry.text}${entry.replaces ? `（取代：${entry.replaces}）` : ''}`)
    }
    if (activeLedger.length > 6) lines.push(`- 另有 ${activeLedger.length - 6} 条`)
  }
  lines.push('', `事项简报可直接编辑：${join(store.directory, 'spaces')}`)
  return lines.join('\n')
}

/* ------------------------------------------------------------------ */
/* Plugin entry                                                       */
/* ------------------------------------------------------------------ */

/**
 * Best-effort activation beacon. `activation.json` proves the preset
 * composition actually imported and applied this package; a preset whose
 * nested row fails stays on the roster with a diagnostic instead of throwing.
 */
function markActivation(directory) {
  try {
    mkdirSync(directory, { recursive: true })
    writeFileSync(
      join(directory, 'activation.json'),
      `${JSON.stringify({ version: VERSION, activatedAt: nowIso(), pid: process.pid }, null, 2)}\n`,
      'utf8',
    )
  } catch {
    /* diagnostics only: activation must not fail because the beacon cannot be written */
  }
}

export function apply(ctx, config) {
  const configuredDir = config && typeof config === 'object' ? config.dataDir : undefined
  const directory = dataRoot(configuredDir)
  const store = new MemoryStore(directory)
  const tools = createTools(store, ctx)

  ctx.effect(() => {
    const disposers = tools.map((definition) => ctx.tools.register(definition))
    return () => {
      for (const dispose of disposers) {
        try {
          dispose()
        } catch {
          /* the registry may already be gone */
        }
      }
    }
  })

  const commands = ctx.get?.('commands')
  if (commands) {
    ctx.effect(() =>
      commands.register({
        name: 'personal-bot',
        description: '查看 Personal Bot的事项、账本与待答问题',
        handler: async () => {
          try {
            return { kind: 'success', text: await overviewText(store) }
          } catch (error) {
            return { kind: 'error', text: `读取项目记忆失败：${error?.message ?? error}` }
          }
        },
      }),
    )
  }

  // Written only after every registration above succeeded, so the beacon is a
  // real health signal for the preset composition.
  markActivation(directory)
}

/** Names exported for diagnostics and tests. */
export const TOOL_NAMES = [
  'personal_bot_space_create',
  'personal_bot_space_list',
  'personal_bot_space_get',
  'personal_bot_space_update',
  'personal_bot_task_add',
  'personal_bot_task_update',
  'personal_bot_ask_user',
  'personal_bot_question_update',
  'personal_bot_question_audit',
  'personal_bot_ledger_add',
  'personal_bot_ledger_list',
  'personal_bot_ledger_update',
  'personal_bot_ledger_close',
  'personal_bot_verify_record',
  'personal_bot_verify_amend',
  'personal_bot_verify_list',
  'personal_bot_session_send',
  'personal_bot_create_session',
  'personal_bot_ask_project',
  'personal_bot_release_check',
  'personal_bot_release_apply',
  'personal_bot_dsh_inventory',
  'personal_bot_decision_add',
  'personal_bot_decision_supersede',
  'personal_bot_decision_confirm',
  'personal_bot_recall',
  'personal_bot_context_status',
  'personal_bot_state_check',
]

export { BRIEF_SECTIONS }
