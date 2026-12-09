/**
 * Soft HITL self-check: find user-directed question-shaped sentences in a
 * draft/report and compare them with the space brief's open questions.
 * This is intentionally heuristic; it warns, it never blocks a normal
 * statement.
 */

const QUESTION_PATTERN = /(要不要|是否|需不需要|建议你|需要你|可以吗|要不要我|你希望|你决定|你选)/

/** Split a text into sentence-like fragments and return question-shaped ones. */
export function findQuestionLikeSentences(text) {
  const source = String(text ?? '')
  const fragments = source
    .split(/(?<=[。！？!?；;\\n])/)
    .map((part) => part.trim())
    .filter(Boolean)
  const found = []
  for (const fragment of fragments) {
    if (!/[？?]/.test(fragment) && !QUESTION_PATTERN.test(fragment)) continue
    if (!QUESTION_PATTERN.test(fragment)) continue
    if (!found.includes(fragment)) found.push(fragment)
  }
  return found
}

/**
 * @param text - assistant draft/report text.
 * @param questions - the space's openQuestions entries.
 * @returns warnings for question-shaped sentences with no matching open item.
 */
export function auditQuestionCoverage(text, questions) {
  const open = (questions ?? []).filter((item) => item.status === 'open')
  const warnings = []
  for (const sentence of findQuestionLikeSentences(text)) {
    const covered = open.some(
      (item) => typeof item.question === 'string' && (item.question.includes(sentence) || sentence.includes(item.question)),
    )
    if (!covered) warnings.push(sentence)
  }
  return warnings
}
