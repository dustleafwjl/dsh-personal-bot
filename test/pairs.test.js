import assert from 'node:assert/strict'
import test from 'node:test'
import { ANSWER_PAIR_PAGE_SIZE, deriveAnswerPairs, pageAnswerPairs } from '../lib/pairs.js'

const text = (value) => ({ type: 'text', text: value })
const ask = (id, turn, value) => ({ id, source: { kind: 'user' }, content: [text(value)], turn })
const say = (id, turn, value) => ({ turn, message: { id, content: [text(value)] } })

test('pairs each turn question with its reply and keeps batches together', () => {
  const events = [
    { seq: 1, type: 'turn/start', time: '2026-12-10T01:00:00.000Z', data: { turn: 1 } },
    {
      seq: 2,
      type: 'user/message',
      time: '2026-12-10T01:00:01.000Z',
      data: ask('u1', undefined, '看看 dsh-projdict 现在做到哪了'),
    },
    {
      seq: 3,
      type: 'assistant/message',
      time: '2026-12-10T01:00:09.000Z',
      data: say('a1', 1, 'dsh-projdict 已经做到接口联调。'),
    },
    { seq: 4, type: 'turn/end', time: '2026-12-10T01:00:10.000Z', data: { turn: 1 } },
    { seq: 10, type: 'turn/start', time: '2026-12-10T01:01:00.000Z', data: { turn: 2 } },
    {
      seq: 11,
      type: 'user/message',
      time: '2026-12-10T01:01:01.000Z',
      data: ask('u2', undefined, '把这个项目发布到 npm'),
    },
    {
      seq: 12,
      type: 'user/message',
      time: '2026-12-10T01:01:02.000Z',
      data: { id: 'u3', source: { kind: 'personal-bot/notification' }, content: [text('内部回执，不算问题')] },
    },
    {
      seq: 13,
      type: 'user/message',
      time: '2026-12-10T01:01:03.000Z',
      data: { id: 'u-system', source: { kind: 'runtime-context' }, content: [text('<system-reminder> 运行时快照')] },
    },
    {
      seq: 14,
      type: 'user/message',
      time: '2026-12-10T01:01:04.000Z',
      data: ask('u4', undefined, '总结今天的进展'),
    },
    {
      seq: 15,
      type: 'assistant/message',
      time: '2026-12-10T01:03:00.000Z',
      data: say('a2', 2, '发布完成；今天的进展如下。'),
    },
    { seq: 16, type: 'turn/end', time: '2026-12-10T01:03:01.000Z', data: { turn: 2 } },
    { seq: 20, type: 'turn/start', time: '2026-12-10T01:04:00.000Z', data: { turn: 3 } },
    {
      seq: 21,
      type: 'user/message',
      time: '2026-12-10T01:04:01.000Z',
      data: ask('u5', undefined, '那明天先做什么？'),
    },
  ]
  const result = deriveAnswerPairs(events)

  assert.equal(result.pairs.length, 3)
  assert.deepEqual(
    result.pairs.map((pair) => [pair.turn, pair.state, pair.questions.length]),
    [
      [1, 'answered', 1],
      [2, 'answered', 2],
      [3, 'waiting', 1],
    ],
  )
  assert.equal(result.pairs[1].batch, true, 'two questions in one turn are a batch')
  assert.equal(result.counts.pending, 1)
  assert.equal(result.pending[0].questions[0].text, '那明天先做什么？')
  assert.deepEqual(
    result.pairs.flatMap((pair) => pair.questions.map((question) => question.index)),
    [1, 2, 3, 4],
    'question indexes are stable across the session',
  )
  assert.equal(
    result.pairs[1].questions.some((question) => /内部回执|system-reminder/.test(question.text)),
    false,
    'internal receipts and runtime context never become questions',
  )
  assert.match(result.pairs[1].replies[0].text, /发布完成/)
})

test('a closed turn without assistant text is reported as failed', () => {
  const events = [
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', data: ask('u1', undefined, '在吗') },
    { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'error' } } },
  ]
  const result = deriveAnswerPairs(events)
  assert.equal(result.pairs[0].state, 'failed')
  assert.equal(result.counts.failed, 1)
  assert.equal(result.counts.answered, 0)
  assert.equal(result.pending.length, 1)
})

test('empty and unrelated turns are ignored', () => {
  const empty = deriveAnswerPairs([])
  assert.deepEqual(empty.pairs, [])
  assert.deepEqual(empty.pending, [])
  assert.deepEqual(empty.counts, { total: 0, answered: 0, pending: 0, waiting: 0, failed: 0 })

  const onlyReply = deriveAnswerPairs([
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'assistant/message', data: say('a1', 1, '先说一句') },
  ])
  assert.equal(onlyReply.pairs.length, 0, 'turns without questions have nothing to anchor')
})

test('the answered list folds to eight entries while its total stays truthful', () => {
  const pairs = Array.from({ length: 73 }, (_, index) => ({
    turn: index + 1,
    state: 'answered',
    questions: [{ index: index + 1, text: `q${index + 1}` }],
    replies: [{ text: `a${index + 1}` }],
  }))
  pairs.push({ turn: 99, state: 'pending', questions: [{ index: 74, text: 'later' }], replies: [] })

  const folded = pageAnswerPairs(pairs)
  assert.equal(folded.total, 73, 'the badge total counts every answered pair')
  assert.equal(folded.visible.length, ANSWER_PAIR_PAGE_SIZE, 'folded renders the page size')
  assert.deepEqual(
    folded.visible.map((pair) => pair.turn),
    [66, 67, 68, 69, 70, 71, 72, 73],
    'folded keeps the newest entries in reading order',
  )
  assert.equal(folded.expanded, false)

  const unfolded = pageAnswerPairs(pairs, true)
  assert.equal(unfolded.total, 73, 'the total does not change when expanded')
  assert.equal(unfolded.visible.length, 73, 'expanded renders every answered pair')
  assert.equal(unfolded.expanded, true)

  assert.deepEqual(pageAnswerPairs([], true), { total: 0, expanded: true, visible: [] })
})
