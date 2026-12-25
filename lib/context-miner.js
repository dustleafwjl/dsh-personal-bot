/**
 * Background decision miner.
 *
 * Idle user turns are summarized by the current route into at most three
 * *candidates*. Candidates never enter the authoritative State Pack sections;
 * a person must confirm them. Quotes are verified verbatim in code, because
 * model output is untrusted.
 */
import {
  LEDGER_TEXT_MAX,
  bumpLedgerRevision,
  createLedgerEntry,
  findActiveDuplicate,
  normalizeFactText,
  normalizeScope,
  nowIso,
} from './store.js'

export const MINER_IDLE_MINUTES = 10
export const MINER_MAX_CANDIDATES = 3
export const MINER_FAILURE_BACKOFF_MS = 5 * 60 * 1000
export const MINER_MAX_ATTEMPTS = 5
export const MINER_CURSOR_PAGE = 30

const SENSITIVE = /api[-_ ]?key|secret|password|passwd|token|私钥|密钥|密码|身份证|护照|病历|健康|银行卡|信用卡|余额/i

/** Return the last human (composer) message in an event log. */
export function lastHumanMessage(events = []) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type !== 'user/message') continue
    const kind = event.data?.source?.kind
    if (kind !== 'user' && kind !== undefined) continue
    return {
      id: String(event.data?.id ?? event.seq),
      seq: Number(event.seq),
      time: event.time,
      text: messageText(event.data?.message?.content ?? event.data?.content),
    }
  }
  return null
}

/** Human messages newer than `cursor`, capped to the prompt page size. */
export function minerInputMessages(events = [], cursor = -1) {
  const rows = []
  for (const event of Array.isArray(events) ? events : []) {
    if (event?.type !== 'user/message') continue
    const kind = event.data?.source?.kind
    if (kind !== 'user' && kind !== undefined) continue
    const seq = Number(event.seq)
    if (!Number.isFinite(seq) || seq <= cursor) continue
    const text = messageText(event.data?.message?.content ?? event.data?.content)
    if (!text) continue
    rows.push({ id: String(event.data?.id ?? event.seq), seq, text: text.slice(0, 1500), time: event.time })
  }
  return rows.slice(-MINER_CURSOR_PAGE)
}

function messageText(content) {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim()
}

function timeMs(value) {
  if (typeof value === 'number') return value
  const parsed = Date.parse(String(value ?? ''))
  return Number.isFinite(parsed) ? parsed : 0
}

