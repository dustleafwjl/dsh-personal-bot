import assert from 'node:assert/strict'
import test from 'node:test'
import { auditQuestionCoverage, findQuestionLikeSentences } from '../lib/hitl.js'

test('HITL self-check catches a question that is not in the brief', () => {
  const text = '发布前还差一步。要不要现在发布？另外我会继续跑测试。'
  const candidates = findQuestionLikeSentences(text)
  assert.equal(candidates.length, 1)
  assert.match(candidates[0], /要不要现在发布/)
  const warnings = auditQuestionCoverage(text, [])
  assert.equal(warnings.length, 1)
})

test('HITL self-check accepts a covered question and ignores normal statements', () => {
  const text = '是否现在发布？我会先跑测试。'
  const warnings = auditQuestionCoverage(text, [
    { question: '是否现在发布？', status: 'open' },
  ])
  assert.deepEqual(warnings, [])
  assert.deepEqual(auditQuestionCoverage('已完成构建，测试通过。', []), [])
})
