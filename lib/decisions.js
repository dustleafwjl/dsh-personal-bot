/**
 * Decision facts: validation and write operations shared by the model tools
 * and the HTTP routes.
 *
 * Every write goes through `MemoryStore.mutate`; this module only mutates the
 * draft it is handed, so a rejected write never reaches disk. Errors carry a
 * stable code (`DECISION_*`, `LEDGER_LIMIT`) as the message prefix, which is
 * what the tests and the HTTP layer assert.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  LEDGER_ACTIVE_LIMIT,
  LEDGER_TEXT_MAX,
  appendLedgerEntry,
  bumpLedgerRevision,
  closeLedgerEntry,
  createLedgerEntry,
  findActiveDuplicate,
  normalizeFactText,
  normalizeScope,
  nowIso,
  renderSpaceViews,
  requireLedgerEntry,
  scopeKeyOf,
} from './store.js'

export const DECISION_TEXT_MAX = LEDGER_TEXT_MAX
export const DECISION_ACTIVE_LIMIT = LEDGER_ACTIVE_LIMIT
export const DECISION_ORIGINS = ['user', 'assistant', 'auto', 'migration', 'user-edit']
export const DECISION_STATUSES = ['active', 'candidate', 'superseded', 'shelved', 'done']

/** A model/UI readable validation failure with a stable code. */
export class DecisionError extends Error {
  constructor(code, message) {
    super(`${code}: ${message}`)
    this.name = 'DecisionError'
    this.code = code
  }
}

function fail(code, message) {
  throw new DecisionError(code, message)
}

/** Reject non-strings and empty/oversized decision text. */
export function validateDecisionText(value, code = 'DECISION_TEXT_INVALID') {
  if (typeof value !== 'string') fail(code, '决定正文必须是字符串')
  const text = value.trim()
  if (!text) fail(code, '决定正文不能为空')
  if (text.length > DECISION_TEXT_MAX) fail(code, `决定正文不能超过 ${DECISION_TEXT_MAX} 字`)
  return text
}

/** Validate the optional rationale / alternatives envelope. */
export function validateDecisionEnvelope({ rationale, alternatives } = {}) {
  if (rationale !== undefined && rationale !== null) {
    if (typeof rationale !== 'string') fail('DECISION_TEXT_INVALID', 'rationale 必须是字符串')
    if (rationale.trim().length > 500) fail('DECISION_TEXT_INVALID', 'rationale 不能超过 500 字')
  }
  if (alternatives !== undefined && alternatives !== null) {
    if (!Array.isArray(alternatives)) fail('DECISION_TEXT_INVALID', 'alternatives 必须是字符串数组')
    if (alternatives.length > 5) fail('DECISION_TEXT_INVALID', 'alternatives 最多 5 条')
    for (const item of alternatives) {
      if (typeof item !== 'string') fail('DECISION_TEXT_INVALID', 'alternatives 必须是字符串数组')
      if (item.trim().length > 200) fail('DECISION_TEXT_INVALID', 'alternatives 每条不能超过 200 字')
    }
  }
}

/**
 * Normalize a decision scope. Unlike the legacy ledger `scope` string, a new
 * decision must name a global, existing space, or an existing absolute project
 * path; `label` is migration-only.
 */
export async function resolveDecisionScope(state, rawScope, options = {}) {
  const { allowLabel = false, pathExists = defaultPathExists } = options
  if (rawScope === undefined || rawScope === null) {
    fail('DECISION_SCOPE_INVALID', '决定必须带 scope（all / space:<id> / project:<绝对路径>）')
  }
  if (typeof rawScope === 'string') {
    const text = rawScope.trim()
    if (!text) fail('DECISION_SCOPE_INVALID', 'scope 不能为空')
    if (text === 'all' || text === 'global') return { type: 'global', id: null }
    if (text.startsWith('space:')) {
      const id = text.slice('space:'.length).trim()
      if (!id || !state.spaces?.[id]) {
        fail('DECISION_SCOPE_INVALID', `scope 指向的事项不存在：${id || '(空)'}`)
      }
      return { type: 'space', id }
    }
    if (text.startsWith('project:')) {
      return resolveProjectScope(state, text.slice('project:'.length).trim(), pathExists)
    }
    if (allowLabel) return { type: 'label', id: text }
    fail('DECISION_SCOPE_INVALID', 'scope 只接受 all / space:<事项 ID> / project:<绝对路径>；不再写入 label')
  }
  const normalized = normalizeScope(rawScope)
  if (!normalized) fail('DECISION_SCOPE_INVALID', 'scope 必须是 {type, id} 对象')
  if (normalized.type === 'global') return normalized
  if (normalized.type === 'space') {
    if (!state.spaces?.[normalized.id]) {
      fail('DECISION_SCOPE_INVALID', `scope 指向的事项不存在：${normalized.id}`)
    }
    return normalized
  }
  if (normalized.type === 'project') return resolveProjectScope(state, normalized.id, pathExists)
  if (normalized.type === 'label' && allowLabel) return normalized
  fail('DECISION_SCOPE_INVALID', 'label 只用于迁移数据，不能用于新写入')
}

