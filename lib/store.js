/**
 * Coordinator memory for dsh-personal-bot.
 *
 * The store keeps three kinds of durable state outside any conversation:
 * spaces (one brief + tasks + verification records per space), and the
 * cross-space ledger. State lives in `$DSH_HOME/personal-bot/state.json`.
 *
 * Every space also has a user-readable `spaces/<id>.md` mirror holding the
 * fixed seven-section brief. If the user edits that file by hand, the next
 * read/update imports the edited sections and bumps the brief revision, so a
 * stale agent write conflicts instead of overwriting the user.
 */
import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const STATE_VERSION = 1
export const LEDGER_KINDS = ['correction', 'constraint', 'open_question', 'context_gap']
export const TASK_STATUSES = [
  'queued',
  'running',
  'review_ready',
  'rework',
  'awaiting_user',
  'completed',
  'canceled',
  'closed_takeover',
  'closed_verified',
]
export const VERDICTS = ['pass', 'pass_with_issues', 'rework', 'unverified']
export const LEDGER_STATUSES = ['active', 'superseded', 'done', 'shelved']

const SEVEN_SECTIONS = ['最新进展', '推进建议', '约定', '已定事项', '进展', '待定问题', '下一步']
const SECTION_FIELD = {
  最新进展: 'progress',
  推进建议: 'suggestions',
  约定: 'conventions',
  已定事项: 'decisions',
  进展: 'log',
  待定问题: 'openQuestions',
  下一步: 'nextSteps',
}
const VERDICT_LABEL = {
  pass: '通过',
  pass_with_issues: '通过（有遗留）',
  rework: '需要返工',
  unverified: '未验证',
}

/** Resolve the durable data directory. */
export function dataRoot(configured) {
  const candidate = typeof configured === 'string' ? configured.trim() : ''
  if (candidate) return path.resolve(candidate)
  const home = process.env.DSH_HOME?.trim() || path.join(os.homedir(), '.dsh')
  return path.join(home, 'personal-bot')
}

/** `2026-12-09T12:34:56.000Z` */
export function nowIso() {
  return new Date().toISOString()
}

/** Local calendar day, `YYYY-MM-DD`. */
export function today() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** `sp_1a2b3c4d5e` */
export function newId(prefix) {
  return `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 10)}`
}

