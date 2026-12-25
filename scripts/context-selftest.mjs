#!/usr/bin/env node
/**
 * Reproducible end-to-end self-test for the context-management delivery.
 *
 *   node scripts/context-selftest.mjs
 *   node scripts/context-selftest.mjs --case three-days
 *
 * It runs against a throwaway data directory: migrate a v1 fixture, write a
 * decision, simulate three compactions, then assert the next State Pack still
 * carries that decision. Also checks the budget caps, duplicate handling and
 * a rollback on a copy.
 */
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MemoryStore } from '../lib/store.js'
import { addDecision } from '../lib/decisions.js'
import { buildStatePack, PACK_HARD_CHARS } from '../lib/context-pack.js'
import { ContextBudgetService } from '../lib/context-service.js'
import {
  injectForStep,
  personalBotContextProjection,
} from '../lib/context-inject.js'
import { runMigration } from './migrate-context.mjs'
import { runRollback } from './rollback-context.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPO_PRESET = path.resolve(HERE, '..', 'cordis.patch.yml')

const results = []
function check(name, fn) {
  try {
    const value = fn()
    results.push({ name, ok: true })
    console.log(`PASS ${name}${value ? ` — ${value}` : ''}`)
  } catch (error) {
    results.push({ name, ok: false, error: String(error?.message ?? error) })
    console.log(`FAIL ${name} — ${String(error?.message ?? error)}`)
  }
}

function v1Fixture(now) {
  const older = new Date(now.getTime() - 3 * 24 * 3600 * 1000).toISOString()
  return {
    version: 1,
    createdAt: older,
    updatedAt: older,
    spaces: {
      sp_demo: {
        id: 'sp_demo',
        name: '发布准备',
        goal: '把发布流程固定下来',
        status: 'active',
        revision: 1,
        updatedAt: older,
        brief: {
          progress: '待决定',
          suggestions: [],
          conventions: ['发布只对 official registry'],
          decisions: ['旧说法：先发布再补确认'],
          log: [],
          openQuestions: [{ id: 'q_demo', question: '用哪个 registry 发布？', status: 'open', askedCount: 1 }],
          nextSteps: [],
        },
        tasks: [
          { id: 'tk_demo', title: '发布预检', status: 'running', updatedAt: older },
        ],
        verifications: [],
      },
    },
    ledger: [],
  }
}

async function writeFixture(dataDir, state) {
  await fs.mkdir(path.join(dataDir, 'spaces'), { recursive: true })
  await fs.writeFile(path.join(dataDir, 'state.json'), `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  for (const space of Object.values(state.spaces)) {
    await fs.writeFile(
      path.join(dataDir, 'spaces', `${space.id}.md`),
      `# ${space.name}\n\n目标：${space.goal}\n\n## 已定事项\n- ${space.brief.decisions[0]}\n`,
      'utf8',
    )
  }
}

async function copyTree(from, to) {
  await fs.mkdir(to, { recursive: true })
  for (const entry of await fs.readdir(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name)
    const target = path.join(to, entry.name)
    if (entry.isDirectory()) await copyTree(source, target)
    else await fs.copyFile(source, target)
  }
}

/**
 * Simulate one session: an event log, the real projection fold, and repeated
 * pre-step injections. Returns the pack of the final (next) request.
 */
async function driveSession({ dataDir, store, service, decisions, compactions = 3, startAt }) {
  let seq = 0
  const events = []
  const push = (event) => {
    const stored = { seq: ++seq, time: startAt + seq * 1000, ...event }
    events.push(stored)
    return stored
  }
  push({ type: 'turn/start', data: { turn: 1 } })
  push({
    type: 'user/message',
    data: {
      id: 'msg-1',
      source: { kind: 'user' },
      content: [{ type: 'text', text: '记住：发布前必须用户当场确认，不能由协调者代发' }],
    },
  })
  for (const decision of decisions) {
    await store.mutate((state) => addDecision(state, decision, {}))
  }
  const agent = { session: { id: 'session-demo', snapshotEvents: () => events } }
  const projection = { stateOf: () => pstate }
  let pstate = personalBotContextProjection.init()
  const invoke = async (turn, step) =>
    injectForStep({
      ctx: {},
      agent,
      store,
      service,
      projection,
      step,
      turn,
      decision: { kind: 'enter', messages: [] },
      now: startAt,
    })
  const commitInjection = (result) => {
    const message = result.decision.messages.at(-1)
    const event = push({
      type: 'user/message',
      data: { ...message, turn: 1 },
    })
    pstate = personalBotContextProjection.apply(pstate, event)
  }

  let result = await invoke(1, 1)
  assert.equal(result.injected, true, 'first pre-step injects')
  assert.ok(result.pack.text.includes(decisions.at(-1).text), 'first pack carries the decision')
  commitInjection(result)
  let lastPack = result.pack

  for (let index = 0; index < compactions; index += 1) {
    const event = push({ type: 'compaction/end', data: { compactionId: `c${index}` } })
    pstate = personalBotContextProjection.apply(pstate, event)
    result = await invoke(2 + index, 1)
    assert.equal(result.injected, true, `compaction ${index + 1} forces injection`)
    assert.ok(result.pack.text.includes(decisions.at(-1).text), `pack after compaction ${index + 1} carries the decision`)
    commitInjection(result)
    lastPack = result.pack
  }
  // The next request must be built from the same authoritative state.
  const finalState = await store.read()
  const next = buildStatePack({ state: finalState, pressure: null })
  assert.ok(next.text.includes(decisions.at(-1).text), 'next request pack contains the decision')
  assert.ok(next.chars <= PACK_HARD_CHARS, `pack ${next.chars} <= hard cap ${PACK_HARD_CHARS}`)
  return { pack: lastPack, next, compactions: compactions }
}

