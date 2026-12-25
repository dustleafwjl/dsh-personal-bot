/**
 * Pure v1 → v2 state migration. The CLI in `scripts/migrate-context.mjs`
 * owns backups, atomic writes and the dry-run/apply switch; this module keeps
 * the transformation testable without filesystem side effects.
 */
import { createHash, randomUUID } from 'node:crypto'
import {
  STATE_VERSION,
  createLedgerEntry,
  normalizeFactText,
  nowIso,
  renderSpaceViews,
  scopeKeyOf,
} from './store.js'

export const MIGRATION_BACKUP_PREFIX = 'context-v2-'

/** Map a legacy free-text scope without losing information. */
export function migrateScope(scope, spaceId) {
  if (scope && typeof scope === 'object') return scope
  const text = String(scope ?? '').trim()
  if (!text) return { type: 'global', id: null }
  if (text === spaceId) return { type: 'space', id: spaceId }
  if (text === 'all' || text === 'global') return { type: 'global', id: null }
  if (text.startsWith('space:')) return { type: 'space', id: text.slice('space:'.length) }
  if (text.startsWith('project:')) return { type: 'project', id: text.slice('project:'.length) }
  if (/^[A-Za-z]:[\\/]/.test(text) || text.startsWith('/') || text.includes('/') || text.includes('\\')) {
    return { type: 'project', id: text }
  }
  return { type: 'label', id: text }
}

function hashOf(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex')
}

let seed = 0
function migrationId() {
  seed += 1
  return `lg_${createHash('sha256').update(`migration-${seed}-${randomUUID()}`).digest('hex').slice(0, 10)}`
}

/**
 * Transform a raw v1 document. Idempotent for `version >= 2`.
 * @returns {{state:object, changed:boolean, stats:object}}
 */
export function migrateStateV1ToV2(raw, options = {}) {
  const at = options.now ?? nowIso()
  if (!raw || typeof raw !== 'object') throw new Error('MIGRATION_FAILED: state.json 不可读')
  if (Number(raw.version) >= 2) {
    return {
      state: raw,
      changed: false,
      stats: { spaces: Object.keys(raw.spaces ?? {}).length, decisions: 0, constraints: 0, legacyReplaces: 0 },
    }
  }
  const state = {
    ...raw,
    version: STATE_VERSION,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : at,
    updatedAt: at,
    spaces: raw.spaces && typeof raw.spaces === 'object' ? raw.spaces : {},
    ledger: Array.isArray(raw.ledger) ? raw.ledger : [],
  }
  const stats = { spaces: 0, decisions: 0, constraints: 0, legacyReplaces: 0 }
  const seen = new Set()
  const canAdd = (kind, scope, text) => {
    const key = `${kind}|${scopeKeyOf(scope)}|${normalizeFactText(text)}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }

  for (const space of Object.values(state.spaces)) {
    if (!space || typeof space !== 'object') continue
    stats.spaces += 1
    space.brief ??= {}
    space.brief.decisions = Array.isArray(space.brief.decisions) ? space.brief.decisions : []
    space.brief.conventions = Array.isArray(space.brief.conventions) ? space.brief.conventions : []
    const scope = { type: 'space', id: space.id }
    for (const text of space.brief.decisions) {
      if (typeof text !== 'string' || !text.trim()) continue
      if (!canAdd('decision', scope, text)) continue
      const entry = createLedgerEntry({
        kind: 'decision',
        text: text.trim(),
        scope,
        origin: 'migration',
        status: 'active',
        sourceMessageId: null,
        sourceQuote: null,
        evidenceRef: null,
      })
      entry.id = migrationId()
      entry.createdAt = at
      entry.updatedAt = at
      state.ledger.push(entry)
      stats.decisions += 1
    }
    for (const text of space.brief.conventions) {
      if (typeof text !== 'string' || !text.trim()) continue
      if (!canAdd('constraint', scope, text)) continue
      const entry = createLedgerEntry({
        kind: 'constraint',
        text: text.trim(),
        scope,
        origin: 'migration',
        status: 'active',
        sourceMessageId: null,
        sourceQuote: null,
        evidenceRef: null,
      })
      entry.id = migrationId()
      entry.createdAt = at
      entry.updatedAt = at
      state.ledger.push(entry)
      stats.constraints += 1
    }
  }

  for (const entry of state.ledger) {
    if (!entry || typeof entry !== 'object') continue
    if (typeof entry.scope !== 'object' || entry.scope === null) {
      const ownerSpace = Object.values(state.spaces).find((space) =>
        (space.brief?.decisions ?? []).includes(entry.text) ||
        (space.brief?.conventions ?? []).includes(entry.text),
      )
      entry.scope = migrateScope(entry.scope, ownerSpace?.id ?? null)
    }
    if (entry.replaces) {
      entry.legacyReplaces = entry.replaces
      stats.legacyReplaces += 1
    }
    if (!Array.isArray(entry.supersedes)) entry.supersedes = []
    entry.supersededBy ??= null
    entry.sourceMessageId ??= null
    entry.sourceQuote ??= null
    entry.evidenceRef ??= null
    entry.revision = Number.isInteger(entry.revision) ? entry.revision : 1
    entry.status ??= 'active'
    entry.origin ??= 'migration'
    entry.createdAt ??= at
    entry.updatedAt ??= at
  }

  state.ledgerRevision = state.ledger.length
  state.miner = { cursors: {}, failures: {}, lastRunAt: null }
  state.reconcile = null

  for (const space of Object.values(state.spaces)) {
    if (!space || typeof space !== 'object') continue
    renderSpaceViews(state, space)
    space.briefHash = null
    space.revision = (Number.isInteger(space.revision) ? space.revision : 0) + 1
    space.updatedAt = at
    space.briefHash = null
  }
  return { state, changed: true, stats }
}

/** Validate the migrated views against the ledger. */
export function validateMigration(state) {
  const errors = []
  for (const space of Object.values(state?.spaces ?? {})) {
    const active = (state.ledger ?? []).filter(
      (entry) =>
        entry?.status === 'active' &&
        scopeKeyOf(entry.scope) === `space:${space.id}` &&
        ['decision', 'correction'].includes(entry.kind),
    )
    const view = (space.brief?.decisions ?? []).map(normalizeFactText).sort()
    const ledger = active.map((entry) => normalizeFactText(entry.text)).sort()
    if (JSON.stringify(view) !== JSON.stringify(ledger)) {
      errors.push(`事项 ${space.id} 的已定事项与账本不一致（账本 ${ledger.length} / 简报 ${view.length}）`)
    }
    const constraints = (state.ledger ?? []).filter(
      (entry) =>
        entry?.status === 'active' &&
        scopeKeyOf(entry.scope) === `space:${space.id}` &&
        entry.kind === 'constraint',
    )
    const cView = (space.brief?.conventions ?? []).map(normalizeFactText).sort()
    const cLedger = constraints.map((entry) => normalizeFactText(entry.text)).sort()
    if (JSON.stringify(cView) !== JSON.stringify(cLedger)) {
      errors.push(`事项 ${space.id} 的约定与账本不一致（账本 ${cLedger.length} / 简报 ${cView.length}）`)
    }
  }
  return { ok: errors.length === 0, errors }
}