function parseJsonArray(text) {
  const raw = String(text ?? '').trim()
  const start = raw.indexOf('[')
  const end = raw.lastIndexOf(']')
  if (start === -1 || end <= start) return null
  try {
    const value = JSON.parse(raw.slice(start, end + 1))
    return Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

/** Collect text from a provider stream or a plain string result. */
async function collectLlmText(llm, request) {
  const result = await llm.stream(request)
  if (typeof result === 'string') return result
  if (result && typeof result.text === 'string') return result.text
  if (result && typeof result[Symbol.asyncIterator] === 'function') {
    let text = ''
    for await (const chunk of result) {
      if (typeof chunk === 'string') text += chunk
      else if (typeof chunk?.text === 'string') text += chunk.text
      else if (typeof chunk?.delta?.text === 'string') text += chunk.delta.text
    }
    return text
  }
  return ''
}

const SYSTEM_PROMPT = [
  'You extract durable decisions from a user\'s own words.',
  'Return ONLY a JSON array with at most 3 objects:',
  '{"text": string (<=200 chars, current rule/decision), "quote": string (verbatim substring of the cited user message), "messageId": string, "scope": "all" | "space:<id>", "supersedes": string[]}',
  'Only include things the user actually decided or asked to be remembered.',
  'Never invent, never include credentials, health, identity or financial data.',
  'Return [] when there is no durable decision.',
].join('\n')

/** Create a miner bound to one store. */
export function createMiner(options = {}) {
  const { store, llm = null, config = {}, now = () => Date.now(), log = () => {} } = options
  const idleMinutes = Number(config.minerIdleMinutes ?? MINER_IDLE_MINUTES)
  const idleMs = Math.max(0, idleMinutes) * 60 * 1000
  const sessions = new Map()

  return {
    /** Register or refresh the session snapshot source used by the timer. */
    noteSession({ sessionId, agent = null, events = null, provider = null, model = null } = {}) {
      if (!sessionId) return
      sessions.set(String(sessionId), {
        agent,
        events,
        provider,
        model,
        notedAt: now(),
      })
    },

    sessionCount() {
      return sessions.size
    },

    /**
     * Run one pass. Returns `{ok, added, candidates, skipped}` and never
     * throws for a single session failure.
     */
    async runOnce(at = now()) {
      const state = await store.read()
      const result = { ok: true, added: 0, candidates: [], skipped: 0, attempts: 0 }
      if (state.version < 2) {
        result.skipped = sessions.size
        result.reason = 'migration-required'
        return result
      }
      for (const [sessionId, entry] of sessions) {
        let events = entry.events
        if (!Array.isArray(events) && entry.agent?.session) {
          try {
            events = entry.agent.session.snapshotEvents()
          } catch {
            events = []
          }
        }
        if (!Array.isArray(events)) events = []
        const failure = state.miner?.failures?.[sessionId]
        if (failure?.attempts >= MINER_MAX_ATTEMPTS) {
          result.skipped += 1
          continue
        }
        if (failure?.retryAt && timeMs(failure.retryAt) > at) {
          result.skipped += 1
          continue
        }
        const cursor = Number.isInteger(state.miner?.cursors?.[sessionId]) ? state.miner.cursors[sessionId] : -1
        const last = lastHumanMessage(events)
        if (!last) {
          result.skipped += 1
          continue
        }
        if (at - timeMs(last.time) < idleMs) {
          result.skipped += 1
          continue
        }
        const fresh = minerInputMessages(events, cursor)
        if (fresh.length === 0) {
          result.skipped += 1
          continue
        }
        if (!llm || typeof llm.stream !== 'function') {
          result.skipped += 1
          log('MINER_UNAVAILABLE')
          continue
        }
        result.attempts += 1
        try {
          let provider = entry.provider
          let model = entry.model
          if (!provider || !model) {
            const current = entry.agent?.model?.current?.()
            provider ??= current?.provider
            model ??= current?.model
          }
          provider ??= entry.agent?.options?.provider
          model ??= entry.agent?.options?.model
          if (!provider || !model) throw new Error('MINER_UNAVAILABLE')
          const text = await collectLlmText(llm, {
            provider,
            model,
            purpose: 'miner',
            maxTokens: 1024,
            temperature: 0,
            system: SYSTEM_PROMPT,
            messages: [
              {
                role: 'user',
                content: [
                  {
                    type: 'text',
                    text: fresh
                      .map((message) => JSON.stringify({ messageId: message.id, text: message.text }))
                      .join('\n'),
                  },
                ],
              },
            ],
          })
          const parsed = parseJsonArray(text)
          if (!parsed) throw new Error('MINER_INVALID_JSON')
          const addedIds = await commitCandidates(store, state, {
            parsed,
            fresh,
            sessionId,
            provider: entry.provider,
            model: entry.model,
            now: at,
          })
          result.added += addedIds.length
          result.candidates.push(...addedIds)
        } catch (error) {
          await recordFailure(store, sessionId, at)
          log(`MINER_FAILED:${String(error?.message ?? error)}`)
        }
      }
      return result
    },
  }
}

async function commitCandidates(store, currentState, { parsed, fresh, sessionId, provider, model, now: at }) {
  const byId = new Map(fresh.map((message) => [message.id, message]))
  const accepted = []
  await store.mutate((state) => {
    let cursor = Number.isInteger(state.miner.cursors[sessionId]) ? state.miner.cursors[sessionId] : -1
    for (const message of fresh) cursor = Math.max(cursor, message.seq)
    state.miner.cursors[sessionId] = cursor
    delete state.miner.failures[sessionId]
    state.miner.lastRunAt = new Date(at).toISOString()
    for (const candidate of parsed.slice(0, MINER_MAX_CANDIDATES)) {
      if (!candidate || typeof candidate !== 'object') continue
      const text = String(candidate.text ?? '').trim()
      const quote = String(candidate.quote ?? '').trim()
      const messageId = String(candidate.messageId ?? '').trim()
      if (!text || text.length > LEDGER_TEXT_MAX) continue
      if (!quote || !messageId) continue
      if (SENSITIVE.test(text) || SENSITIVE.test(quote)) continue
      const source = byId.get(messageId)
      if (!source || !source.text.includes(quote)) continue
      const scope = normalizeScope(candidate.scope ?? 'all')
      if (!scope || scope.type === 'label') continue
      if (scope.type === 'space' && !state.spaces?.[scope.id]) continue
      if (findActiveDuplicate(state, { kind: 'decision', scope, text })) continue
      const duplicateCandidate = state.ledger.some(
        (entry) =>
          entry.status === 'candidate' &&
          entry.kind === 'decision' &&
          normalizeFactText(entry.text) === normalizeFactText(text),
      )
      if (duplicateCandidate) continue
      const confidence = Number(candidate.confidence)
      const entry = createLedgerEntry({
        kind: 'decision',
        text,
        scope,
        status: 'candidate',
        origin: 'auto',
        sourceConversation: sessionId,
        sourceMessageId: messageId,
        sourceQuote: quote,
        evidenceRef: `msg:${messageId}`,
        confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0.6,
      })
      entry.provider = provider ?? null
      entry.model = model ?? null
      state.ledger.push(entry)
      bumpLedgerRevision(state)
      accepted.push(entry.id)
    }
    return accepted
  })
  return accepted
}

async function recordFailure(store, sessionId, at) {
  await store.mutate((state) => {
    const previous = state.miner.failures[sessionId]
    const attempts = Math.min(MINER_MAX_ATTEMPTS, (previous?.attempts ?? 0) + 1)
    state.miner.failures[sessionId] = {
      attempts,
      retryAt: new Date(at + MINER_FAILURE_BACKOFF_MS).toISOString(),
    }
    state.miner.lastRunAt = new Date(at).toISOString()
    return state.miner.failures[sessionId]
  })
}
