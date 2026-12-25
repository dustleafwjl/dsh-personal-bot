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

export const STATE_VERSION = 2
export const LEDGER_KINDS = ['decision', 'correction', 'constraint', 'open_question', 'context_gap']
export const FACT_KINDS = ['decision', 'correction', 'constraint']
export const LEDGER_STATUSES = ['active', 'candidate', 'superseded', 'shelved', 'done']
/** The baseline hard cap on active ledger entries; the State Pack is sized for it. */
export const LEDGER_ACTIVE_LIMIT = 120
/** One decision/fact text; matches the baseline ledger_add limit. */
export const LEDGER_TEXT_MAX = 200
export const SCOPE_TYPES = ['global', 'space', 'project', 'label']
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

/** Marker written after the first successful state read/write. */
export const STATE_MARKER = '.state-initialized'
/** Rolling auto-backup directory prefix under `.backup/`. */
export const AUTO_BACKUP_PREFIX = 'auto-'
/** Keep this many auto-backups; older ones are pruned after a successful write. */
export const AUTO_BACKUP_LIMIT = 10
/** Append-only audit log for unreadable-state incidents. */
export const STATE_ERROR_LOG = 'state-errors.log'

/** A state read/write refused because the durable file is missing or corrupt. */
export class StateStoreError extends Error {
  constructor(code, message, details = {}) {
    super(`${code}: ${message}`)
    this.name = 'StateStoreError'
    this.code = code
    Object.assign(this, details)
  }
}

async function pathExists(candidate) {
  try {
    await fs.access(candidate)
    return true
  } catch {
    return false
  }
}

/** Local-time backup stamp, sortable and collision-resistant with a short random suffix. */
function backupStamp() {
  return new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 17)
}

/**
 * Find the newest `.backup/<dir>/state.json` of any kind. Used only when the
 * live state cannot be read, so the UI can point at a real recovery source.
 */
export async function latestStateBackup(directory) {
  const root = path.join(directory, '.backup')
  let entries
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch {
    return null
  }
  const candidates = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const file = path.join(root, entry.name, 'state.json')
    if (!(await pathExists(file))) continue
    const stat = await fs.stat(file).catch(() => null)
    candidates.push({ file, mtime: stat?.mtimeMs ?? 0 })
  }
  candidates.sort((left, right) => right.mtime - left.mtime)
  return candidates[0]?.file ?? null
}

/**
 * Decide whether a missing state.json is a fresh install or a lost state.
 * The marker is authoritative; for pre-marker installs, user data artifacts
 * under the data directory are treated as proof that state existed before.
 */
async function classifyMissingState(directory) {
  if (await pathExists(path.join(directory, STATE_MARKER))) {
    return { kind: 'lost', evidence: ['安装标记'] }
  }
  let entries
  try {
    entries = await fs.readdir(directory, { withFileTypes: true })
  } catch {
    return { kind: 'fresh', evidence: [] }
  }
  const evidence = []
  for (const entry of entries) {
    if (entry.name === STATE_MARKER) continue
    if (entry.name === '.backup' && entry.isDirectory()) {
      const names = await fs.readdir(path.join(directory, entry.name)).catch(() => [])
      if (names.length > 0) evidence.push('.backup')
    } else if (entry.name === 'spaces' && entry.isDirectory()) {
      const names = await fs.readdir(path.join(directory, entry.name)).catch(() => [])
      if (names.some((name) => name.endsWith('.md'))) evidence.push('spaces/*.md')
    } else if (entry.name.startsWith('state.json.')) {
      evidence.push(entry.name)
    } else if (entry.name === 'context-log.jsonl' || entry.name === STATE_ERROR_LOG) {
      evidence.push(entry.name)
    }
  }
  return evidence.length > 0
    ? { kind: 'lost', evidence }
    : { kind: 'fresh', evidence: [] }
}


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

/* ------------------------------------------------------------------ */
/* Scope and ledger helpers                                            */
/* ------------------------------------------------------------------ */

/**
 * Collapse a fact text for duplicate detection. Wording is never rewritten;
 * only whitespace and case differences are ignored.
 */
