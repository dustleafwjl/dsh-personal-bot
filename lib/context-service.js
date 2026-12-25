/**
 * Context budget service (`personalBotContext`).
 *
 * One instance per process/data directory is shared by the tool half, the
 * injector and the HTTP host. It owns the per-turn tool-output budget, the
 * bounded tool-result wrapper, the context meter snapshot and the append-only
 * `context-log.jsonl`.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { estimateTokens } from './context-pack.js'

export const TOOL_RESULT_MAX_CHARS = 8000
export const TURN_TOOL_MAX_CHARS = 20000
export const WARN_RATIO = 0.55
export const CRITICAL_RATIO = 0.57
export const GATE_RATIO = 0.58
export const RETAIN_RATIO = 0.08
export const SUMMARY_MAX_TOKENS = 8192
export const DEFAULT_CONTEXT_WINDOW = 1_048_576
export const DEFAULT_OUTPUT_RESERVE = 256_000
export const DEFAULT_HEADROOM = 65_536
export const CONTEXT_LOG_MAX_BYTES = 1024 * 1024
/** A context sample older than this is reported as stale in the Workbench. */
export const CONTEXT_STALE_MS = 10 * 60 * 1000

const SERVICE_SYMBOL = Symbol.for('dsh-personal-bot.context-service')
const PUBLISHED_SYMBOL = Symbol.for('dsh-personal-bot.published-context')

function ratio(value, fallback) {
  return Number.isFinite(Number(value)) ? Math.max(0, Math.min(1, Number(value))) : fallback
}

/** `ceil(cjk / 1.5 + (chars - cjk) / 4)` lives in context-pack; re-exported. */
export { estimateTokens }

/** Cut one model-visible result to the hard single-result budget. */
export function boundToolResult(result, maxChars = TOOL_RESULT_MAX_CHARS) {
  if (!result || typeof result !== 'object') return result
  const text = typeof result.text === 'string' ? result.text : String(result.text ?? '')
  if (text.length <= maxChars) return result
  const tailChars = 1500
  const headChars = Math.max(0, maxChars - tailChars - '…[middle pruned]…'.length)
  return {
    ...result,
    text: `${text.slice(0, headChars)}…[middle pruned]…${text.slice(-tailChars)}`,
    truncated: true,
    originalChars: text.length,
  }
}

/** Read the last `assistant/message` usage from a session event list. */
export function lastAssistantUsage(events = []) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type !== 'assistant/message') continue
    const total = Number(event.data?.usage?.totalTokens ?? event.data?.message?.usage?.totalTokens)
    if (Number.isFinite(total) && total > 0) return total
  }
  return null
}

/** Character-estimate a whole event log for the last-resort pressure path. */
export function estimateEventsTokens(events = []) {
  let chars = 0
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== 'object') continue
    if (event.type === 'user/message' || event.type === 'assistant/message' || event.type === 'tool/result') {
      const content = event.data?.message?.content ?? event.data?.content ?? event.data?.result ?? ''
      if (typeof content === 'string') chars += content.length
      else {
        try {
          chars += JSON.stringify(content).length
        } catch {
          chars += 0
        }
      }
    }
  }
  return Math.ceil(chars / 4)
}

function contextWindowFromEvents(events = []) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const data = events[index]?.data
    const window = Number(data?.contextWindow ?? data?.header?.contextWindow ?? data?.request?.contextWindow)
    if (Number.isFinite(window) && window > 0) return window
  }
  return null
}

/**
 * Staleness only means "never sampled" or "the last sample is older than
 * CONTEXT_STALE_MS". Ledger revision changes are tracked separately by
 * `contextPendingInjection`.
 */
export function contextStatusStale(status, now = Date.now()) {
  if (!status || typeof status !== 'object') return true
  const sampledAt = typeof status.at === 'number' ? status.at : Date.parse(status.at)
  if (!Number.isFinite(sampledAt)) return true
  const age = Number(now) - sampledAt
  if (!Number.isFinite(age)) return true
  return age > CONTEXT_STALE_MS
}

/** The ledger moved since the sample; the next injection will pick it up. */
export function contextPendingInjection(status, ledgerRevision) {
  if (!Number.isInteger(ledgerRevision)) return false
  const sampledRevision = status?.ledgerRevision
  if (sampledRevision === null || sampledRevision === undefined || sampledRevision === '') return false
  const revision = Number(sampledRevision)
  return Number.isInteger(revision) && revision !== ledgerRevision
}

/**
 * Per-data-directory budget service. The injector provides it as
 * `personalBotContext`; tools fall back to a process-wide instance so a
 * half-loaded composition still enforces the hard limits.
 */
