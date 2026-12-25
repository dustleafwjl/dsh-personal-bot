import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  CONTEXT_LOG_MAX_BYTES,
  CONTEXT_STALE_MS,
  ContextBudgetService,
  boundToolResult,
  contextPendingInjection,
  contextStatusStale,
  estimateEventsTokens,
  lastAssistantUsage,
} from '../lib/context-service.js'

async function tempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-budget-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}

test('the third 8k tool result in one turn is blocked before reading', async (t) => {
  const dir = await tempDir(t)
  const service = new ContextBudgetService({ dataDir: dir, config: {} })
  const exec = { agent: { session: { id: 'session-1' } }, turn: 1 }
  const payload = { text: 'x'.repeat(8000) }
  for (let index = 0; index < 2; index += 1) {
    const gate = service.beforeTool(exec, 'tool', {})
    assert.equal(gate.allowed, true)
    service.afterTool(exec, payload, {})
  }
  const blocked = service.beforeTool(exec, 'tool', {})
  assert.equal(blocked.allowed, false)
  assert.equal(blocked.result.budgetExceeded, true)
  assert.match(blocked.result.text, /20,000/)
  assert.equal(blocked.result.truncated, true)
})

test('a single oversized result is cut to head + marker + tail', () => {
  const bounded = boundToolResult({ text: `${'a'.repeat(9000)}END`, ok: true }, 8000)
  assert.equal(bounded.truncated, true)
  assert.equal(bounded.originalChars, 9003)
  assert.ok(bounded.text.length <= 8000)
  assert.ok(bounded.text.includes('…[middle pruned]…'))
  assert.ok(bounded.text.endsWith('END'))
  assert.equal(bounded.ok, true)
})

test('status reads tokenMeter first and computes pressure, thresholds and caps', async (t) => {
  const dir = await tempDir(t)
  const service = new ContextBudgetService({ dataDir: dir, config: {} })
  const session = { id: 's' }
  const ctx = {
    tokenMeter: {
      measure() {
        return { totalTokens: 525134, surfaceTokens: 500000, contextWindow: 1048576 }
      },
    },
  }
  const status = await service.status({ session, events: [], ctx, state: { ledgerRevision: 7 } })
  assert.equal(status.available, true)
  assert.equal(status.pressureTokens, 525134)
  assert.equal(status.contextWindow, 1048576)
  assert.equal(status.thresholdTokens, 608174)
  assert.ok(Math.abs(status.percent - 50.08) < 0.2)
  assert.equal(status.warn, false)
  assert.equal(status.critical, false)
  assert.equal(status.ledgerRevision, 7)
  assert.equal(status.source, 'token-meter')
})

test('DSH 0.4 status reads the context window from tokenMeter.contextPressure', async (t) => {
  const dir = await tempDir(t)
  const service = new ContextBudgetService({ dataDir: dir, config: {} })
  const session = { id: 's' }
  const ctx = {
    tokenMeter: {
      measure() {
        return { totalTokens: 525134, surfaceTokens: 500000, nodes: [] }
      },
      contextPressure() {
        return { contextWindow: 1048576, pressureTokens: 510000 }
      },
    },
  }
  const status = await service.status({ session, events: [], ctx, state: {} })
  assert.equal(status.available, true)
  assert.equal(status.contextWindow, 1048576, 'capacity comes from contextPressure in DSH 0.4')
  assert.equal(status.pressureTokens, 525134, 'measure().totalTokens remains the pressure source')
  assert.equal(status.thresholdTokens, 608174)
  assert.equal(status.source, 'token-meter')
})

test('status falls back to the last assistant usage and then to a character estimate', async (t) => {
  const dir = await tempDir(t)
  const service = new ContextBudgetService({ dataDir: dir, config: {} })
  const events = [
    { type: 'user/message', data: { content: [{ type: 'text', text: '你好' }] } },
    { type: 'assistant/message', data: { usage: { totalTokens: 12345 } } },
  ]
  assert.equal(lastAssistantUsage(events), 12345)
  const usage = await service.status({ events, ctx: {}, state: {} })
  assert.equal(usage.pressureTokens, 12345)
  assert.equal(usage.source, 'assistant-usage')
  assert.ok(estimateEventsTokens(events) > 0)
  const estimated = await service.status({ events: [{ type: 'user/message', data: { content: 'x'.repeat(800) } }], ctx: {}, state: {} })
  assert.equal(estimated.source, 'char-estimate')
  assert.ok(estimated.pressureTokens > 0)
})

test('the context log appends JSON lines and rotates at 1 MB', async (t) => {
  const dir = await tempDir(t)
  const service = new ContextBudgetService({ dataDir: dir, config: {} })
  await fs.writeFile(path.join(dir, 'context-log.jsonl'), 'x'.repeat(CONTEXT_LOG_MAX_BYTES + 10), 'utf8')
  await service.logEvent({ event: 'inject', sessionId: 's', turn: 1, step: 1, packChars: 10 })
  const rotated = await fs.stat(path.join(dir, 'context-log.jsonl.1'))
  assert.ok(rotated.size > CONTEXT_LOG_MAX_BYTES)
  const fresh = await fs.readFile(path.join(dir, 'context-log.jsonl'), 'utf8')
  assert.match(fresh, /"event":"inject"/)
  const last = await service.readLastEvent()
  assert.equal(last.event, 'inject')
})

test('context stale is age-based: missing sample or older than ten minutes', () => {
  const now = Date.parse('2026-12-12T12:00:00.000Z')
  assert.equal(contextStatusStale(null, now), true)
  assert.equal(contextStatusStale({}, now), true)
  assert.equal(contextStatusStale({ at: new Date(now - 9 * 60 * 1000).toISOString() }, now), false)
  assert.equal(
    contextStatusStale({ at: new Date(now - CONTEXT_STALE_MS).toISOString() }, now),
    false,
    'exactly at the threshold is still usable',
  )
  assert.equal(
    contextStatusStale({ at: new Date(now - CONTEXT_STALE_MS - 1).toISOString() }, now),
    true,
  )
})

test('ledger revision changes are pending injection, never stale', () => {
  const now = Date.parse('2026-12-12T12:00:00.000Z')
  const status = {
    at: new Date(now - 60 * 1000).toISOString(),
    ledgerRevision: 7,
  }
  assert.equal(contextStatusStale(status, now), false)
  assert.equal(contextPendingInjection(status, 16), true)
  assert.equal(contextPendingInjection(status, 7), false)
  assert.equal(contextPendingInjection(status, null), false)
  assert.equal(contextPendingInjection({ at: status.at }, 16), false)
})