export function normalizeFactText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * Normalize a user/model supplied scope into the v2 object form.
 * Returns `null` for anything unrecognized. `label` is legacy-only.
 */
export function normalizeScope(scope) {
  if (typeof scope === 'string') {
    const text = scope.trim()
    if (!text) return null
    if (text === 'all' || text === 'global') return { type: 'global', id: null }
    if (text.startsWith('space:')) return { type: 'space', id: text.slice('space:'.length) }
    if (text.startsWith('project:')) return { type: 'project', id: text.slice('project:'.length) }
    return { type: 'label', id: text }
  }
  if (!scope || typeof scope !== 'object' || Array.isArray(scope)) return null
  const type = String(scope.type ?? '')
  if (!SCOPE_TYPES.includes(type)) return null
  if (type === 'global') return { type: 'global', id: null }
  const id = scope.id === undefined || scope.id === null ? '' : String(scope.id)
  if (!id) return null
  return { type, id }
}

/** Stable key used for uniqueness and filtering. */
export function scopeKeyOf(scope) {
  const normalized = normalizeScope(scope)
  if (!normalized) return `label:${String(scope ?? '')}`
  if (normalized.type === 'global') return 'global'
  return `${normalized.type}:${normalized.id}`
}

/** Human-readable short scope: never an absolute path (State Pack budget). */
export function shortScope(scope) {
  const normalized = normalizeScope(scope)
  if (!normalized || normalized.type === 'global') return 'global'
  if (normalized.type === 'space') return normalized.id
  if (normalized.type === 'project') return 'project'
  return normalized.id
}

/** True when the entry belongs to the given space. */
export function isSpaceScope(scope, spaceId) {
  return scopeKeyOf(scope) === `space:${spaceId}`
}

/** Active entries that carry a decision/correction/constraint fact. */
export function activeFactEntries(state) {
  return Array.isArray(state?.ledger)
    ? state.ledger.filter((entry) => entry && entry.status === 'active' && FACT_KINDS.includes(entry.kind))
    : []
}

/**
 * Render the ledger's view back onto one space brief. `brief.decisions` and
 * `brief.conventions` are derived values; the ledger stays authoritative.
 */
export function renderSpaceViews(state, space) {
  if (!space || !state) return { decisions: [], conventions: [] }
  const entries = activeFactEntries(state).filter((entry) => isSpaceScope(entry.scope, space.id))
  const byUpdated = (a, b) => String(a.updatedAt ?? '').localeCompare(String(b.updatedAt ?? ''))
  const decisions = entries
    .filter((entry) => entry.kind === 'decision' || entry.kind === 'correction')
    .sort(byUpdated)
    .map((entry) => entry.text)
  const conventions = entries
    .filter((entry) => entry.kind === 'constraint')
    .sort(byUpdated)
    .map((entry) => entry.text)
  space.brief ??= emptyBrief()
  space.brief.decisions = decisions
  space.brief.conventions = conventions
  return { decisions, conventions }
}

/** Render every space view after a ledger change (views only; no revision bump). */
export function renderAllSpaceViews(state) {
  for (const space of Object.values(state?.spaces ?? {})) renderSpaceViews(state, space)
}

/** Find one active fact with the same scope, kind and normalized text. */
export function findActiveDuplicate(state, { kind, scope, text }) {
  const key = scopeKeyOf(scope)
  const wanted = normalizeFactText(text)
  return (state?.ledger ?? []).find(
    (entry) =>
      entry &&
      entry.status === 'active' &&
      entry.kind === kind &&
      scopeKeyOf(entry.scope) === key &&
      normalizeFactText(entry.text) === wanted,
  )
}

/** Bump `ledgerRevision` after any fact change. */
export function bumpLedgerRevision(state) {
  const current = Number.isInteger(state?.ledgerRevision) ? state.ledgerRevision : 0
  state.ledgerRevision = current + 1
  return state.ledgerRevision
}

