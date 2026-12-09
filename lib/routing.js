/**
 * Explainable routing for personal_bot_ask_project.
 *
 * Relevance is deliberately lexical rather than model-based: the Host tool
 * must be deterministic and auditable. It combines the session title, recent
 * message text and workspace path, ranks relevance before activity, and keeps
 * the matched keywords as the reason shown to the coordinator.
 */

const STOP_WORDS = new Set([
  '当前',
  '现在',
  '是否',
  '还有',
  '有没有',
  '怎么',
  '怎么样',
  '如何',
  '这个',
  '那个',
  '项目',
  '一下',
  '可以',
  '需要',
  '完成',
  '什么样',
])

function addKeyword(set, value) {
  const word = value.trim().toLowerCase()
  if (word.length < 2 || STOP_WORDS.has(word)) return
  set.add(word)
}

/** Extract Latin words and CJK bigrams/trigrams; deterministic and cheap. */
export function extractKeywords(text) {
  const source = String(text ?? '').toLowerCase()
  const keywords = new Set()
  for (const word of source.match(/[a-z0-9][a-z0-9_-]{1,}/g) ?? []) addKeyword(keywords, word)
  for (const run of source.match(/[\u4e00-\u9fff]{2,}/g) ?? []) {
    for (let i = 0; i < run.length - 1; i += 1) addKeyword(keywords, run.slice(i, i + 2))
    for (let i = 0; i < run.length - 2; i += 1) addKeyword(keywords, run.slice(i, i + 3))
  }
  return [...keywords]
}

function countOccurrences(haystack, needle) {
  if (!haystack || !needle) return 0
  let count = 0
  let index = haystack.indexOf(needle)
  while (index >= 0) {
    count += 1
    index = haystack.indexOf(needle, index + needle.length)
  }
  return count
}

/**
 * Rank candidates by relevance, then activity.
 * @param candidates - `{id,title,recentText,path,running,updatedAt}` rows.
 * @param question - user's question.
 * @returns a new ranked array with `score`, `matchedKeywords`, `reasons`.
 */
export function rankCandidates(candidates, question) {
  const keywords = extractKeywords(question)
  return candidates
    .map((candidate) => {
      const title = String(candidate.title ?? '').toLowerCase()
      const recent = String(candidate.recentText ?? '').toLowerCase()
      const path = String(candidate.path ?? '').toLowerCase()
      const matched = []
      let score = 0
      for (const keyword of keywords) {
        const titleHits = countOccurrences(title, keyword)
        const recentHits = countOccurrences(recent, keyword)
        const pathHits = countOccurrences(path, keyword)
        if (titleHits === 0 && recentHits === 0 && pathHits === 0) continue
        matched.push(keyword)
        score += Math.min(titleHits, 2) * 3 + Math.min(recentHits, 3) + Math.min(pathHits, 1)
      }
      const reasons = []
      if (matched.length > 0) reasons.push(`命中：${matched.slice(0, 8).join('、')}`)
      if (candidate.running) reasons.push('运行中')
      if (candidate.updatedAt) reasons.push(`最近活跃 ${new Date(candidate.updatedAt).toISOString()}`)
      return {
        ...candidate,
        score,
        matchedKeywords: matched,
        reasons,
      }
    })
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score
      if (left.running !== right.running) return left.running ? -1 : 1
      return (right.updatedAt ?? 0) - (left.updatedAt ?? 0)
    })
}

/** Whether an answer is an obvious refusal/empty response rather than progress. */
export function isRefusalAnswer(answer) {
  const text = String(answer ?? '').trim()
  if (!text) return true
  return /(不知道|不清楚|无法回答|答不上来|无法确定|没有掌握|没有相关(信息|上下文)?|抱歉[，,]?\s*我)/.test(text)
}

/**
 * Decide whether an answer addresses the question's distinctive terms.
 * Broad status questions accept any substantive answer; specific questions
 * require at least two content keywords (or one when only one exists).
 */
export function isUnhelpfulAnswer(answer, question) {
  const text = String(answer ?? '').trim()
  if (isRefusalAnswer(text)) return true
  if (text.length < 8) return true
  const keywords = extractKeywords(question).filter((word) => !STOP_WORDS.has(word))
  const broad = /(怎么样|进展|状态|如何|情况)/.test(question)
  if (broad) return false
  if (keywords.length === 0) return false
  const generic = new Set(['未完成', '完成', '当前', '现在', '是否', '还有', '有未', '未完', '成的', '的功'])
  const focus = keywords.filter((word) => !generic.has(word))
  if (focus.length > 0 && !focus.some((word) => text.toLowerCase().includes(word))) return true
  const hits = keywords.filter((word) => text.toLowerCase().includes(word))
  const needed = Math.min(2, keywords.length)
  return hits.length < needed
}

/** Explain a final failure list. */
export function formatAttempts(attempts) {
  if (!attempts?.length) return '没有可提问的会话。'
  return attempts
    .map(
      (attempt, index) =>
        `${index + 1}. ${attempt.title}（${attempt.sessionId}）：${attempt.unhelpful ? '答非所问/拒绝' : '无结论'}\n   回答：${String(attempt.answer ?? '').trim().slice(0, 300) || '（空）'}`,
    )
    .join('\n')
}
