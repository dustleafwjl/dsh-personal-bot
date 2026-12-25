/**
 * `personal-bot-context` preset plugin.
 *
 * Projects compaction/turn boundaries, builds one bounded State Pack per
 * eligible step and appends it as a hidden user-role message. The pack is a
 * view over the ledger; the summary is never trusted as a fact store.
 */
import { createHash, randomUUID } from 'node:crypto'
import { ContextBudgetService, publishContextService } from './context-service.js'
import { buildStatePack } from './context-pack.js'
import { createMiner } from './context-miner.js'
import { runReconcile } from './reconcile.js'
import { MemoryStore, dataRoot } from './store.js'
import { deriveAnswerPairs } from './pairs.js'

export const name = 'personal-bot-context'
export const inject = ['agents', 'sessionProjections']

export const PACK_SOURCE_KIND = 'personal-bot/state-pack'
export const PROJECTION_KEY = 'personalBotContext'

const PROJECTION_INIT = () => ({
  lastPackHash: null,
  lastInjectedTurn: null,
  lastInjectedStep: null,
  lastInjectionAt: null,
  lastInjectionCompactionSeq: -1,
  lastCompactionEndSeq: -1,
  lastCompactionAt: null,
  compactionCount: 0,
  focusSpaceId: null,
  lastToolOutputTurn: null,
  lastToolOutputChars: 0,
})

/** A permissive schema: projection state is already plain JSON. */
const projectionSchema = {
  parse(value) {
    return value
  },
}

export const personalBotContextProjection = {
  key: PROJECTION_KEY,
  stateVersion: 1,
  stateSchema: projectionSchema,
  init: PROJECTION_INIT,
  apply(state, event) {
    if (event?.type === 'compaction/end') {
      return {
        ...state,
        lastCompactionEndSeq: Number(event.seq),
        lastCompactionAt: event.time ?? null,
        compactionCount: (state.compactionCount ?? 0) + 1,
      }
    }
    if (event?.type === 'turn/start') {
      return {
        ...state,
        lastToolOutputTurn: event.data?.turn ?? state.lastToolOutputTurn,
        lastToolOutputChars: 0,
      }
    }
    if (event?.type === 'user/message' && event.data?.source?.kind === PACK_SOURCE_KIND) {
      const source = event.data.source
      const text = source?.sections?.[0]?.text ?? ''
      const hash = source?.packHash ?? hashOf(text)
      return {
        ...state,
        lastPackHash: hash,
        lastInjectedTurn: source?.turn ?? state.lastInjectedTurn,
        lastInjectedStep: Number.isInteger(source?.step) ? source.step : state.lastInjectedStep,
        lastInjectionAt: event.time ? new Date(event.time).toISOString() : new Date().toISOString(),
        lastInjectionCompactionSeq: Number.isInteger(source?.compactionSeq)
          ? source.compactionSeq
          : state.lastCompactionEndSeq,
      }
    }
    return state
  },
}

function hashOf(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex')
}

/** Local createUserMessage fallback with the same shape as dsh-llm's factory. */
export function createLocalUserMessage(input) {
  return {
    id: randomUUID(),
    role: 'user',
    content: input.content,
    ...(input.source ? { source: input.source } : {}),
  }
}

/**
 * Decide whether this pre-step needs a pack. Pure and exported for tests.
 *
 * @returns {{inject:boolean, reason:string}}
 */
export function shouldInject(options = {}) {
  const {
    state = {},
    step = 1,
    packHash = null,
    enabled = true,
    migrationRequired = false,
    retryAt = null,
    now = Date.now(),
  } = options
  if (!enabled) return { inject: false, reason: 'disabled' }
  if (migrationRequired) return { inject: false, reason: 'migration-required' }
  if (retryAt && Number(retryAt) > now) return { inject: false, reason: 'backoff' }
  if (state.lastPackHash == null) return { inject: true, reason: 'first-run' }
  if (Number(state.lastCompactionEndSeq) > Number(state.lastInjectionCompactionSeq ?? -1)) {
    return { inject: true, reason: 'compaction' }
  }
  if (Number(step) === 1 && state.lastPackHash !== packHash) return { inject: true, reason: 'new-turn' }
  return { inject: false, reason: 'unchanged' }
}

