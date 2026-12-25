/**
 * Model-facing context-management tools: decisions, recall, meter and
 * reconcile. The existing `tools.js` registers these next to the space/task
 * tools so the coordinator sees one tool surface.
 */
import {
  DECISION_TEXT_MAX,
  addDecision,
  confirmDecision,
  listDecisions,
  resolveDecisionScope,
  retireDecision,
  scoreStateRecall,
  supersedeDecision,
} from './decisions.js'
import { buildStatePack } from './context-pack.js'
import { runReconcile, formatReconcileReport } from './reconcile.js'
import { scopeKeyOf } from './store.js'
import { estimateEventsTokens } from './context-service.js'

function currentUserMessage(exec, ctx) {
  const session = exec?.agent?.session
  if (!session) return null
  let events = []
  try {
    events = typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : []
  } catch {
    events = []
  }
  let turn = null
  try {
    turn = ctx?.get?.('agents')?.turnBoundaryOf?.(session)?.lastTurn ?? null
  } catch {
    turn = null
  }
  let startSeq = -1
  if (Number.isInteger(turn)) {
    for (const event of events) {
      if (event?.type === 'turn/start' && event.data?.turn === turn) startSeq = Number(event.seq)
    }
  }
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type !== 'user/message') continue
    if (Number(event.seq) < startSeq) continue
    const kind = event.data?.source?.kind
    if (kind !== 'user' && kind !== undefined) continue
    const content = event.data?.message?.content ?? event.data?.content
    const text =
      typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content
              .filter((part) => part?.type === 'text')
              .map((part) => part.text)
              .join('\n')
          : ''
    return { id: String(event.data?.id ?? event.seq), text, seq: Number(event.seq) }
  }
  return null
}

function historySearch(exec, query, limit) {
  const session = exec?.agent?.session
  let events = []
  try {
    events = typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : []
  } catch {
    events = []
  }
  if (!Array.isArray(events) || events.length === 0) {
    throw new Error('RECALL_HISTORY_UNAVAILABLE: 当前会话没有可检索的事件历史；不要假装找到。')
  }
  const needle = query.toLowerCase()
  const rows = []
  for (const event of events) {
    if (event?.type !== 'user/message' && event?.type !== 'assistant/message') continue
    const sourceKind = event.data?.source?.kind
    if (event.type === 'user/message' && sourceKind !== 'user' && sourceKind !== undefined) continue
    if (event.type === 'assistant/message' && sourceKind !== undefined && sourceKind !== 'model') continue
    const content = event.data?.message?.content ?? event.data?.content
    const text =
      typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content
              .filter((part) => part?.type === 'text')
              .map((part) => part.text)
              .join('\n')
          : ''
    if (!text || !text.toLowerCase().includes(needle)) continue
    const id = String(event.data?.id ?? event.data?.message?.id ?? `msg:${event.seq}`)
    rows.push({
      id: `msg:${event.seq}`,
      kind: 'message',
      text: text.slice(0, 1200),
      sourceMessageId: id,
      score: (text.toLowerCase().split(needle).length - 1) * 3,
    })
  }
  rows.sort((a, b) => b.score - a.score)
  const total = rows.length
  return { items: rows.slice(0, limit), total, hasMore: total > limit }
}

function textOfRecallMode(mode, result, query) {
  if (!result.items.length) {
    return `没有找到${query ? `与「${query}」相关的` : ''}${mode === 'history' ? '会话历史' : '账本事实'}。`
  }
  const lines = result.items.map((item) => {
    if (mode === 'history') return `- [${item.id}] ${item.text}`
    const meta = [item.kind, item.status, item.sourceMessageId ?? item.evidenceRef ?? null]
      .filter(Boolean)
      .join(' · ')
    return `- [${item.id}] ${item.text}（${meta}）`
  })
  return lines.join('\n')
}

/**
 * @param {object} options
 * @param {import('./store.js').MemoryStore} options.store
 * @param {object} options.ctx
 * @param {object} options.budget resolved ContextBudgetService
 * @param {Function} options.userMessagesOf
 * @param {object} options.helpers schema/argument helpers from tools.js
 */