/** Hash an exact text payload. */
export function hashText(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function emptyBrief() {
  return {
    progress: '',
    suggestions: [],
    conventions: [],
    decisions: [],
    log: [],
    openQuestions: [],
    nextSteps: [],
  }
}

function emptyState() {
  const at = nowIso()
  return { version: STATE_VERSION, createdAt: at, updatedAt: at, spaces: {}, ledger: [] }
}

/** Coerce a stored document into the current shape without dropping unknown data. */
export function normalizeState(raw) {
  const base = raw && typeof raw === 'object' ? raw : {}
  const state = {
    ...base,
    version: STATE_VERSION,
    createdAt: typeof base.createdAt === 'string' ? base.createdAt : nowIso(),
    updatedAt: typeof base.updatedAt === 'string' ? base.updatedAt : nowIso(),
    spaces: base.spaces && typeof base.spaces === 'object' ? base.spaces : {},
    ledger: Array.isArray(base.ledger) ? base.ledger : [],
  }
  for (const space of Object.values(state.spaces)) {
    if (!space || typeof space !== 'object') continue
    space.brief = { ...emptyBrief(), ...(space.brief ?? {}) }
    for (const field of ['suggestions', 'conventions', 'decisions', 'log', 'openQuestions', 'nextSteps']) {
      if (!Array.isArray(space.brief[field])) space.brief[field] = []
    }
    if (typeof space.brief.progress !== 'string') space.brief.progress = ''
    if (!Array.isArray(space.tasks)) space.tasks = []
    if (!Array.isArray(space.verifications)) space.verifications = []
    if (!Array.isArray(space.projects)) space.projects = []
    if (typeof space.revision !== 'number' || !Number.isFinite(space.revision)) space.revision = 0
    if (typeof space.status !== 'string') space.status = 'active'
  }
  return state
}

/**
 * Render the seven-section brief as the user-editable Markdown mirror.
 * The document contains exactly the seven `##` sections the parser reads.
 */
export function formatBriefMarkdown(space) {
  const brief = space.brief ?? emptyBrief()
  const lines = [`# ${singleLine(space.name)}`, '', `目标：${singleLine(space.goal)}`, '']
  const section = (title, items) => {
    lines.push(`## ${title}`)
    for (const item of items) {
      const line = singleLine(item)
      if (line) lines.push(`- ${line}`)
    }
    lines.push('')
  }
  const progress = brief.progress?.trim() ? [brief.progress.trim()] : []
  section('最新进展', progress)
  section('推进建议', brief.suggestions ?? [])
  section('约定', brief.conventions ?? [])
  section('已定事项', brief.decisions ?? [])
  section(
    '进展',
    (brief.log ?? []).map(
      (entry) =>
        `${entry.date} ${singleLine(entry.summary)}${entry.reportPath ? `（报告：${singleLine(entry.reportPath)}）` : ''}`,
    ),
  )
  section(
    '待定问题',
    (brief.openQuestions ?? []).map((question) => {
      const asked = Number.isFinite(question.askedCount) ? question.askedCount : 0
      const note = question.status && question.status !== 'open' ? `（${question.status}）` : ''
      const answer = question.answer ? `（答：${singleLine(question.answer)}）` : ''
      const meta = [`问过 ${asked} 次`]
      if (question.lastAskedAt) meta.push(`最近 ${singleLine(question.lastAskedAt)}`)
      if (question.id) meta.push(`id ${singleLine(question.id)}`)
      return `${singleLine(question.question)}${note}${answer}（${meta.join('；')}）`
    }),
  )
  section('下一步', brief.nextSteps ?? [])
  return `${lines.join('\n').trimEnd()}\n`
}

function stripBullet(line) {
  return line.replace(/^\s*[-*]\s+/, '').trim()
}

/** Collapse a value to one line so a Markdown bullet stays one bullet. */
function singleLine(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Parse a hand-edited brief mirror. Returns only the sections found in the
 * document, or null when the document is not a recognizable brief.
 */
export function parseBriefMarkdown(markdown) {
  const sections = new Map()
  let current = null
  for (const rawLine of String(markdown).split(/\r?\n/)) {
    const heading = rawLine.match(/^##\s+(.+?)\s*$/)
    if (heading) {
      current = SECTION_FIELD[heading[1]] ? heading[1] : null
      if (current && !sections.has(current)) sections.set(current, [])
      continue
    }
    if (!current) continue
    const line = rawLine.trim()
    if (line) sections.get(current).push(line)
  }
  if (!sections.size) return null

  const fields = {}
  for (const [title, lines] of sections) {
    const field = SECTION_FIELD[title]
    const bullets = lines.map(stripBullet).filter(Boolean)
    if (field === 'progress') {
      fields.progress = bullets[0] ?? ''
    } else if (field === 'log') {
      fields.log = bullets.map((item) => {
        const dated = item.match(/^(\d{4}-\d{2}-\d{2})\s+(.*)$/)
        const date = dated?.[1] ?? today()
        let summary = dated?.[2] ?? item
        let reportPath
        const report = summary.match(/（报告[：:]\s*(.+?)）\s*$/) ?? summary.match(/\(report[：:]\s*(.+?)\)\s*$/i)
        if (report) {
          reportPath = report[1].trim()
          summary = summary.slice(0, report.index).trim()
        }
        return reportPath ? { date, summary, reportPath } : { date, summary }
      })
    } else if (field === 'openQuestions') {
      fields.openQuestions = bullets.map((item) => {
        const asked = item.match(/^(.*?)（问过\s*(\d+)\s*次([^）]*)）\s*$/)
        let body = (asked?.[1] ?? item).trim()
        const answerMatch = body.match(/（答[：:]\s*(.+?)）\s*$/)
        const answer = answerMatch?.[1]?.trim()
        if (answerMatch) body = body.slice(0, answerMatch.index).trim()
        const statusMatch = body.match(/（(open|answered|shelved|expired)）\s*$/)
        const question = statusMatch ? body.slice(0, statusMatch.index).trim() : body
        const meta = asked?.[3] ?? ''
        const lastAskedAt = meta.match(/最近\s*([^；]+)/)?.[1]?.trim()
        const id = meta.match(/id\s*([A-Za-z0-9_-]+)/)?.[1]
        return {
          ...(id ? { id } : {}),
          question,
          status: statusMatch?.[1] ?? 'open',
          askedCount: Number(asked?.[2] ?? 0),
          ...(lastAskedAt ? { lastAskedAt } : {}),
          ...(answer ? { answer } : {}),
        }
      })
    } else {
      fields[field] = bullets
    }
  }
  return fields
}

function formatBullets(items, empty = '（暂无）') {
  const list = (items ?? []).filter((item) => String(item).trim().length > 0)
  return list.length ? list.map((item) => `- ${item}`).join('\n') : empty
}

/** The formatter used for `personal_bot_space_get` and conflict payloads. */
export function formatSpaceDetail(space, options = {}) {
  const { taskLimit = 20, verificationLimit = 6 } = options
  const brief = space.brief
  const tasks = (space.tasks ?? []).slice(-taskLimit).reverse()
  const verifications = (space.verifications ?? []).slice(-verificationLimit).reverse()
  const lines = [
    `# ${space.name}（${space.id}）`,
    `目标：${space.goal}`,
    `状态：${space.status} · 修订：${space.revision} · 更新：${space.updatedAt}`,
  ]
  if (space.projects?.length) lines.push(`项目：${space.projects.join('；')}`)
  lines.push(
    '',
    '## 最新进展',
    brief.progress || '（暂无）',
    '',
    '## 推进建议',
    formatBullets(brief.suggestions),
    '',
    '## 约定',
    formatBullets(brief.conventions),
    '',
    '## 已定事项',
    formatBullets(brief.decisions),
    '',
    '## 进展',
    formatBullets(
      (brief.log ?? []).map(
        (entry) => `${entry.date} ${entry.summary}${entry.reportPath ? `（报告：${entry.reportPath}）` : ''}`,
      ),
    ),
    '',
    '## 待定问题',
    formatBullets(
      (brief.openQuestions ?? []).map((question) => {
        const asked = Number.isFinite(question.askedCount) ? question.askedCount : 0
        const status = question.status && question.status !== 'open' ? `（${question.status}）` : ''
        const answer = question.answer ? `（答：${singleLine(question.answer)}）` : ''
        const meta = [`问过 ${asked} 次`]
        if (question.lastAskedAt) meta.push(`最近 ${singleLine(question.lastAskedAt)}`)
        if (question.id) meta.push(`id ${singleLine(question.id)}`)
        return `${singleLine(question.question)}${status}${answer}（${meta.join('；')}）`
      }),
    ),
    '',
    '## 下一步',
    formatBullets(brief.nextSteps),
  )
  if (tasks.length) {
    lines.push('', `## 任务（${space.tasks.length}）`)
    for (const task of tasks) {
      const session = task.sessionId ? ` · 会话 ${task.sessionId}` : ''
      lines.push(`- [${task.status}] ${task.title}（${task.id}）${session}`)
      if (task.doneWhen?.length) {
        lines.push(`  - 完成标准：${task.doneWhen.map(singleLine).join('；')}`)
      }
      if (task.description) {
        const description = singleLine(task.description)
        lines.push(`  - 描述：${description.length > 240 ? `${description.slice(0, 240)}…` : description}`)
      }
      if (task.userWords) {
        const userWords = singleLine(task.userWords)
        lines.push(`  - 用户原话：${userWords.length > 200 ? `${userWords.slice(0, 200)}…` : userWords}`)
      }
      if (task.report) {
        const report = singleLine(task.report)
        lines.push(`  - 回传：${report.length > 300 ? `${report.slice(0, 300)}…` : report}`)
      }
    }
  }
  if (verifications.length) {
    lines.push('', `## 最近核对（${space.verifications.length}）`)
    for (const record of verifications) {
      const task = record.taskId ? ` · 任务 ${record.taskId}` : ''
      lines.push(
        `- ${VERDICT_LABEL[record.verdict] ?? record.verdict} · ${record.at} · ${record.id}${task}${
          record.outstandingIssues?.length ? ` · 遗留：${record.outstandingIssues.join('；')}` : ''
        }`,
      )
      if (record.evidence?.length) lines.push(`  - 证据：${record.evidence.join('；')}`)
      if (record.deliverables?.length) {
        lines.push(`  - 交付物：${record.deliverables.map((item) => `${item.path}（${item.role}）`).join('；')}`)
      }
    }
  }
  return lines.join('\n')
}

/** One compact line plus its latest progress, for `personal_bot_space_list`. */
export function formatSpaceSummary(space) {
  const tasks = space.tasks ?? []
  const done = tasks.filter((task) => task.status === 'completed' || task.status === 'closed_verified').length
  const running = tasks.filter((task) => task.status === 'running').length
  const head = `- **${space.name}**（${space.id}）· ${space.status} · 修订 ${space.revision} · 更新 ${space.updatedAt.slice(0, 10)}`
  const tail = [`  进展：${space.brief.progress || '（暂无）'}`]
  if (tasks.length) tail.push(`  任务：${running} 进行中 / ${done} 已完成 / 共 ${tasks.length}`)
  return [head, ...tail].join('\n')
}

/** Ledger entry rendering with kind, scope, expiry and question count. */
export function formatLedgerEntry(entry) {
  const meta = [entry.kind]
  if (entry.scope) meta.push(`范围 ${entry.scope}`)
  if (entry.askedCount !== undefined) meta.push(`问过 ${entry.askedCount} 次`)
  if (entry.expiresAt) meta.push(`到期 ${entry.expiresAt}${isExpired(entry) ? '（已过期）' : ''}`)
  meta.push(entry.status)
  const lines = [`- **${entry.text}**（${entry.id}）· ${meta.join(' · ')}`]
  if (entry.sourceQuote) {
    const source = [entry.sourceConversation, entry.sourceMessageId, entry.evidenceRef ? `证据 ${entry.evidenceRef}` : undefined]
      .filter(Boolean)
      .join(' · ')
    lines.push(`  - 出处：用户原话「${entry.sourceQuote}」${source ? `（${source}）` : ''}`)
  }
  if (entry.replaces) lines.push(`  - 取代旧做法：${entry.replaces}`)
  if (entry.note) lines.push(`  - 备注：${entry.note}`)
  if (entry.closeReason) lines.push(`  - 关闭原因：${entry.closeReason}`)
  return lines.join('\n')
}

export function isExpired(entry) {
  if (!entry?.expiresAt) return false
  const value = /^\d{4}-\d{2}-\d{2}$/.test(entry.expiresAt)
    ? `${entry.expiresAt}T23:59:59.999`
    : entry.expiresAt
  const time = Date.parse(value)
  return Number.isFinite(time) && time < Date.now()
}

/** Durable coordinator memory. All writes are serialized per instance. */
export class MemoryStore {
  #dir
  #file
  #state = null
  #mtime = 0
  #chain = Promise.resolve()

  constructor(dir) {
    this.#dir = dir
    this.#file = path.join(dir, 'state.json')
  }

  get directory() {
    return this.#dir
  }

  get statePath() {
    return this.#file
  }

  briefPath(spaceId) {
    return path.join(this.#dir, 'spaces', `${spaceId}.md`)
  }

  async read() {
    let mtime = 0
    try {
      mtime = (await fs.stat(this.#file)).mtimeMs
    } catch {
      mtime = 0
    }
    if (this.#state && mtime === this.#mtime) return this.#state
    this.#state = await this.#load()
    this.#mtime = mtime
    return this.#state
  }

  async #load() {
    try {
      return normalizeState(JSON.parse(await fs.readFile(this.#file, 'utf8')))
    } catch (error) {
      if (error?.code === 'ENOENT') return emptyState()
      if (error instanceof SyntaxError) {
        const backup = `${this.#file}.corrupt-${Date.now()}`
        await fs.mkdir(this.#dir, { recursive: true }).catch(() => {})
        await fs.rename(this.#file, backup).catch(() => {})
        return {
          ...emptyState(),
          recovered: { at: nowIso(), backup },
        }
      }
      throw error
    }
  }

  /** Serialize one read-modify-write cycle. The draft is committed only on success. */
  async mutate(operation) {
    const run = this.#chain.then(async () => {
      const current = await this.read()
      const draft = structuredClone(current)
      const result = await operation(draft)
      draft.updatedAt = nowIso()
      await this.#persist(draft)
      this.#state = draft
      return result
    })
    this.#chain = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  async #persist(state) {
    await fs.mkdir(this.#dir, { recursive: true })
    const tmp = `${this.#file}.${process.pid}.tmp`
    await fs.writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
    try {
      await fs.rename(tmp, this.#file)
    } catch {
      await fs.rm(this.#file, { force: true })
      await fs.rename(tmp, this.#file)
    }
  }

  /**
   * Import a hand-edited brief mirror. A recognized edit replaces the stored
   * sections, bumps the revision and rewrites the canonical mirror. A file that
   * is not a recognizable brief is backed up once and then repaired from JSON.
   */
  async syncSpaceEdits(space) {
    const file = this.briefPath(space.id)
    let raw
    try {
      raw = await fs.readFile(file, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') return false
      throw error
    }
    // Editors may save CRLF; that alone must not count as a content change.
    const normalized = raw.replace(/\r\n?/g, '\n')
    const hash = hashText(normalized)
    if (hash === space.briefHash) return false
    const fields = parseBriefMarkdown(normalized)
    if (!fields) {
      if (space.rejectedEditHash !== hash) {
        const backup = `${file}.user-edit-${Date.now()}.md`
        await fs.mkdir(path.dirname(file), { recursive: true }).catch(() => {})
        await fs.writeFile(backup, raw, 'utf8').catch(() => {})
        space.rejectedEditHash = hash
        space.rejectedEditBackup = backup
      }
      await this.writeBrief(space)
      space.updatedAt = nowIso()
      return false
    }
    space.brief = { ...space.brief, ...fields }
    space.revision = (Number.isFinite(space.revision) ? space.revision : 0) + 1
    space.updatedAt = nowIso()
    space.userEditedAt = space.updatedAt
    delete space.rejectedEditHash
    delete space.rejectedEditBackup
    await this.writeBrief(space)
    return true
  }

  /** Persist the brief mirror for one space. */
  async writeBrief(space) {
    const file = this.briefPath(space.id)
    const markdown = formatBriefMarkdown(space)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, markdown, 'utf8')
    space.briefHash = hashText(markdown)
  }
}

/** Look up a space or throw a model-readable error. */
export function requireSpace(state, spaceId) {
  const space = state.spaces[spaceId]
  if (!space) throw new Error(`找不到事项 ${spaceId}。先用 personal_bot_space_list 查看现有事项。`)
  return space
}

/** Look up a ledger entry or throw a model-readable error. */
export function requireLedgerEntry(state, entryId) {
  const entry = state.ledger.find((item) => item.id === entryId)
  if (!entry) throw new Error(`找不到账本条目 ${entryId}。先用 personal_bot_ledger_list 查看。`)
  return entry
}

/** Create a space with the fixed seven-section brief. */
export function createSpace(name, goal, options = {}) {
  const at = nowIso()
  return {
    id: newId('sp'),
    name,
    goal,
    projects: options.projects ?? [],
    status: 'active',
    revision: 1,
    brief: {
      ...emptyBrief(),
      progress: options.progress ?? '刚建立，尚未派发任务。',
      conventions: options.conventions ?? [],
      ...(options.brief ?? {}),
    },
    briefHash: null,
    tasks: [],
    verifications: [],
    createdAt: at,
    updatedAt: at,
  }
}

/** Create a ledger entry with kind-specific invariants. */
export function createLedgerEntry(input) {
  if (input.kind === 'correction' && !input.replaces) {
    throw new Error('correction（纠正）必须同时记录被否定的旧做法：填写 replaces。')
  }
  const at = nowIso()
  return {
    id: newId('lg'),
    kind: input.kind,
    text: input.text,
    ...(input.replaces ? { replaces: input.replaces } : {}),
    ...(input.scope ? { scope: input.scope } : {}),
    ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
    ...(input.note ? { note: input.note } : {}),
    ...(input.sourceQuote ? { sourceQuote: input.sourceQuote } : {}),
    ...(input.sourceConversation ? { sourceConversation: input.sourceConversation } : {}),
    ...(input.sourceMessageId ? { sourceMessageId: input.sourceMessageId } : {}),
    ...(input.evidenceRef ? { evidenceRef: input.evidenceRef } : {}),
    ...(input.kind === 'open_question' ? { askedCount: input.askedCount ?? 0 } : {}),
    status: input.status ?? 'active',
    createdAt: at,
    updatedAt: at,
  }
}

/** Create a verification record. */
export function createVerification(input) {
  return {
    id: newId('vr'),
    verdict: input.verdict,
    ...(input.taskId ? { taskId: input.taskId } : {}),
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    evidence: input.evidence ?? [],
    outstandingIssues: input.outstandingIssues ?? [],
    deliverables: input.deliverables ?? [],
    at: nowIso(),
  }
}

/** Verdict label used by tool renderers. */
export function verdictLabel(verdict) {
  return VERDICT_LABEL[verdict] ?? verdict
}

/** The brief section titles, exported for tests and docs. */
export const BRIEF_SECTIONS = SEVEN_SECTIONS