/**
 * Set-replace one brief section by writing only the delta to the ledger.
 * Added texts become new active facts; removed active facts are superseded
 * (never deleted); unchanged texts are kept.
 *
 * @returns {{added:number, removed:number, kept:number}}
 */
export function syncBriefSectionToLedger(state, space, field, texts, options = {}) {
  const kind = field === 'decisions' ? 'decision' : 'constraint'
  const viewKinds = field === 'decisions' ? ['decision', 'correction'] : ['constraint']
  const scope = { type: 'space', id: space.id }
  const origin = options.origin ?? 'user-edit'
  const closeReason = options.closeReason ?? 'user-edit'
  const at = nowIso()
  const active = (state.ledger ?? []).filter(
    (entry) =>
      entry &&
      entry.status === 'active' &&
      viewKinds.includes(entry.kind) &&
      isSpaceScope(entry.scope, space.id),
  )
  const desired = []
  const seen = new Set()
  for (const raw of Array.isArray(texts) ? texts : []) {
    const text = singleLine(raw)
    if (!text) continue
    const key = normalizeFactText(text)
    if (seen.has(key)) continue
    seen.add(key)
    desired.push(text)
  }
  const existingByText = new Map(active.map((entry) => [normalizeFactText(entry.text), entry]))
  let added = 0
  let removed = 0
  let kept = 0
  for (const text of desired) {
    if (existingByText.has(normalizeFactText(text))) {
      kept += 1
      continue
    }
    if (findActiveDuplicate(state, { kind, scope, text })) {
      kept += 1
      continue
    }
    if (activeLedgerCount(state) >= LEDGER_ACTIVE_LIMIT) {
      throw new Error(
        `LEDGER_LIMIT: 账本已有 ${LEDGER_ACTIVE_LIMIT} 条现行条目，达到硬上限。请先合并或关闭旧条目。`,
      )
    }
    const entry = createLedgerEntry({
      kind,
      text,
      scope,
      origin,
      status: 'active',
      sourceMessageId: null,
      sourceQuote: null,
      evidenceRef: null,
    })
    state.ledger.push(entry)
    bumpLedgerRevision(state)
    added += 1
  }
  for (const entry of active) {
    if (seen.has(normalizeFactText(entry.text))) continue
    entry.status = 'superseded'
    entry.supersededBy = null
    entry.closeReason = closeReason
    entry.closedAt = at
    entry.updatedAt = at
    entry.revision = (Number.isInteger(entry.revision) ? entry.revision : 1) + 1
    bumpLedgerRevision(state)
    removed += 1
  }
  renderSpaceViews(state, space)
  return { added, removed, kept }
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
  return {
    version: STATE_VERSION,
    createdAt: at,
    updatedAt: at,
    ledgerRevision: 0,
    spaces: {},
    ledger: [],
    miner: { cursors: {}, failures: {}, lastRunAt: null },
    reconcile: null,
  }
}