export class ContextBudgetService {
  constructor(options = {}) {
    this.dataDir = options.dataDir
    this.store = options.store ?? null
    this.config = {
      packTargetChars: Number(options.config?.packTargetChars ?? 4000),
      packHardChars: Number(options.config?.packHardChars ?? 6000),
      toolResultMaxChars: Number(options.config?.toolResultMaxChars ?? TOOL_RESULT_MAX_CHARS),
      turnToolMaxChars: Number(options.config?.turnToolMaxChars ?? TURN_TOOL_MAX_CHARS),
      warnRatio: ratio(options.config?.warnRatio, WARN_RATIO),
      criticalRatio: ratio(options.config?.criticalRatio, CRITICAL_RATIO),
      gateRatio: ratio(options.config?.gateRatio, GATE_RATIO),
      defaultContextWindow: Number(options.config?.defaultContextWindow ?? DEFAULT_CONTEXT_WINDOW),
      outputReserveTokens: Number(options.config?.outputReserveTokens ?? DEFAULT_OUTPUT_RESERVE),
      headroomTokens: Number(options.config?.headroomTokens ?? DEFAULT_HEADROOM),
    }
    this.turns = new Map()
    this.focus = new Map()
    this.reconciledCompactionSeqs = new Map()
    this.lastPack = null
    this.lastInjectionAt = null
    this.lastInjectionTurn = null
    this.lastInjectionStep = null
    this.injectionCount = 0
    this.lastCompactionAt = null
    this.compactionCount = 0
    this.injectionFailures = 0
    this.lastInjectionError = null
    this.lastPressure = null
    this.lastStatus = null
  }

  get logPath() {
    return path.join(this.dataDir ?? '.', 'context-log.jsonl')
  }

  beginTurn(sessionId, turn) {
    const key = String(sessionId ?? 'unknown')
    this.turns.set(key, { turn: Number.isInteger(turn) ? turn : 0, chars: 0 })
  }

  /** Check the turn budget *before* a tool reads its payload. */
  checkTurnBudget({ sessionId, turn, estimatedChars = 0, maxChars = this.config.turnToolMaxChars } = {}) {
    const key = String(sessionId ?? 'unknown')
    const bucket = this.turns.get(key)
    const used = bucket && bucket.turn === turn ? bucket.chars : 0
    const projected = used + Math.max(0, Number(estimatedChars) || 0)
    return { allowed: projected <= maxChars, used, projected, limit: maxChars }
  }

  recordToolOutput({ sessionId, turn, chars }) {
    const key = String(sessionId ?? 'unknown')
    const bucket = this.turns.get(key)
    if (!bucket || bucket.turn !== turn) {
      this.turns.set(key, { turn: Number.isInteger(turn) ? turn : 0, chars: Math.max(0, Number(chars) || 0) })
      return
    }
    bucket.chars += Math.max(0, Number(chars) || 0)
  }

  /**
   * Wrap one tool result: enforce the per-turn pre-read budget and the
   * single-result cap. Returning `budgetExceeded` avoids reading the payload.
   */
  beforeTool(exec, toolName, ctx) {
    const { sessionId, turn } = turnOf(exec, ctx)
    // Without an agent/turn attachment there is no real turn to budget; the
    // call is a direct test or script invocation. Real model calls always
    // carry `exec.agent`.
    if (!exec?.agent && !Number.isInteger(exec?.turn)) {
      return { allowed: true, sessionId, turn, uncounted: true }
    }
    const bucket = this.turns.get(sessionId)
    if (!bucket || bucket.turn !== turn) this.beginTurn(sessionId, turn)
    const gate = this.checkTurnBudget({
      sessionId,
      turn,
      estimatedChars: this.config.toolResultMaxChars,
    })
    if (!gate.allowed) {
      return {
        allowed: false,
        result: {
          text: `本轮工具输出已达 ${this.config.turnToolMaxChars.toLocaleString('en-US')} 字符上限；请用 personal_bot_recall 检索或分段读取。`,
          truncated: true,
          budgetExceeded: true,
          tool: toolName,
          usedChars: gate.used,
          limitChars: gate.limit,
        },
      }
    }
    return { allowed: true, sessionId, turn }
  }

  afterTool(exec, value, ctx) {
    const { sessionId, turn } = turnOf(exec, ctx)
    const bounded = boundToolResult(value, this.config.toolResultMaxChars)
    const chars = typeof bounded?.text === 'string' ? bounded.text.length : 0
    this.recordToolOutput({ sessionId, turn, chars })
    return bounded
  }

  setFocus(sessionId, spaceId) {
    if (!sessionId || !spaceId) return
    this.focus.set(String(sessionId), String(spaceId))
    this.lastFocusAt = new Date().toISOString()
  }