export function buildContextTools({ store, ctx, budget, userMessagesOf, helpers }) {
  const { readText, readInteger, readTextList, json, string, integer, boolean, arrayOf } = helpers
  const tools = []

  const sourceMessages = async (sessionId) => {
    if (!sessionId) return null
    try {
      return await userMessagesOf(sessionId)
    } catch {
      return null
    }
  }

  tools.push({
    name: 'personal_bot_decision_add',
    description:
      '把用户拍板/否决/长期边界写成一条权威决定（ledger decision）。必须给出 scope（all / space:<事项 ID> / project:<绝对路径>）；助手自动写入必须带来源（当前用户消息或 evidenceRef），sourceQuote 要逐字引用用户原话。重复决定会返回已有条目，不新增。',
    parameters: json(
      {
        text: string('现行决定/规则，1–200 字'),
        scope: {
          description: '适用范围：all、space:<事项 ID>、project:<绝对路径>，或 {type,id} 对象',
          oneOf: [
            { type: 'string' },
            {
              type: 'object',
              properties: { type: { type: 'string' }, id: { type: 'string' } },
              required: ['type'],
              additionalProperties: false,
            },
          ],
        },
        rationale: string('理由（可选，≤500 字）'),
        alternatives: arrayOf(string('被否决的选项'), '被否决的选项（最多 5 条，每条 ≤200 字）'),
        sourceConversation: string('原话所在会话 ID'),
        sourceQuote: string('用户原话逐字片段（≤200 字）'),
        sourceMessageId: string('原话消息 ID（可得时填）'),
        evidenceRef: string('证据：消息 ID、vr_ 记录、文件或 URL'),
        supersedes: arrayOf(string('被取代的条目 ID'), '被本条取代的决定 ID'),
        origin: string('来源：user / assistant / auto / migration / user-edit', {
          enum: ['user', 'assistant', 'auto', 'migration', 'user-edit'],
        }),
      },
      ['text', 'scope'],
    ),
    run: async (args, exec) => {
      const text = readText(args.text, 'text', { required: true, max: 4000 })
      const origin = args.origin ?? 'assistant'
      let sourceMessageId = readText(args.sourceMessageId, 'sourceMessageId', { max: 200 })
      let sourceConversation = readText(args.sourceConversation, 'sourceConversation', { max: 200 })
      const sourceQuote = readText(args.sourceQuote, 'sourceQuote', { max: 200 })
      const evidenceRef = readText(args.evidenceRef, 'evidenceRef', { max: 200 })
      const current = currentUserMessage(exec, ctx)
      if (!sourceMessageId && current && ['assistant', 'auto'].includes(origin)) {
        sourceMessageId = current.id
        sourceConversation ??= exec?.agent?.session?.id ?? null
      }
      if (!sourceConversation && current) sourceConversation = exec?.agent?.session?.id ?? null
      if (sourceQuote && !sourceMessageId && current) sourceMessageId = current.id
      const messages = sourceConversation ? await sourceMessages(sourceConversation) : null
      const outcome = await store.mutate(async (state) => {
        if (state.version < 2) throw new Error('MIGRATION_REQUIRED: 先运行 scripts/migrate-context.mjs 迁移到 v2。')
        const result = await addDecision(
          state,
          {
            text,
            scope: args.scope,
            rationale: readText(args.rationale, 'rationale', { max: 500 }),
            alternatives: readTextList(args.alternatives, 'alternatives', { maxItems: 5, itemMax: 200 }),
            sourceConversation,
            sourceMessageId,
            sourceQuote,
            evidenceRef,
            supersedes: Array.isArray(args.supersedes) ? args.supersedes : [],
            origin,
          },
          { messages, defaultOrigin: 'assistant' },
        )
        return { ...result, ledgerRevision: state.ledgerRevision }
      })
      const entry = outcome.entry
      return {
        text: outcome.duplicate
          ? `已存在相同决定（${entry.id}），没有重复新增。`
          : `已记录决定 ${entry.id}：${entry.text}`,
        entryId: entry.id,
        decisionText: entry.text,
        status: entry.status,
        superseded: outcome.superseded ?? [],
        duplicate: Boolean(outcome.duplicate),
        ledgerRevision: outcome.ledgerRevision,
      }
    },
  })

  tools.push({
    name: 'personal_bot_decision_supersede',
    description:
      '用一条新决定取代旧决定：旧条目保留原文并标记 supersededBy，不原地改写。必须写 reason。',
    parameters: json(
      {
        entryId: string('被取代的决定 ID'),
        text: string('新的完整决定，1–200 字'),
        reason: string('取代原因（≤300 字）'),
        sourceConversation: string('原话所在会话 ID'),
        sourceQuote: string('用户原话逐字片段'),
        sourceMessageId: string('原话消息 ID'),
        evidenceRef: string('证据'),
      },
      ['entryId', 'text', 'reason'],
    ),
    run: async (args, exec) => {
      const entryId = readText(args.entryId, 'entryId', { required: true, max: 100 })
      const text = readText(args.text, 'text', { required: true, max: 4000 })
      const reason = readText(args.reason, 'reason', { required: true, max: 300 })
      const origin = 'assistant'
      const current = currentUserMessage(exec, ctx)
      const sourceConversation = readText(args.sourceConversation, 'sourceConversation', { max: 200 }) ??
        (current ? exec?.agent?.session?.id : undefined)
      const sourceMessageId = readText(args.sourceMessageId, 'sourceMessageId', { max: 200 }) ?? current?.id
      const messages = sourceConversation ? await sourceMessages(sourceConversation) : null
      const result = await store.mutate(async (state) => {
        if (state.version < 2) throw new Error('MIGRATION_REQUIRED: 先运行 scripts/migrate-context.mjs 迁移到 v2。')
        const outcome = await supersedeDecision(
          state,
          {
            entryId,
            text,
            reason,
            sourceConversation,
            sourceMessageId,
            sourceQuote: readText(args.sourceQuote, 'sourceQuote', { max: 200 }),
            evidenceRef: readText(args.evidenceRef, 'evidenceRef', { max: 200 }),
            origin,
          },
          { messages },
        )
        return { ...outcome, ledgerRevision: state.ledgerRevision }
      })
      return {
        text: `已用新决定 ${result.entry.id} 取代 ${result.superseded}。`,
        entryId: result.entry.id,
        superseded: result.superseded,
        ledgerRevision: result.ledgerRevision,
      }
    },
  })

  tools.push({
    name: 'personal_bot_decision_confirm',
    description:
      '把后台抽取的待确认候选（candidate）升级为 active 决定。只能确认 candidate；候选在确认前不得执行。',
    parameters: json(
      {
        entryId: string('候选 ID'),
        text: string('确认时改写候选正文（可选，≤200 字）'),
        sourceQuote: string('用户原话（可选）'),
        sourceMessageId: string('原话消息 ID（可选）'),
      },
      ['entryId'],
    ),
    run: async (args) => {
      const entryId = readText(args.entryId, 'entryId', { required: true, max: 100 })
      const result = await store.mutate((state) => {
        if (state.version < 2) throw new Error('MIGRATION_REQUIRED: 先运行 scripts/migrate-context.mjs 迁移到 v2。')
        return confirmDecision(state, {
          entryId,
          text: args.text === undefined ? undefined : readText(args.text, 'text', { max: DECISION_TEXT_MAX }),
          sourceQuote: readText(args.sourceQuote, 'sourceQuote', { max: 200 }),
          sourceMessageId: readText(args.sourceMessageId, 'sourceMessageId', { max: 200 }),
        })
      })
      return {
        text: `已确认候选 ${entryId}，现在是 active 决定。`,
        entryId,
        status: 'active',
        entryText: result.entry.text,
      }
    },
  })

  tools.push({
    name: 'personal_bot_recall',
    description:
      '检索冷事实：state 模式查账本/决定（带来源），history 模式查当前会话历史消息。返回的是证据，不是新事实；写回账本要另用 decision_add。history 不可用时明确报 HISTORY_UNAVAILABLE。',
    parameters: json({
      query: string('检索词（≤200 字；留空按更新时间倒序）'),
      mode: string('state 或 history', { enum: ['state', 'history'] }),
      scope: string('只看某个范围：all / space:<id> / project:<path>'),
      kind: string('只看某一类', {
        enum: ['decision', 'correction', 'constraint', 'open_question', 'context_gap'],
      }),
      status: string('只看某一状态', { enum: ['active', 'candidate', 'superseded', 'shelved', 'done'] }),
      since: string('只看该 ISO 时间之后更新的条目'),
      limit: integer('最多返回几条，1–10，默认 5'),
    }),
    run: async (args, exec) => {
      const query = readText(args.query, 'query', { max: 4000 }) ?? ''
      if (query.length > 200) throw new Error('RECALL_QUERY_TOO_LONG: query 不能超过 200 字')
      const mode = args.mode === 'history' ? 'history' : 'state'
      const limit = readInteger(args.limit, 'limit', { min: 1, max: 10 }) ?? 5
      if (mode === 'history') {
        const result = historySearch(exec, query, limit)
        return { text: textOfRecallMode('history', result, query), mode, ...result }
      }
      const state = await store.read()
      if (state.version < 2) throw new Error('MIGRATION_REQUIRED: 先运行 scripts/migrate-context.mjs 迁移到 v2。')
      if (args.scope !== undefined && args.scope !== null && args.scope !== '') {
        const normalized = (() => {
          try {
            return requireScope(args.scope)
          } catch {
            return null
          }
        })()
        if (!normalized) throw new Error('RECALL_INVALID_SCOPE: scope 只接受 all / space:<id> / project:<path>')
      }
      const result = scoreStateRecall(state, {
        query,
        scope: args.scope,
        kind: args.kind,
        status: args.status,
        since: args.since,
        limit,
      })
      return { text: textOfRecallMode('state', result, query), mode, ...result }
    },
  })

  tools.push({
    name: 'personal_bot_context_status',
    description:
      '读取当前上下文压力、状态包大小/哈希、注入次数与压缩次数。压力顺序：tokenMeter → 最后 assistant usage → 字符估算；都不可用则报错。',
    parameters: json({}),
    run: async (_args, exec) => {
      const session = exec?.agent?.session ?? null
      let events = []
      try {
        events = typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : []
      } catch {
        events = []
      }
      const state = await store.read()
      const status = await budget.status({ session, events, ctx, state })
      if (!status.available) {
        throw new Error('CONTEXT_METER_UNAVAILABLE: 当前既没有 token meter，也没有可用的 usage 或字符估算。')
      }
      const lines = [
        `上下文 ${status.percent.toFixed(1)}%（${status.pressureTokens.toLocaleString('en-US')} / ${status.contextWindow.toLocaleString('en-US')} tokens）`,
        `状态包 ${status.packChars ?? '—'} 字 / ${status.packTokens ?? '—'} tokens${status.packHash ? ` · ${String(status.packHash).slice(0, 12)}` : ''}`,
        `注入 ${status.injectionCount ?? 0} 次${status.lastInjectionTurn != null ? `（最近 turn ${status.lastInjectionTurn}）` : ''} · 压缩 ${status.compactionCount} 次`,
        `压缩门限 ${status.thresholdTokens.toLocaleString('en-US')} tokens · ${status.warn ? '警告' : status.critical ? '临界' : '正常'}${status.degraded ? ' · 注入降级' : ''}`,
      ]
      return { text: lines.join('\n'), ...status }
    },
  })

  tools.push({
    name: 'personal_bot_state_check',
    description: '对账：检查重复决定、孤儿取代链、视图与账本不一致、缺失证据和候选数量。只报告，不自动删除用户文字。',
    parameters: json({}),
    run: async () => {
      const report = await runReconcile(store)
      await budget.logEvent({
        event: 'status',
        action: 'reconcile',
        packChars: null,
        packTokens: null,
        packHash: null,
        percent: null,
        pressureTokens: null,
        compactionCount: budget.compactionCount,
        ok: report.ok,
        duplicates: report.duplicates.length,
        orphans: report.orphans.length,
      })
      return { text: formatReconcileReport(report), ...report }
    },
  })

  return tools
}

function requireScope(scope) {
  if (typeof scope !== 'string') throw new Error('scope')
  const text = scope.trim()
  if (!text) throw new Error('scope')
  if (text === 'all' || text === 'global') return { type: 'global', id: null }
  if (text.startsWith('space:') && text.slice(6)) return { type: 'space', id: text.slice(6) }
  if (text.startsWith('project:') && text.slice(8)) return { type: 'project', id: text.slice(8) }
  throw new Error('scope')
}

export { buildStatePack, estimateEventsTokens, scopeKeyOf, listDecisions, resolveDecisionScope, retireDecision }
