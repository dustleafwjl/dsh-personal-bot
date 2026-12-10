/**
 * Question/reply pairing derived from a Session's event log.
 *
 * DSH already links every message to a turn (`event.data.turn`), so a reply
 * belongs to the same turn as the question(s) that started it. Nothing here is
 * persisted: the projection is recomputed from `snapshotEvents()` on demand and
 * therefore cannot drift from the transcript.
 */

const INTERNAL_SOURCE = 'personal-bot/notification'
const MAX_SUMMARY = 160

/**
 * A `user/message` is a human question only when it came from the composer
 * (`source.kind === 'user'`). DSH also injects runtime snapshots, time context,
 * schedule reminders and internal receipts as user-role events; none of them is
 * something a person asked, so none of them may appear as a pending question.
 */
function isHumanMessage(event) {
  const kind = event?.data?.source?.kind
  if (kind === INTERNAL_SOURCE) return false
  return kind === 'user' || kind === undefined
}

function textOf(content) {
  if (typeof content === 'string') return content.trim()
  if (!Array.isArray(content)) return ''
  return content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim()
}

function summarize(text) {
  const single = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return single.length > MAX_SUMMARY ? `${single.slice(0, MAX_SUMMARY - 1)}…` : single
}

/**
 * Group a Session event stream into answer pairs.
 *
 * @param {Array<{seq:number,type:string,time?:string,data?:object}>} events
 *   Deep session events as returned by `Session.snapshotEvents()`.
 * @returns {{
 *   pairs: Array<object>,
 *   pending: Array<object>,
 *   counts: {total:number, answered:number, pending:number, waiting:number, failed:number},
 *   generatedAt: string
 * }} pairs are ordered by their first event; each carries `questions[]` and
 * `replies[]` plus a `batch` flag when one reply covers several questions.
 */
export function deriveAnswerPairs(events = []) {
  const questions = []
  const replies = []
  const turnStarted = new Map()
  const turnEnded = new Map()
  // `user/message` carries no turn of its own; it belongs to the last
  // `turn/start` before it.
  let currentTurn = null

  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== 'object') continue
    const turn = Number(event.data?.turn)
    const hasTurn = Number.isInteger(turn)
    if (event.type === 'user/message') {
      if (!isHumanMessage(event)) continue
      const text = textOf(event.data?.message?.content ?? event.data?.content)
      if (!text) continue
      questions.push({
        id: String(event.data?.id ?? `seq-${event.seq}`),
        seq: Number(event.seq),
        turn: currentTurn,
        text: summarize(text),
        at: event.time ?? null,
      })
      continue
    }
    if (event.type === 'assistant/message') {
      const text = textOf(event.data?.message?.content)
      if (!text) continue
      replies.push({
        id: String(event.data?.message?.id ?? event.data?.id ?? `seq-${event.seq}`),
        seq: Number(event.seq),
        turn: hasTurn ? turn : currentTurn,
        text: summarize(text),
        at: event.time ?? null,
      })
      continue
    }
    if (!hasTurn) continue
    if (event.type === 'turn/start') {
      turnStarted.set(turn, event.time ?? null)
      currentTurn = turn
    } else if (event.type === 'turn/end') {
      turnEnded.set(turn, event.time ?? null)
      if (currentTurn === turn) currentTurn = null
    }
  }

  const groups = new Map()
  const bucket = (turn) => {
    let group = groups.get(turn)
    if (!group) {
      group = { turn, questions: [], replies: [], startedAt: null, endedAt: null }
      groups.set(turn, group)
    }
    return group
  }

  questions.forEach((question) => bucket(question.turn).questions.push(question))
  replies.forEach((reply) => bucket(reply.turn).replies.push(reply))

  // A turn without questions (system/first turn, subagent work) has nothing to
  // anchor a reply to; keep it out of the pairing view.
  const pairs = []
  for (const group of groups.values()) {
    if (group.questions.length === 0) continue
    group.questions.sort((left, right) => left.seq - right.seq)
    group.replies.sort((left, right) => left.seq - right.seq)
    const ended = turnEnded.has(group.turn)
    const anchored = group.replies.length > 0
    const state = anchored ? 'answered' : ended ? 'failed' : 'waiting'
    pairs.push({
      turn: group.turn,
      state,
      batch: group.questions.length > 1,
      questions: group.questions,
      replies: group.replies,
      startedAt: turnStarted.get(group.turn) ?? null,
      endedAt: turnEnded.get(group.turn) ?? null,
      durationMs:
        anchored && group.replies.at(-1)?.at && group.questions[0]?.at
          ? Math.max(0, new Date(group.replies.at(-1).at).getTime() - new Date(group.questions[0].at).getTime())
          : null,
    })
  }
  pairs.sort((left, right) => left.questions[0].seq - right.questions[0].seq)

  // Stable 1-based question index across the whole session, so the Workbench
  // and the composer can refer to the same "#3".
  let index = 0
  for (const pair of pairs) {
    for (const question of pair.questions) {
      index += 1
      question.index = index
    }
  }

  const pending = pairs.filter((pair) => pair.state !== 'answered')
  const answered = pairs.length - pending.length
  const failed = pairs.filter((pair) => pair.state === 'failed').length

  return {
    pairs,
    pending,
    counts: {
      total: pairs.length,
      answered,
      pending: pending.length,
      waiting: pending.length - failed,
      failed,
    },
    generatedAt: new Date().toISOString(),
  }
}

/** Answer pairs listed before the "show all" affordance. */
export const ANSWER_PAIR_PAGE_SIZE = 8

/**
 * Fold or unfold answered pairs for the Workbench list. `total` always counts
 * every answered pair, so a section badge stays truthful while the list is
 * folded to the most recent entries.
 *
 * @param {Array<object>} pairs pairs from {@link deriveAnswerPairs}
 * @param {boolean} expanded whether the reader asked for the whole list
 * @param {number} limit entries shown while folded
 * @returns {{total:number, expanded:boolean, visible:Array<object>}}
 */
export function pageAnswerPairs(pairs = [], expanded = false, limit = ANSWER_PAIR_PAGE_SIZE) {
  const answered = (Array.isArray(pairs) ? pairs : []).filter((pair) => pair?.state === 'answered')
  const size = Math.max(1, Number.isFinite(Number(limit)) ? Number(limit) : ANSWER_PAIR_PAGE_SIZE)
  return {
    total: answered.length,
    expanded: Boolean(expanded),
    visible: expanded ? answered : answered.slice(-size),
  }
}