async function defaultPathExists(candidate) {
  try {
    const stat = await fs.stat(candidate)
    return stat.isDirectory() || stat.isFile()
  } catch {
    return false
  }
}

async function resolveProjectScope(_state, id, pathExists) {
  if (!id || !path.isAbsolute(id)) {
    fail('DECISION_SCOPE_INVALID', 'project scope 必须是绝对路径')
  }
  if (!(await pathExists(id))) {
    fail('DECISION_SCOPE_INVALID', `project scope 路径不存在：${id}`)
  }
  return { type: 'project', id }
}

/**
 * Validate provenance. Automatic/assistant writes need a real message or an
 * evidence ref; a quote must be a verbatim substring of the cited message.
 *
 * @param {object} input
 * @param {Array<{id:string,text:string}>|null} input.messages user messages of
 *   the source conversation when they could be read
 */
export function validateDecisionSource(input, messages = null) {
  const origin = input.origin ?? 'assistant'
  const sourceMessageId = optionalText(input.sourceMessageId, 200, 'sourceMessageId')
  const sourceQuote = optionalText(input.sourceQuote, 200, 'sourceQuote')
  const evidenceRef = optionalText(input.evidenceRef, 200, 'evidenceRef')
  if ((origin === 'assistant' || origin === 'auto') && !sourceMessageId && !evidenceRef) {
    fail('DECISION_SOURCE_REQUIRED', '自动/助手写入必须带 sourceMessageId 或 evidenceRef')
  }
  if (sourceMessageId && Array.isArray(messages) && messages.length > 0) {
    if (!messages.some((message) => String(message.id) === String(sourceMessageId))) {
      fail('DECISION_SOURCE_REQUIRED', `来源会话里没有消息 ${sourceMessageId}`)
    }
  }
  if (!sourceQuote) return { origin, sourceMessageId, sourceQuote: null, evidenceRef }
  if (!Array.isArray(messages) || messages.length === 0) {
    if (origin === 'auto' || origin === 'assistant') {
      fail('DECISION_SOURCE_REQUIRED', '无法核对 sourceQuote：读不到来源会话的用户消息')
    }
    return { origin, sourceMessageId, sourceQuote, evidenceRef }
  }
  const candidates = sourceMessageId
    ? messages.filter((message) => String(message.id) === String(sourceMessageId))
    : messages
  if (candidates.length === 0) {
    fail('DECISION_SOURCE_REQUIRED', `来源会话里没有消息 ${sourceMessageId}`)
  }
  if (!candidates.some((message) => String(message.text ?? '').includes(sourceQuote))) {
    fail('DECISION_SOURCE_REQUIRED', 'sourceQuote 必须逐字出现在来源用户消息里（大小写、标点、空格敏感）')
  }
  return { origin, sourceMessageId, sourceQuote, evidenceRef }
}

function optionalText(value, max, field) {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') fail('DECISION_TEXT_INVALID', `${field} 必须是字符串`)
  const text = value.trim()
  if (!text) return null
  if (text.length > max) fail('DECISION_TEXT_INVALID', `${field} 不能超过 ${max} 字`)
  return text
}

/** Validate supersede targets: every id must exist and be active. */
export function resolveSupersedeTargets(state, ids = []) {
  if (!Array.isArray(ids)) fail('DECISION_SUPERSEDE_TARGET_MISSING', 'supersedes 必须是 id 数组')
  const targets = []
  for (const id of ids) {
    const target = state.ledger.find((entry) => entry.id === id)
    if (!target) fail('DECISION_SUPERSEDE_TARGET_MISSING', `supersedes 目标不存在：${id}`)
    if (target.status !== 'active') {
      fail('DECISION_SUPERSEDE_TARGET_MISSING', `supersedes 目标不是 active：${id}`)
    }
    if (!['decision', 'correction'].includes(target.kind)) {
      fail('DECISION_SUPERSEDE_TARGET_MISSING', `supersedes 目标不是决定类事实：${id}`)
    }
    targets.push(target)
  }
  return targets
}

function markSuperseded(state, target, newEntry, at) {
  target.status = 'superseded'
  target.supersededBy = newEntry.id
  target.updatedAt = at
  target.revision = (Number.isInteger(target.revision) ? target.revision : 1) + 1
  bumpLedgerRevision(state)
}

/**
 * Create one authoritative decision. Duplicate active facts return the
 * existing id instead of writing a second copy.
 */
