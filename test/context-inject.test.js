import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { MemoryStore } from '../lib/store.js'
import { addDecision } from '../lib/decisions.js'
import { ContextBudgetService, getPublishedContextService } from '../lib/context-service.js'
import { deriveAnswerPairs } from '../lib/pairs.js'
import {
  PACK_SOURCE_KIND,
  apply as injectPlugin,
  buildInjectionMessage,
  injectForStep,
  personalBotContextProjection,
  shouldInject,
} from '../lib/context-inject.js'

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-inject-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const store = new MemoryStore(dir)
  const service = new ContextBudgetService({ dataDir: dir, store, config: {} })
  await store.mutate((state) =>
    addDecision(state, { text: '发布前必须用户当场确认', scope: 'all', origin: 'user' }, {}),
  )
  const events = [
    {
      type: 'user/message',
      seq: 1,
      time: Date.now(),
      data: {
        id: 'msg-1',
        turn: 1,
        source: { kind: 'user' },
        content: [{ type: 'text', text: '发布前必须用户当场确认' }],
      },
    },
  ]
  const agent = { session: { id: 'session-1', snapshotEvents: () => events } }
  let pstate = personalBotContextProjection.init()
  const projection = { stateOf: () => pstate }
  const commit = (result) => {
    const message = result.decision.messages.at(-1)
    const event = {
      type: 'user/message',
      seq: events.length + 1,
      time: Date.now(),
      data: { ...message, turn: 1 },
    }
    events.push(event)
    pstate = personalBotContextProjection.apply(pstate, event)
  }
  return {
    dir,
    store,
    service,
    agent,
    events,
    projection,
    commit,
    state: () => pstate,
    setState: (next) => {
      pstate = next
    },
  }
}

test('the projection folds compaction/end and turn boundaries', () => {
  let state = personalBotContextProjection.init()
  state = personalBotContextProjection.apply(state, { type: 'compaction/end', seq: 9, time: 1, data: {} })
  assert.equal(state.lastCompactionEndSeq, 9)
  assert.equal(state.compactionCount, 1)
  state = personalBotContextProjection.apply(state, { type: 'turn/start', data: { turn: 4 } })
  assert.equal(state.lastToolOutputTurn, 4)
  assert.equal(state.lastToolOutputChars, 0)
})

test('shouldInject covers first run, new turn, compaction, unchanged and off switches', () => {
  const base = { lastPackHash: 'h1', lastInjectionCompactionSeq: 5, lastCompactionEndSeq: 5 }
  assert.equal(shouldInject({ state: {}, step: 1, packHash: 'x' }).reason, 'first-run')
  assert.equal(shouldInject({ state: base, step: 1, packHash: 'h2' }).reason, 'new-turn')
  assert.equal(shouldInject({ state: base, step: 1, packHash: 'h1' }).inject, false)
  assert.equal(shouldInject({ state: base, step: 2, packHash: 'h2' }).inject, false)
  assert.equal(
    shouldInject({ state: { ...base, lastCompactionEndSeq: 6 }, step: 2, packHash: 'h1' }).reason,
    'compaction',
  )
  assert.equal(shouldInject({ state: base, step: 1, packHash: 'h2', enabled: false }).reason, 'disabled')
  assert.equal(
    shouldInject({ state: base, step: 1, packHash: 'h2', migrationRequired: true }).reason,
    'migration-required',
  )
})

test('the injection message is a hidden user message with the pack source kind', async (t) => {
  const { service } = await setup(t)
  const pack = {
    text: '<state-pack v="1">x</state-pack>',
    hash: 'a'.repeat(64),
    rev: 1,
    chars: 30,
    tokens: 10,
  }
  service.recordPack(pack)
  const message = buildInjectionMessage(pack, { step: 1, compactionSeq: 0 })
  assert.equal(message.role, 'user')
  assert.equal(message.source.kind, PACK_SOURCE_KIND)
  assert.equal(message.source.form, 'snapshot')
  assert.match(message.content[0].text, /^<system-reminder>/)
  assert.match(message.content[0].text, /<\/system-reminder>$/)
})

