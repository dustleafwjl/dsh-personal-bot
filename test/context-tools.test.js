import assert from 'node:assert/strict'
import test from 'node:test'
import { makeToolsHarness, userEvent } from './helpers.js'

const SESSION = 'session-1'
const SESSIONS = {
  [SESSION]: [
    userEvent('以后发布之前先问我，别自己发', { id: 'msg-1' }),
    userEvent('发布用官方 registry', { id: 'msg-2', seq: 2 }),
  ],
}

test('space_get can read selected sections and report no change for the same revision', async (t) => {
  const { call } = await makeToolsHarness(t, { sessions: SESSIONS })
  const space = await call('personal_bot_space_create', { name: '发布', goal: '发布' })
  await call('personal_bot_decision_add', {
    text: '发布使用官方 registry',
    scope: `space:${space.spaceId}`,
    origin: 'user',
  })
  const onlyDecisions = await call('personal_bot_space_get', {
    spaceId: space.spaceId,
    sections: ['decisions'],
  })
  assert.match(onlyDecisions.text, /发布使用官方 registry/)
  assert.doesNotMatch(onlyDecisions.text, /## 最新进展/)
  const unchanged = await call('personal_bot_space_get', {
    spaceId: space.spaceId,
    sinceRevision: onlyDecisions.revision,
  })
  assert.equal(unchanged.unchanged, true)
  assert.match(unchanged.text, /无变化/)
})

test('ledger_list filters by scope and sinceRevision', async (t) => {
  const { call, store } = await makeToolsHarness(t, { sessions: SESSIONS })
  await call('personal_bot_decision_add', {
    text: '全局规则',
    scope: 'all',
    origin: 'user',
  })
  const space = await call('personal_bot_space_create', { name: '事项', goal: '目标' })
  await call('personal_bot_decision_add', {
    text: '事项规则',
    scope: `space:${space.spaceId}`,
    origin: 'user',
  })
  const filtered = await call('personal_bot_ledger_list', { scope: 'all' })
  assert.match(filtered.text, /全局规则/)
  assert.doesNotMatch(filtered.text, /事项规则/)
  const revision = (await store.read()).ledgerRevision
  const unchanged = await call('personal_bot_ledger_list', { sinceRevision: revision })
  assert.equal(unchanged.unchanged, true)
  assert.match(unchanged.text, /无变化/)
})

test('recall searches state with sources and history with refs', async (t) => {
  const { call } = await makeToolsHarness(t, { sessions: SESSIONS })
  await call('personal_bot_decision_add', {
    text: '发布使用官方 registry',
    scope: 'all',
    origin: 'user',
  })
  const state = await call('personal_bot_recall', { query: '官方 registry' })
  assert.equal(state.mode, 'state')
  assert.ok(state.total >= 1)
  assert.match(state.text, /发布使用官方 registry/)
  const exec = {
    agent: {
      session: {
        id: SESSION,
        snapshotEvents: () => SESSIONS[SESSION],
      },
    },
  }
  const history = await call('personal_bot_recall', { query: '发布', mode: 'history' }, exec)
  assert.equal(history.mode, 'history')
  assert.ok(history.items.length >= 1)
  assert.match(history.items[0].id, /^msg:/)
  await assert.rejects(
    () => call('personal_bot_recall', { query: 'x', mode: 'history' }, { agent: { session: { id: 'empty' } } }),
    /HISTORY_UNAVAILABLE/,
  )
  await assert.rejects(() => call('personal_bot_recall', { query: 'x'.repeat(201) }), /RECALL_QUERY_TOO_LONG/)
})

test('20 golden recall queries hit the intended decision in the top five', async (t) => {
  const { call } = await makeToolsHarness(t, { sessions: SESSIONS })
  const terms = [
    '发布预检', '官方源', '灰度', '回滚', '截图', '中文', '抽屉', '账本',
    '检索', '预算', '状态包', '压缩', '候选', '模板', '编码', '时区',
    '权限', '依赖', '测试', '验收',
  ]
  for (const term of terms) {
    await call('personal_bot_decision_add', {
      text: `关于${term}的决定`,
      scope: 'all',
      origin: 'user',
    })
  }
  let hits = 0
  for (const term of terms) {
    const result = await call('personal_bot_recall', { query: term, limit: 5 })
    if (result.items.some((item) => item.text.includes(`关于${term}的决定`))) hits += 1
  }
  assert.ok(hits / terms.length >= 0.9, `top-5 hit rate ${hits}/${terms.length}`)
})

test('context_status reads tokenMeter and reports pack/compaction counters', async (t) => {
  const { call } = await makeToolsHarness(t, {
    sessions: SESSIONS,
    services: {
      tokenMeter: {
        measure: () => ({ totalTokens: 525134, contextWindow: 1048576 }),
      },
    },
  })
  const exec = { agent: { session: { id: SESSION, snapshotEvents: () => SESSIONS[SESSION] } }, turn: 1 }
  const status = await call('personal_bot_context_status', {}, exec)
  assert.equal(status.pressureTokens, 525134)
  assert.equal(status.contextWindow, 1048576)
  assert.match(status.text, /上下文 50\.1%/)
  assert.match(status.text, /压缩门限 608,174/)
})

test('the tool wrapper truncates one 8k result and blocks the third call before reading', async (t) => {
  const { call, store } = await makeToolsHarness(t, { sessions: SESSIONS })
  const space = await call('personal_bot_space_create', { name: '大事项', goal: '预算' })
  await store.mutate((state) => {
    const target = state.spaces[space.spaceId]
    target.brief.log = Array.from({ length: 100 }, (_, index) => ({
      date: '2026-12-10',
      summary: `${index} ${'长文本'.repeat(120)}`,
    }))
    return state
  })
  const exec = { agent: { session: { id: 'session-1' } }, turn: 1 }
  const first = await call('personal_bot_space_get', { spaceId: space.spaceId }, exec)
  assert.equal(first.truncated, true)
  assert.ok(first.text.length <= 8000)
  const second = await call('personal_bot_space_get', { spaceId: space.spaceId }, exec)
  assert.equal(second.truncated, true)
  const third = await call('personal_bot_space_get', { spaceId: space.spaceId }, exec)
  assert.equal(third.budgetExceeded, true)
  assert.match(third.text, /20,000/)
})

test('state_check reports and persists a reconcile report', async (t) => {
  const { call, store } = await makeToolsHarness(t, { sessions: SESSIONS })
  await store.mutate((state) => {
    state.ledger.push(
      {
        id: 'lg_a',
        kind: 'decision',
        text: '重复',
        scope: { type: 'global', id: null },
        status: 'active',
        supersedes: [],
        revision: 1,
        updatedAt: '2026-12-10T00:00:00.000Z',
      },
      {
        id: 'lg_b',
        kind: 'decision',
        text: '重复',
        scope: { type: 'global', id: null },
        status: 'active',
        supersedes: [],
        revision: 1,
        updatedAt: '2026-12-10T00:00:00.000Z',
      },
    )
  })
  const report = await call('personal_bot_state_check', {})
  assert.equal(report.ok, false)
  assert.equal(report.duplicates.length, 1)
  assert.match(report.text, /对账发现问题/)
  assert.equal((await store.read()).reconcile.ok, false)
})
