import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { MemoryStore } from '../lib/store.js'
import { formatReconcileReport, reconcileState, runReconcile } from '../lib/reconcile.js'

function brokenState() {
  const ledger = [
    {
      id: 'lg_dup1',
      kind: 'decision',
      text: '同一条决定',
      scope: { type: 'global', id: null },
      status: 'active',
      supersedes: [],
      revision: 1,
      updatedAt: '2026-12-10T00:00:00.000Z',
    },
    {
      id: 'lg_dup2',
      kind: 'decision',
      text: '同一条决定',
      scope: { type: 'global', id: null },
      status: 'active',
      supersedes: [],
      revision: 1,
      updatedAt: '2026-12-10T00:00:00.000Z',
    },
    {
      id: 'lg_orphan',
      kind: 'decision',
      text: '孤儿取代链',
      scope: { type: 'space', id: 'sp_one' },
      status: 'active',
      supersedes: ['lg_missing'],
      revision: 1,
      updatedAt: '2026-12-10T00:00:00.000Z',
    },
    {
      id: 'lg_evidence',
      kind: 'decision',
      text: '缺失证据',
      scope: { type: 'global', id: null },
      status: 'active',
      supersedes: [],
      evidenceRef: 'vr_missing',
      revision: 1,
      updatedAt: '2026-12-10T00:00:00.000Z',
    },
  ]
  for (let index = 0; index < 51; index += 1) {
    ledger.push({
      id: `lg_cand_${index}`,
      kind: 'decision',
      text: `候选 ${index}`,
      scope: { type: 'global', id: null },
      status: 'candidate',
      supersedes: [],
      revision: 1,
      updatedAt: '2026-12-10T00:00:00.000Z',
    })
  }
  return {
    version: 2,
    ledgerRevision: ledger.length,
    spaces: {
      sp_one: {
        id: 'sp_one',
        name: '事项',
        status: 'active',
        brief: { decisions: ['视图里多出来的一条'], conventions: [] },
        tasks: [],
        verifications: [],
      },
    },
    ledger,
  }
}

test('reconcile reports duplicates, orphans, view mismatch, missing evidence and candidate overflow', () => {
  const report = reconcileState(brokenState(), { at: '2026-12-10T00:00:00.000Z' })
  assert.equal(report.ok, false)
  assert.equal(report.duplicates.length, 1)
  assert.deepEqual(report.duplicates[0].ids.sort(), ['lg_dup1', 'lg_dup2'])
  assert.ok(report.orphans.some((item) => item.entryId === 'lg_orphan' && item.targetId === 'lg_missing'))
  assert.ok(report.orphans.some((item) => item.entryId === 'lg_evidence' && item.field === 'evidenceRef'))
  assert.equal(report.viewMismatch.length, 1)
  assert.equal(report.viewMismatch[0].field, 'decisions')
  assert.equal(report.candidateCount, 51)
  assert.equal(report.candidateOver, true)
  assert.match(formatReconcileReport(report), /未自动删除任何条目/)
})

test('runReconcile stores the report and never deletes ledger text', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-reconcile-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const store = new MemoryStore(dir)
  const broken = brokenState()
  await store.mutate((state) => {
    Object.assign(state, broken)
    return state
  })
  const report = await runReconcile(store)
  assert.equal(report.ok, false)
  const state = await store.read()
  assert.equal(state.ledger.length, broken.ledger.length)
  assert.equal(state.reconcile.ok, false)
  assert.equal(state.reconcile.candidateCount, 51)
})