/** Coerce a stored document into the current shape without dropping unknown data. */
export function normalizeState(raw) {
  const base = raw && typeof raw === 'object' ? raw : {}
  // A stored v1 document stays v1 until the migration script explicitly runs;
  // context management then refuses to write and the legacy tools keep working.
  const storedVersion = Number.isInteger(base.version) && base.version >= 1 ? base.version : STATE_VERSION
  const state = {
    ...base,
    version: Math.min(storedVersion, STATE_VERSION),
    createdAt: typeof base.createdAt === 'string' ? base.createdAt : nowIso(),
    updatedAt: typeof base.updatedAt === 'string' ? base.updatedAt : nowIso(),
    spaces: base.spaces && typeof base.spaces === 'object' ? base.spaces : {},
    ledger: Array.isArray(base.ledger) ? base.ledger : [],
    ledgerRevision: Number.isInteger(base.ledgerRevision)
      ? base.ledgerRevision
      : Array.isArray(base.ledger)
        ? base.ledger.length
        : 0,
    miner:
      base.miner && typeof base.miner === 'object'
        ? { cursors: {}, failures: {}, lastRunAt: null, ...base.miner }
        : { cursors: {}, failures: {}, lastRunAt: null },
    reconcile: base.reconcile && typeof base.reconcile === 'object' ? base.reconcile : null,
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
  for (const entry of state.ledger) {
    if (!entry || typeof entry !== 'object') continue
    if (!Array.isArray(entry.supersedes)) entry.supersedes = []
    if (!Array.isArray(entry.alternatives)) entry.alternatives = []
    if (typeof entry.status !== 'string') entry.status = 'active'
    if (typeof entry.revision !== 'number' || !Number.isFinite(entry.revision)) entry.revision = 1
    if (typeof entry.text !== 'string') entry.text = String(entry.text ?? '')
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
  if (Array.isArray(options.sections) && options.sections.length) {
    const wanted = new Set(options.sections)
    const titleKey = {
      '## 最新进展': 'progress',
      '## 推进建议': 'suggestions',
      '## 约定': 'conventions',
      '## 已定事项': 'decisions',
      '## 进展': 'log',
      '## 待定问题': 'openQuestions',
      '## 下一步': 'nextSteps',
    }
    const head = []
    const blocks = []
    for (const line of lines) {
      if (line.startsWith('## ')) blocks.push({ title: line, lines: [line] })
      else if (blocks.length) blocks.at(-1).lines.push(line)
      else head.push(line)
    }
    const kept = blocks.filter((block) => {
      const key = titleKey[block.title]
      if (key) return wanted.has(key)
      if (block.title.startsWith('## 任务')) return wanted.has('tasks')
      if (block.title.startsWith('## 最近核对')) return wanted.has('verifications')
      return false
    })
    return [...head, ...kept.flatMap((block) => block.lines)].join('\n').replace(/\n{3,}/g, '\n\n').trim()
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
  if (entry.scope) meta.push(`范围 ${shortScope(entry.scope)}`)
  if (entry.askedCount !== undefined) meta.push(`问过 ${entry.askedCount} 次`)
  if (entry.expiresAt) meta.push(`到期 ${entry.expiresAt}${isExpired(entry) ? '（已过期）' : ''}`)
  if (entry.origin) meta.push(`来源 ${entry.origin}`)
  meta.push(entry.status)
  const lines = [`- **${entry.text}**（${entry.id}）· ${meta.join(' · ')}`]
  if (entry.sourceQuote) {
    const source = [entry.sourceConversation, entry.sourceMessageId, entry.evidenceRef ? `证据 ${entry.evidenceRef}` : undefined]
      .filter(Boolean)
      .join(' · ')
    lines.push(`  - 出处：用户原话「${entry.sourceQuote}」${source ? `（${source}）` : ''}`)
  }
  if (entry.rationale) lines.push(`  - 理由：${entry.rationale}`)
  if (entry.alternatives?.length) lines.push(`  - 已否决：${entry.alternatives.join('；')}`)
  if (entry.supersedes?.length) lines.push(`  - 取代：${entry.supersedes.join('、')}`)
  if (entry.supersededBy) lines.push(`  - 已被取代：${entry.supersededBy}`)
  if (entry.evidenceNote) lines.push(`  - 证据说明：${entry.evidenceNote}`)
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

/**
 * Process-wide write lock table keyed by data directory. Several store
 * instances share the same `state.json` (tools, UI host, context service and
 * miner), so an instance-local promise chain would lose updates.
 */
const STORE_LOCK = Symbol.for('dsh-personal-bot.store-lock')
function storeLockTable() {
  let table = globalThis[STORE_LOCK]
  if (!(table instanceof Map)) {
    table = new Map()
    globalThis[STORE_LOCK] = table
  }
  return table
}

/** Durable coordinator memory. All writes are serialized per data directory. */
export class MemoryStore {
  #dir
  #file
  #state = null
  #mtime = 0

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
    // A missing file is never cached as "known empty": another process may
    // create and lose state between two reads, and that must surface as an
    // error rather than a stale empty snapshot.
    this.#mtime = mtime > 0 ? mtime : -1
    return this.#state
  }

  async #load() {
    let raw
    try {
      raw = await fs.readFile(this.#file, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      const verdict = await classifyMissingState(this.#dir)
      if (verdict.kind === 'fresh') return emptyState()
      const latestBackup = await latestStateBackup(this.#dir)
      const logPath = path.join(this.#dir, STATE_ERROR_LOG)
      const recovery = latestBackup
        ? `可从备份恢复：${latestBackup}`
        : '未找到可用备份；请先保留数据目录并排查。'
      const message =
        `状态文件 state.json 不存在，但数据目录已有历史数据（${verdict.evidence.join('、')}）。` +
        `已停止读取，未当作空状态。${recovery}`
      await this.#recordStateError('STATE_MISSING', message)
      throw new StateStoreError('STATE_MISSING', message, {
        directory: this.#dir,
        latestBackup,
        logPath,
      })
    }
    let state
    try {
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new SyntaxError('state root is not an object')
      }
      if (!('version' in parsed) && !('spaces' in parsed) && !('ledger' in parsed)) {
        throw new SyntaxError('state has no recognizable fields')
      }
      state = normalizeState(parsed)
    } catch {
      const corruptPath = `${this.#file}.corrupt-${hashText(raw).slice(0, 12)}`
      await fs.mkdir(this.#dir, { recursive: true }).catch(() => {})
      let preserved = false
      try {
        if (!(await pathExists(corruptPath))) await fs.copyFile(this.#file, corruptPath)
        preserved = true
      } catch {
        /* the original file is still in place; the error below explains it */
      }
      const latestBackup = await latestStateBackup(this.#dir)
      const recovery = latestBackup
        ? `可从备份恢复：${latestBackup}`
        : '未找到可用备份；请先保留数据文件并排查。'
      const message =
        `状态文件无法解析；原文件${preserved ? `已保留并复制到 ${corruptPath}` : '仍在原位置'}。` +
        `已停止读取，未当作空状态。${recovery}`
      await this.#recordStateError('STATE_CORRUPT', message)
      throw new StateStoreError('STATE_CORRUPT', message, {
        directory: this.#dir,
        backupPath: preserved ? corruptPath : null,
        latestBackup,
        logPath: path.join(this.#dir, STATE_ERROR_LOG),
      })
    }
    await this.#ensureMarker()
    return state
  }

  /**
   * Serialize one read-modify-write cycle across every instance sharing this
   * directory. The draft is read from disk under the lock and committed only
   * on success.
   */
  async mutate(operation) {
    const table = storeLockTable()
    const previous = table.get(this.#dir) ?? Promise.resolve()
    const run = previous.then(async () => {
      // Read from disk, not the instance cache: another instance may have
      // committed between our last read and this lock acquisition.
      const current = await this.#load()
      const draft = structuredClone(current)
      const result = await operation(draft)
      draft.updatedAt = nowIso()
      await this.#persist(draft)
      this.#state = draft
      this.#mtime = -1
      return result
    })
    const tail = run.then(
      () => undefined,
      () => undefined,
    )
    table.set(this.#dir, tail)
    try {
      return await run
    } finally {
      if (table.get(this.#dir) === tail) table.delete(this.#dir)
    }
  }

  /** Append an incident line and surface it on the host console. */
  async #recordStateError(code, message) {
    const line = `${JSON.stringify({ at: nowIso(), code, message })}\n`
    await fs.mkdir(this.#dir, { recursive: true }).catch(() => {})
    await fs.appendFile(path.join(this.#dir, STATE_ERROR_LOG), line, 'utf8').catch(() => {})
    console.error(`personal-bot: ${code}: ${message}`)
  }

  /** Best-effort marker so a later missing state is never mistaken for a fresh install. */
  async #ensureMarker() {
    const marker = path.join(this.#dir, STATE_MARKER)
    if (await pathExists(marker)) return
    try {
      await fs.mkdir(this.#dir, { recursive: true })
      await fs.writeFile(marker, `${JSON.stringify({ at: nowIso() })}\n`, { flag: 'wx' })
    } catch (error) {
      if (error?.code !== 'EEXIST') {
        console.warn(`personal-bot: could not write state marker: ${String(error?.message ?? error)}`)
      }
    }
  }

  /**
   * Copy the current state before any write. A failed backup aborts the write;
   * writing without a recoverable prior copy is the one unacceptable outcome.
   */
  async #backupBeforeWrite() {
    let exists = true
    try {
      await fs.stat(this.#file)
    } catch (error) {
      if (error?.code === 'ENOENT') {
        exists = false
      } else {
        const message = `写盘前无法检查 state.json，已中止写入：${String(error?.message ?? error)}`
        await this.#recordStateError('STORE_BACKUP_FAILED', message)
        throw new StateStoreError('STORE_BACKUP_FAILED', message, { directory: this.#dir })
      }
    }
    if (!exists) return null
    const backupDir = path.join(
      this.#dir,
      '.backup',
      `${AUTO_BACKUP_PREFIX}${backupStamp()}-${randomUUID().slice(0, 4)}`,
    )
    try {
      await fs.mkdir(backupDir, { recursive: true })
      await fs.copyFile(this.#file, path.join(backupDir, 'state.json'))
      return backupDir
    } catch (error) {
      await fs.rm(backupDir, { recursive: true, force: true }).catch(() => {})
      const message = `写盘前备份失败，已中止写入 state.json：${String(error?.message ?? error)}`
      await this.#recordStateError('STORE_BACKUP_FAILED', message)
      throw new StateStoreError('STORE_BACKUP_FAILED', message, {
        directory: this.#dir,
        backupDir,
      })
    }
  }

  /** Keep only the newest auto backups; failure to prune never blocks a write. */
  async #pruneAutoBackups() {
    const root = path.join(this.#dir, '.backup')
    let entries
    try {
      entries = await fs.readdir(root, { withFileTypes: true })
    } catch {
      return
    }
    const names = entries
      .filter((entry) => entry.isDirectory() && entry.name.startsWith(AUTO_BACKUP_PREFIX))
      .map((entry) => entry.name)
      .sort()
    const removeCount = Math.max(0, names.length - AUTO_BACKUP_LIMIT)
    for (const name of names.slice(0, removeCount)) {
      await fs.rm(path.join(root, name), { recursive: true, force: true }).catch((error) => {
        console.warn(`personal-bot: could not prune backup ${name}: ${String(error?.message ?? error)}`)
      })
    }
  }

  async #persist(state) {
    await fs.mkdir(this.#dir, { recursive: true })
    await this.#backupBeforeWrite()
    const tmp = `${this.#file}.${process.pid}.${Date.now()}.tmp`
    const body = `${JSON.stringify(state, null, 2)}\n`
    await fs.writeFile(tmp, body, 'utf8')
    // Rename is safe only after the temp file parses back to the same shape.
    const check = JSON.parse(await fs.readFile(tmp, 'utf8'))
    if (check?.version !== state.version) {
      await fs.rm(tmp, { force: true })
      throw new Error('STORE_WRITE_INVALID: 临时状态文件校验失败，未覆盖 state.json。')
    }
    try {
      await fs.rename(tmp, this.#file)
    } catch (error) {
      // Never delete the live file first: a failed overwrite must leave the
      // previous state (and its backup) intact.
      try {
        await fs.copyFile(tmp, this.#file)
        await fs.rm(tmp, { force: true })
      } catch {
        await fs.rm(tmp, { force: true }).catch(() => {})
        throw new Error(
          `STORE_WRITE_FAILED: 无法替换 state.json，原文件保持不变：${String(error?.message ?? error)}`,
        )
      }
    }
    await this.#ensureMarker()
    await this.#pruneAutoBackups()
  }

  /**
   * Import a hand-edited brief mirror. A recognized edit replaces the stored
   * sections, bumps the revision and rewrites the canonical mirror. A file that
   * is not a recognizable brief is backed up once and then repaired from JSON.
   */
  async syncSpaceEdits(space, state = null) {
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
    const { decisions, conventions, ...rest } = fields
    space.brief = { ...space.brief, ...rest }
    if (state && state.version >= 2) {
      // `已定事项` / `约定` are ledger views: a hand edit is a set replacement,
      // never a second independent fact store.
      if (Array.isArray(decisions)) {
        syncBriefSectionToLedger(state, space, 'decisions', decisions, { origin: 'user-edit' })
      }
      if (Array.isArray(conventions)) {
        syncBriefSectionToLedger(state, space, 'conventions', conventions, { origin: 'user-edit' })
      }
      renderSpaceViews(state, space)
    } else {
      if (Array.isArray(decisions)) space.brief.decisions = decisions
      if (Array.isArray(conventions)) space.brief.conventions = conventions
    }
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
  const supersedes = Array.isArray(input.supersedes) ? input.supersedes.filter(Boolean) : []
  if (input.kind === 'correction' && supersedes.length === 0 && !input.replaces) {
    throw new Error('correction（纠正）必须 supersedes 一个现有条目，或保留 replaces 记录被否定的旧做法。')
  }
  const at = nowIso()
  const scope = input.scope === undefined || input.scope === null ? null : normalizeScope(input.scope)
  return {
    id: newId('lg'),
    kind: input.kind,
    text: input.text,
    ...(input.rationale ? { rationale: input.rationale } : {}),
    ...(Array.isArray(input.alternatives) && input.alternatives.length
      ? { alternatives: input.alternatives }
      : {}),
    ...(scope ? { scope } : {}),
    status: input.status ?? 'active',
    supersedes,
    supersededBy: null,
    ...(input.sourceConversation ? { sourceConversation: input.sourceConversation } : {}),
    ...(input.sourceMessageId ? { sourceMessageId: input.sourceMessageId } : {}),
    ...(input.sourceQuote ? { sourceQuote: input.sourceQuote } : {}),
    ...(input.evidenceRef ? { evidenceRef: input.evidenceRef } : {}),
    ...(input.evidenceNote ? { evidenceNote: input.evidenceNote } : {}),
    origin: input.origin ?? 'user',
    ...(input.confidence === undefined || input.confidence === null ? {} : { confidence: input.confidence }),
    ...(input.replaces ? { replaces: input.replaces, legacyReplaces: input.replaces } : {}),
    ...(input.expiresAt ? { expiresAt: input.expiresAt } : {}),
    ...(input.note ? { note: input.note } : {}),
    ...(input.kind === 'open_question' ? { askedCount: input.askedCount ?? 0 } : {}),
    createdAt: at,
    updatedAt: at,
    closedAt: null,
    closeReason: null,
    revision: 1,
  }
}

/** Count active ledger entries (candidate facts are not authoritative). */
export function activeLedgerCount(state) {
  return (state?.ledger ?? []).filter((entry) => entry?.status === 'active').length
}

/**
 * Append one entry, enforcing uniqueness and the active hard cap.
 * A duplicate returns the existing entry with `duplicate:true` instead of
 * writing a second authoritative record.
 */
export function appendLedgerEntry(state, entry) {
  const duplicate = findActiveDuplicate(state, entry)
  if (duplicate) return { entry: duplicate, duplicate: true }
  if (activeLedgerCount(state) >= LEDGER_ACTIVE_LIMIT) {
    throw new Error(
      `LEDGER_LIMIT: 账本已有 ${LEDGER_ACTIVE_LIMIT} 条现行条目，达到硬上限。请先合并或关闭旧条目，不要静默丢弃或继续追加。`,
    )
  }
  state.ledger.push(entry)
  bumpLedgerRevision(state)
  return { entry, duplicate: false }
}

/** Mark an entry closed without deleting its text. */
export function closeLedgerEntry(state, entry, reason, options = {}) {
  const at = nowIso()
  entry.status = options.status ?? 'done'
  entry.closeReason = reason
  if (options.answer) entry.note = [entry.note, `用户答复：${options.answer}`].filter(Boolean).join('；')
  entry.closedAt = at
  entry.updatedAt = at
  entry.revision = (Number.isInteger(entry.revision) ? entry.revision : 1) + 1
  bumpLedgerRevision(state)
  return entry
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
