/**
 * Shared test harness for the context-management tests. Not a test file; the
 * runner glob only picks up `*.test.js`.
 */
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../tools.js'
import { MemoryStore } from '../lib/store.js'

export async function makeToolsHarness(t, options = {}) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-ctx-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const tools = new Map()
  const commands = new Map()
  const sessions = options.sessions ?? {}
  const services = options.services ?? {}
  const ctx = {
    tools: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
    },
    effect(callback) {
      return callback()
    },
    get(name) {
      if (Object.prototype.hasOwnProperty.call(services, name)) return services[name]
      if (name === 'commands') {
        return {
          register(definition) {
            commands.set(definition.name, definition)
            return () => commands.delete(definition.name)
          },
        }
      }
      if (name === 'sessions') {
        return {
          get(sessionId) {
            const events = sessions[sessionId]
            if (!events) return undefined
            return { snapshotEvents: () => events }
          },
        }
      }
      return undefined
    },
  }
  const applied = apply(ctx, options.config ?? {})
  if (applied !== undefined) throw new Error('a tool plugin apply result must be void for Cordis')
  const store = new MemoryStore(path.join(home, 'personal-bot'))
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await fs.rm(home, { recursive: true, force: true })
  })
  const call = async (name, args = {}, exec = {}) => {
    const definition = tools.get(name)
    if (!definition) throw new Error(`tool ${name} not registered`)
    return definition.execute(args, exec)
  }
  const callWithTurn = (name, args = {}, sessionId = 'session-1', turn = 1) =>
    call(name, args, { agent: { session: { id: sessionId } }, turn })
  return { home, dir: path.join(home, 'personal-bot'), store, tools, commands, call, callWithTurn }
}

/** A human user message event in the DSH session shape. */
export function userEvent(text, { id = 'msg-1', seq = 1, turn = 1, at = '2026-12-10T00:00:00.000Z' } = {}) {
  return {
    type: 'user/message',
    seq,
    time: Date.parse(at),
    data: {
      id,
      turn,
      source: { kind: 'user' },
      content: [{ type: 'text', text }],
    },
  }
}

/** A minimal v1 state document used by migration tests. */
export function v1State() {
  return {
    version: 1,
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
    spaces: {
      sp_one: {
        id: 'sp_one',
        name: '发布准备',
        goal: '把发布流程固定下来',
        status: 'active',
        revision: 3,
        updatedAt: '2026-12-09T00:00:00.000Z',
        brief: {
          progress: '待决定',
          suggestions: [],
          conventions: ['发布只对 official registry'],
          decisions: ['发布前必须确认'],
          log: [],
          openQuestions: [],
          nextSteps: [],
        },
        tasks: [],
        verifications: [],
      },
    },
    ledger: [
      {
        id: 'lg_legacy01',
        kind: 'constraint',
        text: '旧约束',
        scope: 'all',
        replaces: '旧做法',
        status: 'active',
        createdAt: '2026-12-09T00:00:00.000Z',
        updatedAt: '2026-12-09T00:00:00.000Z',
      },
    ],
  }
}