export async function addDecision(state, input, options = {}) {
  const {
    allowLabel = false,
    pathExists,
    messages = null,
    defaultOrigin = 'assistant',
  } = options
  const text = validateDecisionText(input.text)
  validateDecisionEnvelope(input)
  const scope = await resolveDecisionScope(state, input.scope, { allowLabel, pathExists })
  const source = validateDecisionSource({ ...input, origin: input.origin ?? defaultOrigin }, messages)
  const targets = resolveSupersedeTargets(state, input.supersedes ?? [])
  const duplicate = findActiveDuplicate(state, { kind: 'decision', scope, text })
  if (duplicate) {
    renderSpaceViews(state, state.spaces?.[scope.type === 'space' ? scope.id : ''])
    return { entry: duplicate, duplicate: true, superseded: [] }
  }
  const entry = createLedgerEntry({
    kind: 'decision',
    text,
    rationale: input.rationale,
    alternatives: input.alternatives,
    scope,
    status: 'active',
    origin: source.origin,
    sourceConversation: input.sourceConversation,
    sourceMessageId: source.sourceMessageId,
    sourceQuote: source.sourceQuote,
    evidenceRef: source.evidenceRef,
    evidenceNote: input.evidenceNote,
    supersedes: targets.map((target) => target.id),
  })
  const appended = appendLedgerEntry(state, entry)
  if (appended.duplicate) return { entry: appended.entry, duplicate: true, superseded: [] }
  const at = nowIso()
  for (const target of targets) markSuperseded(state, target, appended.entry, at)
  if (scope.type === 'space') renderSpaceViews(state, state.spaces[scope.id])
  return { entry: appended.entry, duplicate: false, superseded: targets.map((target) => target.id) }
}

/**
 * Replace one active decision with a new one. The old text is preserved with
 * `supersededBy`; nothing is rewritten in place.
 */
export async function supersedeDecision(state, input, options = {}) {
  const entryId = String(input.entryId ?? '').trim()
  if (!entryId) fail('DECISION_NOT_FOUND', 'entryId 必填')
  if (String(input.reason ?? '').trim().length === 0) {
    fail('DECISION_TEXT_INVALID', 'supersede 必须写 reason')
  }
  const target = state.ledger.find((entry) => entry.id === entryId)
  if (!target) fail('DECISION_NOT_FOUND', `决定不存在：${entryId}`)
  if (target.status !== 'active') fail('DECISION_NOT_ACTIVE', `决定不是 active：${entryId}`)
  const text = validateDecisionText(input.text)
  validateDecisionEnvelope(input)
  const source = validateDecisionSource(
    { ...input, origin: input.origin ?? 'assistant' },
    options.messages ?? null,
  )
  const entry = createLedgerEntry({
    kind: target.kind === 'correction' ? 'correction' : 'decision',
    text,
    rationale: input.rationale ?? target.rationale,
    alternatives: input.alternatives ?? target.alternatives,
    scope: target.scope,
    status: 'active',
    origin: source.origin,
    sourceConversation: input.sourceConversation ?? target.sourceConversation,
    sourceMessageId: source.sourceMessageId,
    sourceQuote: source.sourceQuote,
    evidenceRef: source.evidenceRef ?? target.evidenceRef,
    note: input.reason ? `取代原因：${input.reason}` : undefined,
    supersedes: [target.id],
  })
  const appended = appendLedgerEntry(state, entry)
  if (appended.duplicate) return { entry: appended.entry, duplicated: true, superseded: target.id }
  markSuperseded(state, target, appended.entry, nowIso())
  if (scopeKeyOf(target.scope).startsWith('space:')) {
    renderSpaceViews(state, state.spaces[target.scope.id])
  }
  return { entry: appended.entry, duplicated: false, superseded: target.id }
}

/** Promote a miner candidate to the authoritative active state. */
export async function confirmDecision(state, input, options = {}) {
  const entryId = String(input.entryId ?? '').trim()
  const entry = state.ledger.find((item) => item.id === entryId)
  if (!entry) fail('DECISION_NOT_FOUND', `候选不存在：${entryId}`)
  if (entry.status !== 'candidate' || entry.kind !== 'decision') {
    fail('DECISION_NOT_CANDIDATE', `不是 candidate 决定：${entryId}`)
  }
  const source = validateDecisionSource(
    { ...input, origin: 'user-edit', sourceMessageId: input.sourceMessageId ?? entry.sourceMessageId },
    options.messages ?? null,
  )
  if (input.text !== undefined) entry.text = validateDecisionText(input.text)
  if (source.sourceQuote) entry.sourceQuote = source.sourceQuote
  if (source.sourceMessageId) entry.sourceMessageId = source.sourceMessageId
  entry.status = 'active'
  entry.origin = 'user-edit'
  entry.confidence = null
  entry.updatedAt = nowIso()
  entry.revision = (Number.isInteger(entry.revision) ? entry.revision : 1) + 1
  bumpLedgerRevision(state)
  if (scopeKeyOf(entry.scope).startsWith('space:')) {
    renderSpaceViews(state, state.spaces[normalizeScope(entry.scope).id])
  }
  return { entry }
}