/** Build the hidden user-role message; the pack text is escaped by the builder. */
export function buildInjectionMessage(pack, options = {}) {
  const createUserMessage = options.createUserMessage ?? createLocalUserMessage
  const text = `<system-reminder>\n${pack.text}\n</system-reminder>`
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: {
      kind: PACK_SOURCE_KIND,
      form: 'snapshot',
      sections: [{ name: 'state-pack', text: pack.text }],
      packHash: pack.hash,
      packRev: pack.rev,
      step: options.step ?? null,
      compactionSeq: options.compactionSeq ?? null,
    },
  })
}

/** Latest active space whose name appears in recent user text, if any. */
export function inferFocusFromEvents(state, events = []) {
  const spaces = Object.values(state?.spaces ?? {}).filter((space) => space?.status === 'active')
  if (spaces.length === 0) return null
  const text = (Array.isArray(events) ? events : [])
    .filter((event) => event?.type === 'user/message' && event.data?.source?.kind === 'user')
    .slice(-5)
    .map((event) => {
      const content = event.data?.message?.content ?? event.data?.content
      if (typeof content === 'string') return content
      if (Array.isArray(content)) return content.map((part) => part?.text ?? '').join(' ')
      return ''
    })
    .join('\n')
  for (const space of spaces) {
    if (space.name && text.includes(space.name)) return space.id
  }
  return null
}

async function resolveCreateUserMessage() {
  try {
    const module = await import('@deepseek-ai/dsh-llm')
    if (typeof module?.createUserMessage === 'function') return module.createUserMessage
  } catch {
    /* standalone tests and half-loaded compositions use the local shape */
  }
  return createLocalUserMessage
}

function sessionIdOf(agent) {
  return String(agent?.session?.id ?? agent?.id ?? 'unknown')
}

/**
 * One injection attempt. Exported so the selftest can drive the exact same
 * path with synthetic sessions.
 */