  getFocus(sessionId) {
    return this.focus.get(String(sessionId ?? '')) ?? null
  }

  recordPack(pack) {
    if (!pack) return
    this.lastPack = {
      chars: pack.chars,
      tokens: pack.tokens,
      hash: pack.hash,
      at: pack.generatedAt,
      rev: pack.rev,
    }
  }

  recordInjection({ pack, turn, step, compactionSeq = null }) {
    this.lastInjectionAt = new Date().toISOString()
    this.lastInjectionTurn = turn
    this.lastInjectionStep = step
    this.injectionCount += 1
    this.lastInjectionCompactionSeq = compactionSeq
    this.injectionFailures = 0
    this.lastInjectionError = null
    if (pack) this.recordPack(pack)
  }

  recordInjectionFailure(error) {
    this.injectionFailures += 1
    this.lastInjectionError = String(error?.message ?? error)
    return this.injectionFailures
  }

  recordCompaction({ at = new Date().toISOString(), count = null } = {}) {
    this.lastCompactionAt = at
    this.compactionCount = Number.isInteger(count) ? count : this.compactionCount + 1
  }

  get degraded() {
    return this.injectionFailures >= 3
  }

  thresholdTokens(contextWindow) {
    const W = Number.isFinite(contextWindow) ? contextWindow : this.config.defaultContextWindow
    const gate = Math.floor(W * this.config.gateRatio)
    const capacity = Math.max(0, W - this.config.outputReserveTokens - this.config.headroomTokens)
    return Math.max(0, Math.min(gate, capacity))
  }

  /**
   * Build the `/context` payload. Measurement order:
   * tokenMeter → last assistant usage → character estimate → unavailable.
   */
  async status({ session = null, events = [], ctx = null, state = null } = {}) {
    let pressureTokens = null
    let contextWindow = null
    let source = null
    const tokenMeter = ctx?.tokenMeter ?? ctx?.get?.('tokenMeter')
    if (session && tokenMeter?.measure) {
      try {
        const measured = tokenMeter.measure(session)
        const total = Number(measured?.totalTokens)
        if (Number.isFinite(total) && total >= 0) {
          pressureTokens = total
          source = 'token-meter'
          contextWindow = Number(measured?.contextWindow ?? measured?.window)
        }
      } catch {
        /* fall through */
      }
    }
    // DSH 0.4's TokenMeasurement has no window field: route capacity and the
    // latest provider-reported pressure come from the contextPressure service.
    // Older DSH releases exposed the window on measure(), kept above as a
    // compatibility fallback for users who install a slightly older host.
    if (session && tokenMeter && typeof tokenMeter.contextPressure === 'function') {
      try {
        const pressure = tokenMeter.contextPressure(session)
        const window = Number(pressure?.contextWindow)
        if (Number.isFinite(window) && window > 0) contextWindow = window
        if (!Number.isFinite(pressureTokens)) {
          const promptTokens = Number(pressure?.pressureTokens)
          if (Number.isFinite(promptTokens) && promptTokens >= 0) {
            pressureTokens = promptTokens
            source = 'token-meter'
          }
        }
      } catch {
        /* keep the measurement fallback */
      }
    }
    if (!Number.isFinite(pressureTokens)) {
      const usage = lastAssistantUsage(events)
      if (Number.isFinite(usage)) {
        pressureTokens = usage
        source = 'assistant-usage'
      }
    }
    if (!Number.isFinite(contextWindow)) contextWindow = contextWindowFromEvents(events)
    if (!Number.isFinite(contextWindow)) contextWindow = this.config.defaultContextWindow
    if (!Number.isFinite(pressureTokens)) {
      const estimated = estimateEventsTokens(events)
      if (estimated > 0) {
        pressureTokens = estimated
        source = 'char-estimate'
      }
    }
    if (!Number.isFinite(pressureTokens)) {
      return {
        ok: false,
        code: 'CONTEXT_METER_UNAVAILABLE',
        available: false,
        degraded: this.degraded,
        lastInjectionAt: this.lastInjectionAt,
        lastInjectionTurn: this.lastInjectionTurn,
        injectionCount: this.injectionCount,
        compactionCount: this.compactionCount,
        packChars: this.lastPack?.chars ?? null,
        packTokens: this.lastPack?.tokens ?? null,
        packHash: this.lastPack?.hash ?? null,
        thresholdTokens: this.thresholdTokens(contextWindow),
        contextWindow,
      }
    }
    const percent = contextWindow > 0 ? (pressureTokens / contextWindow) * 100 : 0
    const usable = Math.max(1, contextWindow - this.config.outputReserveTokens)
    const usablePercent = (pressureTokens / usable) * 100
    const threshold = this.thresholdTokens(contextWindow)
    const status = {
      ok: true,
      available: true,
      contextWindow,
      pressureTokens,
      percent,
      usablePercent,
      thresholdTokens: threshold,
      packChars: this.lastPack?.chars ?? null,
      packTokens: this.lastPack?.tokens ?? null,
      packHash: this.lastPack?.hash ?? null,
      lastInjectionAt: this.lastInjectionAt,
      lastInjectionTurn: this.lastInjectionTurn,
      lastInjectionStep: this.lastInjectionStep,
      injectionCount: this.injectionCount,
      compactionCount: this.compactionCount,
      warn: percent >= this.config.warnRatio * 100,
      critical: percent >= this.config.criticalRatio * 100,
      gate: percent >= this.config.gateRatio * 100,
      degraded: this.degraded,
      stale: false,
      source,
      thresholdRatio: this.config.gateRatio,
      retainRatio: RETAIN_RATIO,
      summaryMaxTokens: SUMMARY_MAX_TOKENS,
      ledgerRevision: Number.isInteger(state?.ledgerRevision) ? state.ledgerRevision : null,
      at: new Date().toISOString(),
    }
    this.lastPressure = status
    this.lastStatus = status
    return status
  }

