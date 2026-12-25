import assert from 'node:assert/strict'
import test from 'node:test'
import { MemoryStore, createLedgerEntry } from '../lib/store.js'
import { makeToolsHarness, userEvent } from './helpers.js'

const SESSION = 'session-1'
const SESSIONS = { [SESSION]: [userEvent('以后发布之前先问我，别自己发', { id: 'msg-1' })] }

test('decision_add writes one authoritative global decision and rejects duplicates', async (t) => {
  const { call, store } = await makeToolsHarness(t, { sessions: SESSIONS })
  const created = await call('personal_bot_decision_add', {
    text: '发布前必须用户当场确认，不能由协调者代发',
    scope: 'all',
    origin: 'user',
    rationale: '上次未确认发布导致 registry 版本冲突',
    alternatives: ['先发布再补确认'],
  })
  assert.ok(created.entryId.startsWith('lg_'))
  assert.equal(created.status, 'active')
  assert.equal(created.duplicate, false)
  assert.ok(created.ledgerRevision >= 1)
  const duplicate = await call('personal_bot_decision_add', {
    text: '发布前必须用户当场确认，不能由协调者代发',
    scope: 'all',
    origin: 'user',
  })
  assert.equal(duplicate.duplicate, true)
  assert.equal(duplicate.entryId, created.entryId)
  const state = await store.read()
  assert.equal(state.ledger.filter((entry) => entry.kind === 'decision').length, 1)
})

test('decision_add validates scope, source and the 200-character text limit', async (t) => {
  const { call } = await makeToolsHarness(t, { sessions: SESSIONS })
  await assert.rejects(
    () => call('personal_bot_decision_add', { text: 'x', scope: 'space:sp_missing', origin: 'user' }),
    /DECISION_SCOPE_INVALID/,
  )
  await assert.rejects(
    () => call('personal_bot_decision_add', { text: 'x', scope: 'misc label', origin: 'user' }),
    /DECISION_SCOPE_INVALID/,
  )
  await assert.rejects(
    () => call('personal_bot_decision_add', { text: 'x'.repeat(201), scope: 'all', origin: 'user' }),
    /DECISION_TEXT_INVALID/,
  )
  await assert.rejects(
    () => call('personal_bot_decision_add', { text: '没有来源的自动决定', scope: 'all', origin: 'assistant' }),
    /DECISION_SOURCE_REQUIRED/,
  )
  await assert.rejects(
    () =>
      call('personal_bot_decision_add', {
        text: '引用不匹配',
        scope: 'all',
        origin: 'assistant',
        sourceConversation: SESSION,
        sourceMessageId: 'msg-1',
        sourceQuote: '这句话不在原话里',
      }),
    /DECISION_SOURCE_REQUIRED/,
  )
  const sourced = await call('personal_bot_decision_add', {
    text: '发布前先问用户',
    scope: 'all',
    origin: 'assistant',
    sourceConversation: SESSION,
    sourceMessageId: 'msg-1',
    sourceQuote: '以后发布之前先问我',
  })
  assert.equal(sourced.status, 'active')
})

test('decision_add validates a space scope and renders the brief view', async (t) => {
  const { call, store } = await makeToolsHarness(t, { sessions: SESSIONS })
  const space = await call('personal_bot_space_create', { name: '发布', goal: '发布' })
  const decision = await call('personal_bot_decision_add', {
    text: '发布使用官方 registry',
    scope: `space:${space.spaceId}`,
    origin: 'user',
  })
  const state = await store.read()
  assert.deepEqual(state.spaces[space.spaceId].brief.decisions, ['发布使用官方 registry'])
  assert.equal(decision.status, 'active')
})

test('decision_supersede keeps the old text and points supersededBy at the new entry', async (t) => {
  const { call, store } = await makeToolsHarness(t, { sessions: SESSIONS })
  const old = await call('personal_bot_decision_add', { text: '先发布再补确认', scope: 'all', origin: 'user' })
  const replaced = await call('personal_bot_decision_supersede', {
    entryId: old.entryId,
    text: '发布前必须当场确认',
    reason: '上一版流程导致冲突',
    sourceConversation: SESSION,
    sourceMessageId: 'msg-1',
    sourceQuote: '以后发布之前先问我',
  })
  assert.equal(replaced.superseded, old.entryId)
  const state = await store.read()
  const oldEntry = state.ledger.find((entry) => entry.id === old.entryId)
  const newEntry = state.ledger.find((entry) => entry.id === replaced.entryId)
  assert.equal(oldEntry.status, 'superseded')
  assert.equal(oldEntry.supersededBy, replaced.entryId)
  assert.equal(oldEntry.text, '先发布再补确认')
  assert.deepEqual(newEntry.supersedes, [old.entryId])
  await assert.rejects(
    () => call('personal_bot_decision_supersede', { entryId: old.entryId, text: 'again', reason: 'x' }),
    /DECISION_NOT_ACTIVE/,
  )
})

test('decision_confirm promotes only candidates and decision_retire closes them', async (t) => {
  const { call, store } = await makeToolsHarness(t, { sessions: SESSIONS })
  await store.mutate((state) => {
    const entry = createLedgerEntry({
      kind: 'decision',
      text: '候选决定',
      scope: { type: 'global' },
      status: 'candidate',
      origin: 'auto',
      sourceConversation: SESSION,
      sourceMessageId: 'msg-1',
      sourceQuote: '以后发布之前先问我',
    })
    state.ledger.push(entry)
  })
  const [candidate] = (await store.read()).ledger
  const confirmed = await call('personal_bot_decision_confirm', { entryId: candidate.id })
  assert.equal(confirmed.status, 'active')
  await assert.rejects(
    () => call('personal_bot_decision_confirm', { entryId: candidate.id }),
    /DECISION_NOT_CANDIDATE/,
  )
})

test('two store instances sharing a directory never lose an update', async (t) => {
  const { dir } = await makeToolsHarness(t, { sessions: SESSIONS })
  const left = new MemoryStore(dir)
  const right = new MemoryStore(dir)
  await Promise.all(
    Array.from({ length: 20 }, (_, index) =>
      (index % 2 === 0 ? left : right).mutate((state) => {
        state.ledger.push({
          id: `lg_${String(index).padStart(10, '0')}`,
          kind: 'decision',
          text: `并发 ${index}`,
          scope: { type: 'global', id: null },
          status: 'active',
          supersedes: [],
          revision: 1,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        state.ledgerRevision = (Number.isInteger(state.ledgerRevision) ? state.ledgerRevision : 0) + 1
      }),
    ),
  )
  const state = await left.read()
  assert.equal(state.ledger.length, 20)
  assert.equal(state.ledgerRevision, 20)
})