/** Retire a decision/candidate without deleting its text. */
export function retireDecision(state, input) {
  const entryId = String(input.entryId ?? '').trim()
  const entry = state.ledger.find((item) => item.id === entryId)
  if (!entry) fail('DECISION_NOT_FOUND', `决定不存在：${entryId}`)
  if (!['active', 'candidate'].includes(entry.status)) {
    fail('DECISION_NOT_ACTIVE', `决定已经关闭：${entryId}`)
  }
  const reason = String(input.reason ?? '').trim()
  if (!reason) fail('DECISION_TEXT_INVALID', 'retire 必须写 reason')
  closeLedgerEntry(state, entry, reason, { status: 'done' })
  if (scopeKeyOf(entry.scope).startsWith('space:')) {
    renderSpaceViews(state, state.spaces[normalizeScope(entry.scope).id])
  }
  return { entry }
}

/** List decisions for `/decisions` and recall; defaults to active + candidate. */
export function listDecisions(state, { status, scope, limit = 50, kinds = ['decision'] } = {}) {
  const statuses = status ? [status] : ['active', 'candidate']
  const scopeKey = scope === undefined || scope === null ? null : scopeKeyOf(scope)
  const rows = (state.ledger ?? [])
    .filter((entry) => kinds.includes(entry.kind))
    .filter((entry) => statuses.includes(entry.status))
    .filter((entry) => (scopeKey ? scopeKeyOf(entry.scope) === scopeKey : true))
    .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
  return { rows: rows.slice(0, limit), total: rows.length }
}

/**
 * Score ledger facts for `personal_bot_recall` state mode.
 * Matching is plain lowercase substring (no embeddings, no fuzzy matching).
 */
export function scoreStateRecall(state, { query = '', scope, kind, status, since, limit = 5 } = {}) {
  const text = String(query ?? '').trim().toLowerCase()
  const sinceTime = since ? Date.parse(since) : NaN
  const scopeKey = scope === undefined || scope === null ? null : scopeKeyOf(scope)
  const words = text ? [...new Set(text.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1))] : []
  const now = Date.now()
  const scored = []
  for (const entry of state.ledger ?? []) {
    if (!entry || typeof entry !== 'object') continue
    if (kind && entry.kind !== kind) continue
    if (status && entry.status !== status) continue
    if (scopeKey && scopeKeyOf(entry.scope) !== scopeKey) continue
    if (Number.isFinite(sinceTime)) {
      const updated = Date.parse(entry.updatedAt ?? entry.createdAt ?? '')
      if (!Number.isFinite(updated) || updated < sinceTime) continue
    }
    const haystack = [entry.text, entry.sourceQuote, entry.evidenceNote, entry.rationale]
      .filter(Boolean)
      .join('\n')
      .toLowerCase()
    const hits = text ? countOccurrences(haystack, text) : 0
    const overlap = text ? words.filter((word) => haystack.includes(word)).length : 0
    const updated = Date.parse(entry.updatedAt ?? entry.createdAt ?? '')
    const freshness = Number.isFinite(updated) ? Math.max(0, 1 - (now - updated) / (30 * 24 * 3600 * 1000)) : 0
    const score = text ? hits * 3 + overlap + freshness * 0.1 : 0
    if (text && score <= 0) continue
    scored.push({ entry, score })
  }
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    return String(b.entry.updatedAt ?? '').localeCompare(String(a.entry.updatedAt ?? ''))
  })
  const total = scored.length
  return {
    items: scored.slice(0, limit).map(({ entry, score }) => ({
      id: entry.id,
      kind: entry.kind,
      text: String(entry.text ?? '').slice(0, 1200),
      status: entry.status,
      scope: normalizeScope(entry.scope) ?? entry.scope ?? null,
      sourceConversation: entry.sourceConversation ?? null,
      sourceQuote: entry.sourceQuote ?? null,
      sourceMessageId: entry.sourceMessageId ?? null,
      evidenceRef: entry.evidenceRef ?? null,
      score,
    })),
    total,
    hasMore: total > limit,
  }
}

function countOccurrences(haystack, needle) {
  if (!needle) return 0
  let count = 0
  let index = haystack.indexOf(needle)
  while (index !== -1) {
    count += 1
    index = haystack.indexOf(needle, index + needle.length)
  }
  return count
}

/** Active duplicate helper used by the routes for `duplicate:true`. */
export function findDuplicate(state, { kind = 'decision', scope, text }) {
  return findActiveDuplicate(state, { kind, scope, text })
}

export { requireLedgerEntry, normalizeFactText }