  /** Append one JSON line; rotate at 1 MB keeping one `.1` file. */
  async logEvent(event) {
    if (!this.dataDir) return
    const line = `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`
    try {
      await fs.mkdir(this.dataDir, { recursive: true })
      try {
        const stat = await fs.stat(this.logPath)
        if (stat.size > CONTEXT_LOG_MAX_BYTES) {
          await fs.rm(`${this.logPath}.1`, { force: true })
          await fs.rename(this.logPath, `${this.logPath}.1`)
        }
      } catch {
        /* no log yet */
      }
      await fs.appendFile(this.logPath, line, 'utf8')
    } catch {
      /* logging must never block a request */
    }
  }

  async readLastEvent() {
    if (!this.dataDir) return null
    try {
      const raw = await fs.readFile(this.logPath, 'utf8')
      const lines = raw.trim().split('\n')
      for (let index = lines.length - 1; index >= 0; index -= 1) {
        try {
          return JSON.parse(lines[index])
        } catch {
          /* skip a torn line */
        }
      }
    } catch {
      return null
    }
    return null
  }
}

/** Resolve the session/turn a tool execution belongs to. */
export function turnOf(exec, ctx) {
  const agent = exec?.agent
  const sessionId = String(
    agent?.session?.id ?? agent?.session?.sessionId ?? agent?.id ?? exec?.sessionId ?? 'unknown',
  )
  let turn = Number.isInteger(exec?.turn) ? exec.turn : null
  if (turn === null && agent?.session) {
    try {
      const projected = ctx?.get?.('agents')?.turnBoundaryOf?.(agent.session)
      if (projected && Number.isInteger(projected.lastTurn)) turn = projected.lastTurn
    } catch {
      /* projection unavailable */
    }
  }
  if (turn === null && Number.isInteger(agent?.turn)) turn = agent.turn
  return { sessionId, turn: turn ?? 0 }
}

/**
 * Resolve the shared service. The injector registers it as
 * `personalBotContext`; tests and half-loaded compositions get one instance
 * per data directory from a process-wide table.
 */
export function publishContextService(dataDir, service) {
  if (!dataDir || !service) return
  let table = globalThis[PUBLISHED_SYMBOL]
  if (!(table instanceof Map)) {
    table = new Map()
    globalThis[PUBLISHED_SYMBOL] = table
  }
  table.set(String(dataDir), service)
}

export function getPublishedContextService(dataDir) {
  const table = globalThis[PUBLISHED_SYMBOL]
  return table instanceof Map ? table.get(String(dataDir ?? '')) ?? null : null
}

export function resolveContextService(ctx, store, config = {}) {
  const provided = ctx?.get?.('personalBotContext')
  if (provided && typeof provided.checkTurnBudget === 'function') return provided
  const published = getPublishedContextService(store?.directory ?? config.dataDir)
  if (published) return published
  let table = globalThis[SERVICE_SYMBOL]
  if (!(table instanceof Map)) {
    table = new Map()
    globalThis[SERVICE_SYMBOL] = table
  }
  const key = String(store?.directory ?? config.dataDir ?? 'default')
  let service = table.get(key)
  if (!service) {
    service = new ContextBudgetService({ dataDir: store?.directory ?? config.dataDir, store, config })
    table.set(key, service)
  }
  return service
}