test('three compactions force a rehydration each time and same-turn steps do not duplicate', async (t) => {
  const { store, service, agent, events, projection, commit, state, setState } = await setup(t)
  let seq = 1
  let turn = 1
  let result = await injectForStep({
    ctx: {},
    agent,
    store,
    service,
    projection,
    step: 1,
    turn,
    decision: { kind: 'enter', messages: [] },
  })
  assert.equal(result.injected, true)
  assert.equal(result.reason, 'first-run')
  assert.ok(result.pack.text.includes('发布前必须用户当场确认'))
  commit(result)
  const pairs = deriveAnswerPairs(events)
  assert.ok(
    pairs.pairs.every((pair) => pair.questions.every((question) => !question.text.includes('state-pack'))),
    'the hidden state pack is not a human question',
  )

  for (let index = 0; index < 3; index += 1) {
    turn += 1
    events.push({ type: 'compaction/end', seq: ++seq, time: Date.now(), data: { compactionId: `c${index}` } })
    // Fold the compaction into the same projection cell used by pre-step.
    setState(personalBotContextProjection.apply(state(), events.at(-1)))
    result = await injectForStep({
      ctx: {},
      agent,
      store,
      service,
      projection,
      step: index === 0 ? 2 : 1,
      turn,
      decision: { kind: 'enter', messages: [] },
    })
    assert.equal(result.injected, true, `compaction ${index + 1}`)
    assert.equal(result.reason, 'compaction')
    assert.ok(result.pack.text.includes('发布前必须用户当场确认'))
    assert.equal(result.decision.messages.at(-1).source.kind, PACK_SOURCE_KIND)
    commit(result)
  }

  const afterCompaction = await injectForStep({
    ctx: {},
    agent,
    store,
    service,
    projection,
    step: 2,
    turn,
    decision: { kind: 'enter', messages: [] },
  })
  assert.equal(afterCompaction.injected, false)
})

test('the enabled:false switch stops injection without writing state', async (t) => {
  const { store, service, agent, projection } = await setup(t)
  const before = await store.read()
  const result = await injectForStep({
    ctx: {},
    agent,
    store,
    service,
    projection,
    step: 1,
    turn: 1,
    decision: { kind: 'enter', messages: [] },
    enabled: false,
  })
  assert.equal(result.injected, false)
  assert.equal(result.reason, 'disabled')
  assert.deepEqual(await store.read(), before)
})

test('apply resolves void so Cordis does not reject it as an invalid effect', async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-apply-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await fs.rm(home, { recursive: true, force: true })
  })
  const disposers = []
  const ctx = {
    get() {
      return undefined
    },
    on() {
      return () => {}
    },
    effect(callback) {
      const dispose = callback()
      if (dispose !== undefined && typeof dispose !== 'function') throw new TypeError('Invalid effect')
      if (typeof dispose === 'function') disposers.push(dispose)
      return () => {}
    },
    sessionProjections: {
      register() {
        return { stateOf: () => personalBotContextProjection.init() }
      },
    },
  }
  const result = await injectPlugin(ctx, { enabled: false, minerEnabled: false })
  assert.equal(result, undefined, 'an async apply must resolve to void')
  const published = getPublishedContextService(path.join(home, 'personal-bot'))
  assert.ok(published, 'the service is published process-wide instead of leaking into the preset root realm')
  assert.equal(typeof published.checkTurnBudget, 'function')
  for (const dispose of disposers) dispose()
})

test('v1 state keeps context management read-only', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-inject-v1-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  await fs.writeFile(
    path.join(dir, 'state.json'),
    JSON.stringify({ version: 1, spaces: {}, ledger: [] }),
    'utf8',
  )
  const store = new MemoryStore(dir)
  const service = new ContextBudgetService({ dataDir: dir, store, config: {} })
  const agent = { session: { id: 's', snapshotEvents: () => [] } }
  const projection = { stateOf: () => personalBotContextProjection.init() }
  const result = await injectForStep({
    ctx: {},
    agent,
    store,
    service,
    projection,
    step: 1,
    turn: 1,
    decision: { kind: 'enter', messages: [] },
  })
  assert.equal(result.injected, false)
  assert.equal(result.reason, 'migration-required')
})
