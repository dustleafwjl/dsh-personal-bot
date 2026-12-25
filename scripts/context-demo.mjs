#!/usr/bin/env node
/**
 * Reproducible demo: write one decision, trigger three compactions, and show
 * that the State Pack injected into the next request still contains it.
 *
 *   node scripts/context-demo.mjs
 */
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MemoryStore } from '../lib/store.js'
import { addDecision } from '../lib/decisions.js'
import { ContextBudgetService } from '../lib/context-service.js'
import { buildStatePack } from '../lib/context-pack.js'
import { injectForStep, personalBotContextProjection } from '../lib/context-inject.js'
import { runMigration } from './migrate-context.mjs'

const REPO_PRESET = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'cordis.patch.yml')
const DECISION = '发布前必须用户当场确认，不能由协调者代发'

async function main() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-demo-'))
  try {
    await fs.mkdir(path.join(dir, 'spaces'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'state.json'),
      JSON.stringify({
        version: 1,
        spaces: {
          sp_demo: {
            id: 'sp_demo',
            name: '发布准备',
            goal: '固定发布流程',
            status: 'active',
            revision: 1,
            brief: {
              progress: '',
              suggestions: [],
              conventions: [],
              decisions: ['旧说法：先发布再补确认'],
              log: [],
              openQuestions: [],
              nextSteps: [],
            },
            tasks: [],
            verifications: [],
          },
        },
        ledger: [],
      }),
      'utf8',
    )
    await runMigration({ dataDir: dir, apply: true, presetPath: REPO_PRESET, log: () => {} })
    const store = new MemoryStore(dir)
    const service = new ContextBudgetService({ dataDir: dir, store, config: {} })
    const created = await store.mutate((state) =>
      addDecision(state, { text: DECISION, scope: 'all', origin: 'user' }, {}),
    )
    console.log(`1. decision written: ${created.entry.id} — ${created.entry.text}`)

    let seq = 0
    const events = [
      {
        type: 'user/message',
        seq: ++seq,
        time: Date.now(),
        data: {
          id: 'msg-1',
          turn: 1,
          source: { kind: 'user' },
          content: [{ type: 'text', text: DECISION }],
        },
      },
    ]
    const agent = { session: { id: 'session-demo', snapshotEvents: () => events } }
    let projectionState = personalBotContextProjection.init()
    const projection = { stateOf: () => projectionState }
    const before = buildStatePack({ state: await store.read() })
    console.log(`   initial pack: ${before.chars} chars; contains decision=${before.text.includes(DECISION)}`)
    const initial = await injectForStep({
      ctx: {},
      agent,
      store,
      service,
      projection,
      step: 1,
      turn: 1,
      decision: { kind: 'enter', messages: [] },
    })
    const initialMessage = initial.decision.messages.at(-1)
    events.push({ type: 'user/message', seq: ++seq, time: Date.now(), data: { ...initialMessage, turn: 1 } })
    projectionState = personalBotContextProjection.apply(projectionState, events.at(-1))

    for (let index = 1; index <= 3; index += 1) {
      events.push({ type: 'compaction/end', seq: ++seq, time: Date.now(), data: { compactionId: `c${index}` } })
      projectionState = personalBotContextProjection.apply(projectionState, events.at(-1))
      const result = await injectForStep({
        ctx: {},
        agent,
        store,
        service,
        projection,
        step: 1,
        turn: index + 1,
        decision: { kind: 'enter', messages: [] },
      })
      const text = result.decision.messages.at(-1)?.content?.[0]?.text ?? ''
      console.log(
        `2.${index} compaction/end seq=${seq}: injected=${result.injected} reason=${result.reason} containsDecision=${text.includes(DECISION)}`,
      )
      if (!result.injected || !text.includes(DECISION)) throw new Error('decision lost after compaction')
      const message = result.decision.messages.at(-1)
      const event = { type: 'user/message', seq: ++seq, time: Date.now(), data: { ...message, turn: 1 } }
      events.push(event)
      projectionState = personalBotContextProjection.apply(projectionState, event)
    }

    const next = buildStatePack({ state: await store.read() })
    const line = next.text.split('\n').find((item) => item.includes(DECISION)) ?? ''
    console.log(`3. next request pack: ${next.chars} chars, rev ${next.rev}; contains decision=${Boolean(line)}`)
    console.log(`   ${line.slice(0, 160)}`)
    if (!line) throw new Error('next request pack lost the decision')
    console.log('\nPASS: the decision survived three compactions and is in the next request pack.')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(`FAIL: ${String(error?.stack ?? error)}`)
  process.exitCode = 1
})
