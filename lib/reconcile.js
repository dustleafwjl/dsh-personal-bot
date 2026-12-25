/**
 * Read-only consistency checks for the fact layer.
 *
 * Reconcile reports; it never deletes user text. Reports are stored on
 * `state.reconcile` and appended to `context-log.jsonl` by the caller.
 */
import { LEDGER_ACTIVE_LIMIT, activeFactEntries, normalizeFactText, normalizeScope, nowIso, scopeKeyOf } from './store.js'

export function reconcileState(state, options = {}) {
  const at = options.at ?? nowIso()
  const spaces = Object.values(state?.spaces ?? {})
  const ledger = state?.ledger ?? []
  const active = ledger.filter((entry) => entry?.status === 'active')
  const verificationIds = new Set(
    spaces.flatMap((space) => (space.verifications ?? []).map((record) => record.id)),
  )

  const duplicates = []
  const groups = new Map()
  for (const entry of active) {
    if (!['decision', 'correction'].includes(entry.kind)) continue
    const key = `${entry.kind}|${scopeKeyOf(entry.scope)}|${normalizeFactText(entry.text)}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(entry.id)
  }
  for (const [key, ids] of groups) {
    if (ids.length > 1) duplicates.push({ key, ids })
  }

  const orphans = []
  for (const entry of ledger) {
    for (const targetId of entry.supersedes ?? []) {
      if (!ledger.some((candidate) => candidate.id === targetId)) {
        orphans.push({ entryId: entry.id, field: 'supersedes', targetId })
      }
    }
    if (entry.supersededBy) {
      const target = ledger.find((candidate) => candidate.id === entry.supersededBy)
      if (!target) orphans.push({ entryId: entry.id, field: 'supersededBy', targetId: entry.supersededBy })
      else if (!['active', 'superseded'].includes(target.status)) {
        orphans.push({ entryId: entry.id, field: 'supersededBy', targetId: entry.supersededBy, reason: 'not-active' })
      }
    }
    if (entry.evidenceRef && /^vr_/.test(entry.evidenceRef) && !verificationIds.has(entry.evidenceRef)) {
      orphans.push({ entryId: entry.id, field: 'evidenceRef', targetId: entry.evidenceRef })
    }
  }

  const viewMismatch = []
  for (const space of spaces) {
    const facts = activeFactEntries(state).filter(
      (entry) => scopeKeyOf(entry.scope) === `space:${space.id}`,
    )
    const desiredDecisions = facts
      .filter((entry) => entry.kind === 'decision' || entry.kind === 'correction')
      .map((entry) => normalizeFactText(entry.text))
      .sort()
    const desiredConventions = facts
      .filter((entry) => entry.kind === 'constraint')
      .map((entry) => normalizeFactText(entry.text))
      .sort()
    const viewDecisions = [...(space.brief?.decisions ?? [])].map(normalizeFactText).sort()
    const viewConventions = [...(space.brief?.conventions ?? [])].map(normalizeFactText).sort()
    if (JSON.stringify(desiredDecisions) !== JSON.stringify(viewDecisions)) {
      viewMismatch.push({
        spaceId: space.id,
        field: 'decisions',
        ledgerCount: desiredDecisions.length,
        viewCount: viewDecisions.length,
      })
    }
    if (JSON.stringify(desiredConventions) !== JSON.stringify(viewConventions)) {
      viewMismatch.push({
        spaceId: space.id,
        field: 'conventions',
        ledgerCount: desiredConventions.length,
        viewCount: viewConventions.length,
      })
    }
  }

  const candidateCount = ledger.filter((entry) => entry?.status === 'candidate').length
  const activeCount = active.length
  const candidateOver = candidateCount > 50
  const activeOver = activeCount > LEDGER_ACTIVE_LIMIT
  const ok =
    duplicates.length === 0 &&
    orphans.length === 0 &&
    viewMismatch.length === 0 &&
    !candidateOver &&
    !activeOver
  return {
    at,
    ok,
    duplicates,
    orphans,
    viewMismatch,
    candidateCount,
    activeCount,
    candidateOver,
    activeOver,
  }
}

/** Persist the report on the state; never mutates ledger facts. */
export async function runReconcile(store, options = {}) {
  return store.mutate((state) => {
    const report = reconcileState(state, options)
    state.reconcile = report
    return report
  })
}

/** Compact rendering for `personal_bot_state_check`. */
export function formatReconcileReport(report) {
  const lines = [
    `对账${report.ok ? '通过' : '发现问题'}：${report.at}`,
    `- 现行条目：${report.activeCount}；候选：${report.candidateCount}`,
  ]
  if (report.duplicates.length) {
    lines.push(`- 重复 active：${report.duplicates.length} 组`)
    for (const item of report.duplicates.slice(0, 5)) lines.push(`  - ${item.ids.join('、')}`)
  }
  if (report.orphans.length) {
    lines.push(`- 孤儿引用：${report.orphans.length} 条`)
    for (const item of report.orphans.slice(0, 5)) {
      lines.push(`  - ${item.entryId} 的 ${item.field} → ${item.targetId}`)
    }
  }
  if (report.viewMismatch.length) {
    lines.push(`- 视图不一致：${report.viewMismatch.length} 处`)
    for (const item of report.viewMismatch.slice(0, 5)) {
      lines.push(`  - ${item.spaceId} 的 ${item.field}（账本 ${item.ledgerCount} / 简报 ${item.viewCount}）`)
    }
  }
  if (report.candidateOver) lines.push('- 候选项超过 50 条，请确认或清理。')
  if (report.activeOver) lines.push(`- 现行条目超过 ${LEDGER_ACTIVE_LIMIT} 条。`)
  lines.push('- 对账只报告，未自动删除任何条目。')
  return lines.join('\n')
}

export { normalizeScope }
