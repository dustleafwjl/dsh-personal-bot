import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { MemoryStore } from '../lib/store.js'
import { createMiner } from '../lib/context-miner.js'

const BASE = Date.parse('2026-12-10T00:00:00.000Z')

function events() {
  return [
    {
      type: 'user/message',
      seq: 1,
      time: BASE,
      data: {
        id: 'msg-1',
        source: { kind: 'user' },
        content: [{ type: 'text', text: '以后发布之前先问我，别自己发' }],
      },
    },
    {
      type: 'user/message',
      seq: 2,
      time: BASE + 1000,
      data: {
        id: 'msg-2',
        source: { kind: 'user' },
        content: [{ type: 'text', text: '美术只用项目现有素材' }],
      },
    },
  ]
}

async function setup(t, response) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-miner-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const store = new MemoryStore(dir)
  const calls = []
  const llm = {
    async stream(request) {
      calls.push(request)
      if (response instanceof Error) throw response
      return { text: typeof response === 'function' ? response(request) : response }
    },
  }
  const miner = createMiner({ store, llm, config: { minerIdleMinutes: 10 } })
  miner.noteSession({ sessionId: 'session-1', events: events(), provider: 'deepseek', model: 'flash' })
  return { dir, store, calls, miner }
}

const validResponse = JSON.stringify([
  {
    text: '发布前必须用户当场确认',
    quote: '以后发布之前先问我',
    messageId: 'msg-1',
    scope: 'all',
  },
  {
    text: '美术只用项目现有素材',
    quote: '美术只用项目现有素材',
    messageId: 'msg-2',
    scope: 'all',
  },
])

test('the miner waits for the idle window before calling the model', async (t) => {
  const { store, calls, miner } = await setup(t, validResponse)
  const early = await miner.runOnce(BASE + 5 * 60 * 1000)
  assert.equal(calls.length, 0)
  assert.equal(early.added, 0)
  const late = await miner.runOnce(BASE + 11 * 60 * 1000)
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].messages[0].content.map((block) => block.type), ['text'])
  assert.match(calls[0].messages[0].content[0].text, /以后发布之前先问我/)
  assert.equal(late.added, 2)
  const state = await store.read()
  const candidates = state.ledger.filter((entry) => entry.status === 'candidate')
  assert.equal(candidates.length, 2)
  assert.ok(candidates.every((entry) => entry.origin === 'auto'))
  assert.ok(candidates.every((entry) => entry.sourceQuote))
})

test('the miner caps output at three candidates and rejects invented quotes', async (t) => {
  const response = JSON.stringify(
    Array.from({ length: 5 }, (_, index) => ({
      text: `决定 ${index}`,
      quote: '以后发布之前先问我',
      messageId: 'msg-1',
      scope: 'all',
    })),
  )
  const { store, miner } = await setup(t, response)
  const result = await miner.runOnce(BASE + 11 * 60 * 1000)
  assert.equal(result.added, 3)
  const state = await store.read()
  assert.equal(state.ledger.filter((entry) => entry.status === 'candidate').length, 3)

  const invented = JSON.stringify([
    { text: '编造的决定', quote: '这句话不在原话里', messageId: 'msg-1', scope: 'all' },
  ])
  const second = await setup(t, invented)
  const rejected = await second.miner.runOnce(BASE + 11 * 60 * 1000)
  assert.equal(rejected.added, 0)
  assert.equal((await second.store.read()).ledger.length, 0)
})

test('sensitive content and invalid scopes are dropped in code', async (t) => {
  const response = JSON.stringify([
    {
      text: '记住 API key 是 sk-123',
      quote: '以后发布之前先问我',
      messageId: 'msg-1',
      scope: 'all',
    },
    {
      text: '决定绑定不存在的事项',
      quote: '以后发布之前先问我',
      messageId: 'msg-1',
      scope: 'space:sp_missing',
    },
  ])
  const { store, miner } = await setup(t, response)
  const result = await miner.runOnce(BASE + 11 * 60 * 1000)
  assert.equal(result.added, 0)
  const state = await store.read()
  assert.equal(state.ledger.length, 0)
})

test('a failing call backs off for five minutes and stops after five attempts', async (t) => {
  const { store, calls, miner } = await setup(t, new Error('provider down'))
  const first = await miner.runOnce(BASE + 11 * 60 * 1000)
  assert.equal(calls.length, 1)
  assert.equal(first.added, 0)
  let state = await store.read()
  assert.equal(state.miner.failures['session-1'].attempts, 1)
  const blocked = await miner.runOnce(BASE + 12 * 60 * 1000)
  assert.equal(calls.length, 1, 'inside the retry window the model is not called')
  assert.equal(blocked.skipped, 1)
  await miner.runOnce(BASE + 20 * 60 * 1000)
  state = await store.read()
  assert.ok(state.miner.failures['session-1'].attempts >= 2)
})