export async function injectForStep(options) {
  const {
    ctx,
    agent,
    store,
    service,
    projection,
    step,
    turn,
    decision,
    now = Date.now(),
    enabled = true,
    createUserMessage = createLocalUserMessage,
    runReconcileOnCompaction = true,
  } = options
  const sessionId = sessionIdOf(agent)
  let events = []
  try {
    events = typeof agent?.session?.snapshotEvents === 'function' ? agent.session.snapshotEvents() : []
  } catch {
    events = []
  }
  let state = await store.read()
  const migrationRequired = state.version < 2
  if (migrationRequired) return { decision, injected: false, reason: 'migration-required' }
  if (!enabled) return { decision, injected: false, reason: 'disabled' }
  const previous = projection.stateOf
    ? projection.stateOf(agent.session)
    : projection.get(sessionId) ?? PROJECTION_INIT()
  let lastCompactionEndSeq = Number(previous.lastCompactionEndSeq ?? -1)
  let compactionCount = Number(previous.compactionCount ?? 0)
  if (!Number.isFinite(lastCompactionEndSeq) || lastCompactionEndSeq < 0) {
    // Degraded projection (registration failed or cold fallback): scan the
    // already-materialized event list once for the latest compaction marker.
    let scannedCount = 0
    for (const event of events) {
      if (event?.type === 'compaction/end' && Number.isFinite(Number(event.seq))) {
        lastCompactionEndSeq = Math.max(lastCompactionEndSeq, Number(event.seq))
        scannedCount += 1
      }
    }
    compactionCount = Math.max(compactionCount, scannedCount)
  }
  const effectiveState = { ...previous, lastCompactionEndSeq, compactionCount }

  // A committed compaction is the one unconditional rehydration point.
  if (
    runReconcileOnCompaction &&
    lastCompactionEndSeq > Number(previous.lastInjectionCompactionSeq ?? -1) &&
    lastCompactionEndSeq !== Number(service.reconciledCompactionSeqs?.get(sessionId) ?? -1)
  ) {
    service.reconciledCompactionSeqs?.set(sessionId, lastCompactionEndSeq)
    try {
      const report = await runReconcile(store)
      await service.logEvent({
        event: 'compact',
        sessionId,
        turn,
        step,
        compactionCount,
        ok: report.ok,
        duplicates: report.duplicates.length,
        orphans: report.orphans.length,
      })
      service.recordCompaction({ count: compactionCount })
      state = await store.read()
    } catch (error) {
      await service.logEvent({ event: 'inject_failed', sessionId, turn, step, error: String(error?.message ?? error) })
    }
  }

  const focusSpaceId = service.getFocus(sessionId) ?? previous.focusSpaceId ?? inferFocusFromEvents(state, events)
  let pressure = null
  try {
    const measured = await service.status({ session: agent?.session, events, ctx, state })
    pressure = measured.available ? measured : null
  } catch {
    pressure = null
  }
  if (pressure?.gate) {
    const lastCompaction = service.lastCompactionAt ? Date.parse(service.lastCompactionAt) : 0
    const overdue = Date.now() - lastCompaction > 10 * 60 * 1000
    const lastLogged = service.lastOverdueLoggedAt ?? 0
    if (overdue && Date.now() - lastLogged > 10 * 60 * 1000) {
      service.lastOverdueLoggedAt = Date.now()
      await service.logEvent({
        event: 'status',
        action: 'COMPACTION_OVERDUE',
        sessionId,
        turn,
        step,
        percent: pressure.percent,
        pressureTokens: pressure.pressureTokens,
        compactionCount,
      })
    }
  }
  let pack
  try {
    pack = buildStatePack({
      state,
      focusSpaceId,
      pendingPairs: deriveAnswerPairs(events).pending,
      pressure,
      now,
      targetChars: service.config.packTargetChars,
      hardChars: service.config.packHardChars,
    })
  } catch (error) {
    service.recordInjectionFailure(error)
    await service.logEvent({ event: 'inject_failed', sessionId, turn, step, error: `PACK_BUILD_FAILED:${String(error?.message ?? error)}` })
    return { decision, injected: false, reason: 'pack-build-failed' }
  }
  service.recordPack(pack)
  const condition = shouldInject({
    state: effectiveState,
    step,
    packHash: pack.hash,
    enabled,
    migrationRequired,
    now,
  })
  if (!condition.inject) return { decision, injected: false, reason: condition.reason, pack }
  try {
    const message = buildInjectionMessage(pack, {
      createUserMessage,
      step,
      compactionSeq: lastCompactionEndSeq,
    })
    const next = {
      ...decision,
      messages: [...(decision.messages ?? []), message],
    }
    service.recordInjection({ pack, turn, step, compactionSeq: lastCompactionEndSeq })
    projection.onInjected?.({ sessionId, pack, step, turn, compactionSeq: lastCompactionEndSeq })
    if (service.getFocus(sessionId) == null && focusSpaceId) service.setFocus(sessionId, focusSpaceId)
    await service.logEvent({
      event: 'inject',
      sessionId,
      turn,
      step,
      packChars: pack.chars,
      packTokens: pack.tokens,
      packHash: pack.hash,
      percent: pressure?.percent ?? null,
      pressureTokens: pressure?.pressureTokens ?? null,
      compactionCount,
      reason: condition.reason,
    })
    return { decision: next, injected: true, reason: condition.reason, pack }
  } catch (error) {
    service.recordInjectionFailure(error)
    await service.logEvent({
      event: 'inject_failed',
      sessionId,
      turn,
      step,
      error: `INJECT_FAILED:${String(error?.message ?? error)}`,
      failures: service.injectionFailures,
    })
    return { decision, injected: false, reason: 'inject-failed' }
  }
}

