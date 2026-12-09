import assert from 'node:assert/strict'
import test from 'node:test'
import { installNotifications, waitForSessionEnd } from '../lib/notifications.js'

const handlers = new Map()
const followups = []
const targets = new Map()
const agents = new Map()

const ctx = {
  effect(callback) {
    return callback()
  },
  on(name, handler) {
    handlers.set(name, handler)
    return () => handlers.delete(name)
  },
  get(name) {
    if (name === 'agents') {
      return { get: (id) => agents.get(id) }
    }
    if (name === 'sessions') {
      return { get: (id) => targets.get(id) }
    }
    return undefined
  },
}

function addAgent(originSessionId) {
  agents.set(originSessionId, {
    followup(message) {
      followups.push({ originSessionId, message })
    },
  })
}

installNotifications(ctx)

function emitTurnEnd(target, turn, reason) {
  handlers.get('session/event')(target, { type: 'turn/end', data: { turn, reason } })
}

function assistant(turn, text) {
  return { type: 'assistant/message', data: { turn, message: { content: [{ type: 'text', text }] } } }
}

test('notifies the origin as a hidden internal message when the target turn completes', async () => {
  followups.length = 0
  addAgent('origin-complete')
  const target = {
    id: 'target-complete',
    events: [
      { type: 'turn/start', data: { turn: 1 } },
      { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    ],
    snapshotEvents() {
      return this.events
    },
  }
  targets.set(target.id, target)
  const wait = waitForSessionEnd(ctx, {
    targetSessionId: target.id,
    originSessionId: 'origin-complete',
    timeoutMs: 60_000,
  })
  assert.equal(wait.installed, true)

  emitTurnEnd(target, 1, { kind: 'completed' })
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(followups.length, 0, 'the previous turn does not settle the waiting turn')

  target.events.push({ type: 'turn/start', data: { turn: 2 } }, assistant(2, '登录页已经修好并通过测试'))
  emitTurnEnd(target, 2, { kind: 'completed' })
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(followups.length, 1)
  assert.equal(followups[0].originSessionId, 'origin-complete')
  assert.equal(followups[0].message.role, 'user')
  assert.equal(followups[0].message.source.kind, 'personal-bot/notification')
  assert.equal(followups[0].message.source.form, 'notice')
  assert.match(followups[0].message.content[0].text, /目标会话已完成/)
  assert.match(followups[0].message.content[0].text, /登录页已经修好并通过测试/)
  wait.cancel()
})

test('notifies failure and still-running timeout as hidden internal messages', async () => {
  followups.length = 0
  addAgent('origin-failed')
  addAgent('origin-slow')

  const failed = {
    id: 'target-failed',
    events: [],
    snapshotEvents() {
      return this.events
    },
  }
  targets.set(failed.id, failed)
  waitForSessionEnd(ctx, {
    targetSessionId: failed.id,
    originSessionId: 'origin-failed',
    timeoutMs: 60_000,
  })
  failed.events.push(assistant(1, '构建失败：缺少依赖'))
  emitTurnEnd(failed, 1, { kind: 'error', error: { message: 'missing dependency' } })
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(followups.length, 1)
  assert.match(followups[0].message.content[0].text, /未成功/)
  assert.match(followups[0].message.content[0].text, /missing dependency/)

  followups.length = 0
  const slow = {
    id: 'target-slow',
    events: [],
    snapshotEvents() {
      return this.events
    },
  }
  targets.set(slow.id, slow)
  waitForSessionEnd(ctx, {
    targetSessionId: slow.id,
    originSessionId: 'origin-slow',
    timeoutMs: 25,
  })
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(followups.length, 1)
  assert.match(followups[0].message.content[0].text, /仍在运行/)
  assert.equal(followups[0].message.source.kind, 'personal-bot/notification')
  assert.doesNotMatch(followups[0].message.content[0].text, /目标会话已完成/)

  slow.events.push({ type: 'turn/start', data: { turn: 1 } }, assistant(1, '迟到的完成结论'))
  emitTurnEnd(slow, 1, { kind: 'completed' })
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(followups.length, 2)
  assert.match(followups[1].message.content[0].text, /目标会话已完成/)
  assert.match(followups[1].message.content[0].text, /迟到的完成结论/)
})