async function main() {
  const caseName = process.argv.includes('--case') ? process.argv[process.argv.indexOf('--case') + 1] : 'default'
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-selftest-'))
  const now = new Date('2026-12-10T12:00:00.000Z')
  const startAt = now.getTime()
  try {
    await writeFixture(dataDir, v1Fixture(now))
    const migrated = await runMigration({ dataDir, apply: true, presetPath: REPO_PRESET, now })
    check('migration applies and validates', () => {
      assert.equal(migrated.ok, true)
      assert.equal(migrated.applied, true)
      return `${migrated.stats.decisions} decisions / ${migrated.stats.constraints} constraints`
    })
    const again = await runMigration({ dataDir, apply: true, presetPath: REPO_PRESET, now })
    check('second migration run writes nothing', () => assert.equal(again.alreadyMigrated, true))

    const store = new MemoryStore(dataDir)
    const service = new ContextBudgetService({
      dataDir,
      store,
      config: { packTargetChars: 4000, packHardChars: 6000 },
    })
    const isThreeDays = caseName === 'three-days'
    const decisions = isThreeDays
      ? [
          { text: 'D1：三天前定下先做只读预检', scope: 'all', origin: 'user' },
          { text: 'D2：两天前定下预检通过才允许发布', scope: 'all', origin: 'user' },
          { text: 'D3：发布前必须用户当场确认，不能由协调者代发', scope: 'all', origin: 'user' },
        ]
      : [
          { text: '发布前必须用户当场确认，不能由协调者代发', scope: 'all', origin: 'user' },
        ]
    const driven = await driveSession({ dataDir, store, service, decisions, startAt })
    check('three compactions never lose the decision', () => {
      assert.equal(driven.compactions, 3)
      assert.ok(driven.next.text.includes(decisions.at(-1).text))
      return `${driven.next.chars} chars, rev ${driven.next.rev}`
    })
    check('the decision remains the authoritative answer', () => {
      assert.ok(driven.next.text.includes('D3') || !isThreeDays)
      assert.ok(driven.next.text.includes(decisions.at(-1).text))
    })

    const duplicate = await store.mutate((state) => addDecision(state, decisions.at(-1), {}))
    check('duplicate decision returns the existing id', () => {
      assert.equal(duplicate.duplicate, true)
      return duplicate.entry.id
    })

    check('pack stays within the hard cap', () => {
      assert.ok(driven.next.chars <= PACK_HARD_CHARS)
      assert.ok(driven.next.chars <= 6000)
      return `${driven.next.chars} chars`
    })

    const log = await fs.readFile(path.join(dataDir, 'context-log.jsonl'), 'utf8')
    check('context-log has inject lines', () => assert.ok(log.includes('"event":"inject"')))

    // Rollback on a copy: the migrated state must return to v1 and the preset
    // must be restored from the backup.
    const rollbackDir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-rollback-'))
    await copyTree(dataDir, rollbackDir)
    const presetCopy = path.join(rollbackDir, 'cordis.patch.yml')
    await fs.writeFile(presetCopy, 'current: true\n', 'utf8')
    const rolled = await runRollback({ dataDir: rollbackDir, presetPath: presetCopy, yes: true })
    const restored = JSON.parse(await fs.readFile(path.join(rollbackDir, 'state.json'), 'utf8'))
    check('rollback restores v1 state and preset', () => {
      assert.equal(rolled.ok, true)
      assert.equal(restored.version, 1)
      assert.ok(rolled.restored.preset)
      return rolled.backupDir
    })
  } finally {
    await fs.rm(dataDir, { recursive: true, force: true })
    // The rollback copy lives under a separate temp path; clean it up too.
    for (const entry of await fs.readdir(os.tmpdir())) {
      if (entry.startsWith('personal-bot-rollback-')) {
        await fs.rm(path.join(os.tmpdir(), entry), { recursive: true, force: true })
      }
    }
  }
  const failed = results.filter((item) => !item.ok)
  console.log(`\n${failed.length === 0 ? 'PASS' : 'FAIL'} — ${results.length - failed.length}/${results.length} checks`)
  if (failed.length > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error(String(error?.stack ?? error))
  process.exitCode = 1
})