/** Plugin entry point. */
export async function apply(ctx, config = {}) {
  const directory = dataRoot(config?.dataDir)
  const store = new MemoryStore(directory)
  const service = new ContextBudgetService({ dataDir: directory, store, config })
  // A preset plugin may not publish a service into the root realm (Cordis
  // rejects it as a preset-service leak). Publish process-wide instead; the
  // tool half, this injector and the Web host resolve the same instance.
  publishContextService(directory, service)

  let projectionHandle = null
  const fallback = new Map()
  const projection = {
    stateOf(session) {
      if (projectionHandle) return projectionHandle.stateOf(session)
      return fallback.get(sessionIdOf(session)) ?? PROJECTION_INIT()
    },
    get(sessionId) {
      return fallback.get(String(sessionId)) ?? PROJECTION_INIT()
    },
    onInjected({ sessionId, pack, step, turn, compactionSeq }) {
      if (projectionHandle) return
      const previous = fallback.get(String(sessionId)) ?? PROJECTION_INIT()
      fallback.set(String(sessionId), {
        ...previous,
        lastPackHash: pack.hash,
        lastInjectedTurn: turn,
        lastInjectedStep: step,
        lastInjectionAt: new Date().toISOString(),
        lastInjectionCompactionSeq: compactionSeq,
      })
    },
  }
  try {
    projectionHandle = await ctx.sessionProjections.register(personalBotContextProjection)
  } catch (error) {
    await service.logEvent({ event: 'inject_failed', error: `PROJECTION_UNAVAILABLE:${String(error?.message ?? error)}` })
  }

  const createUserMessage = await resolveCreateUserMessage()
  const enabled = config?.enabled !== false

  ctx.effect?.(() =>
    ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next()
      if (decision?.kind === 'reject' || payload?.signal?.aborted) return decision
      try {
        miner.noteSession({
          sessionId: sessionIdOf(payload.agent),
          agent: payload.agent,
          provider: payload.modelSelection?.provider,
          model: payload.modelSelection?.model,
        })
        return (
          await injectForStep({
            ctx,
            agent: payload.agent,
            store,
            service,
            projection,
            step: payload.step,
            turn: payload.turn,
            decision,
            enabled,
            createUserMessage,
          })
        ).decision
      } catch (error) {
        service.recordInjectionFailure(error)
        await service.logEvent({
          event: 'inject_failed',
          sessionId: sessionIdOf(payload.agent),
          turn: payload.turn,
          step: payload.step,
          error: String(error?.message ?? error),
        })
        return decision
      }
    }),
  )

  // Background miner: idle sessions only, never blocks a request.
  const minerEnabled = config?.minerEnabled !== false
  let timer = null
  const miner = createMiner({
    store,
    llm: ctx.get?.('llm') ?? null,
    config,
    log: (message) => {
      void service.logEvent({ event: 'status', action: 'miner', message })
    },
  })
  if (minerEnabled) {
    timer = setInterval(() => {
      void miner.runOnce().catch(() => {})
    }, 60_000)
    timer.unref?.()
  }
  ctx.effect?.(() => () => {
    if (timer) clearInterval(timer)
    return miner
  })

  // Daily reconcile (03:00 local): a 30-minute tick checks whether today's
  // report exists and only then writes one.
  const dailyTimer = setInterval(() => {
    void (async () => {
      const now = new Date()
      if (now.getHours() < 3) return
      const state = await store.read()
      const last = state.reconcile?.at ? new Date(state.reconcile.at) : null
      if (last && last.toDateString() === now.toDateString()) return
      await runReconcile(store).catch(() => {})
    })()
  }, 30 * 60 * 1000)
  dailyTimer.unref?.()
  ctx.effect?.(() => () => clearInterval(dailyTimer))

  // Cordis treats an async plugin's resolution as an effect result. A plain
  // object there is rejected as `Invalid effect`; the plugin exposes nothing
  // by return value, so keep the resolution void.
}
