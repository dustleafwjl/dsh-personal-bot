/**
 * Cross-Session completion callbacks.
 *
 * The root host plugin installs one global `session/event` listener. A tool
 * that submits work into another Session registers a waiter; when that target
 * closes the turn that includes the submitted work, the waiter is settled and
 * the result is prompt-injected into the originating Session. Timeouts are
 * reported as "still running", never as success.
 */
import { randomUUID } from 'node:crypto'

const STATE_KEY = Symbol.for('dsh-personal-bot.notifications')
const INTERNAL_NOTIFICATION_KIND = 'personal-bot/notification'
const state =
  globalThis[STATE_KEY] ??
  (globalThis[STATE_KEY] = { waiters: new Map(), rootContext: undefined, installed: false })

function sessionEvents(session) {
  try {
    return typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : []
  } catch {
    return []
  }
}

function lastTurn(session) {
  let turn = 0
  for (const event of sessionEvents(session)) {
    if (event?.type !== 'turn/start' && event?.type !== 'turn/end') continue
    const value = Number(event.data?.turn)
    if (Number.isInteger(value) && value > turn) turn = value
  }
  return turn
}

function assistantText(session, turn) {
  let latest = ''
  for (const event of sessionEvents(session)) {
    if (event?.type !== 'assistant/message') continue
    if (event.data?.turn !== turn) continue
    const content = event.data?.message?.content
    const parts =
      typeof content === 'string'
        ? [{ type: 'text', text: content }]
        : Array.isArray(content)
          ? content
          : []
    const text = parts
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n')
      .trim()
    if (text) latest = text
  }
  return latest.slice(0, 6000)
}

function reasonLabel(reason) {
  if (reason?.kind === 'completed') return '已完成'
  if (reason?.kind === 'error') return `失败：${reason.error?.message ?? '未知错误'}`
  if (reason?.kind === 'aborted') return '被中断'
  if (reason?.kind === 'blocked') return '被阻塞'
  if (reason?.kind === 'max-tokens') return '达到输出上限'
  if (reason?.kind === 'interrupted') return '被中断（恢复时补记）'
  return `结束（${reason?.kind ?? 'unknown'}）`
}

function resultText(waiter, kind, conclusion, reason) {
  if (kind === 'running') {
    return [
      '【跨会话通知】目标会话仍在运行',
      `目标会话：${waiter.targetSessionId}`,
      `已等待约 ${Math.round(waiter.timeoutMs / 60000)} 分钟，尚未结束。`,
      '这不是成功回执；它完成时如果仍有等待者，会再收到一条最终通知。',
      '这是系统自动回执，不需要用户再确认。',
    ].join('\n')
  }
  const head = kind === 'completed' ? '目标会话已完成' : '目标会话结束，但未成功'
  return [
    `【跨会话通知】${head}`,
    `目标会话：${waiter.targetSessionId}`,
    `结束原因：${reasonLabel(reason)}`,
    '',
    '最终结论：',
    conclusion || '（目标会话没有返回文本结论）',
    '',
    '这是系统自动回执，不需要用户再确认；请核对后向用户汇报。',
  ].join('\n')
}

async function deliver(waiter, kind, conclusion, reason) {
  const text = resultText(waiter, kind, conclusion, reason)
  waiter.resolve?.({ kind, text, conclusion, reason })
  if (waiter.silent) return
  const agents = state.rootContext?.get?.('agents')
  const agent = agents?.get?.(waiter.originSessionId)
  if (agent && typeof agent.followup === 'function') {
    const message = Object.freeze({
      id: randomUUID(),
      role: 'user',
      content: Object.freeze([{ type: 'text', text }]),
      source: Object.freeze({
        kind: INTERNAL_NOTIFICATION_KIND,
        form: 'notice',
        summary: '跨会话回执',
      }),
    })
    agent.followup(message)
    return
  }
  // The caller Session is expected to be live while it owns a tool call. If
  // it is gone, do not fall back to a visible user bubble: the receipt is
  // internal-only and must stay out of the user transcript.
}

function settle(session, event) {
  if (event?.type !== 'turn/end') return
  const set = state.waiters.get(session?.id)
  if (!set || set.size === 0) return
  const turn = Number(event.data?.turn)
  if (!Number.isInteger(turn)) return
  for (const waiter of [...set]) {
    if (turn <= waiter.afterTurn) continue
    clearTimeout(waiter.timer)
    set.delete(waiter)
    if (set.size === 0) state.waiters.delete(session.id)
    const kind = event.data?.reason?.kind === 'completed' ? 'completed' : 'failed'
    void deliver(waiter, kind, assistantText(session, turn), event.data?.reason)
  }
}

function drop(sessionId) {
  const set = state.waiters.get(sessionId)
  if (!set) return
  for (const waiter of set) clearTimeout(waiter.timer)
  state.waiters.delete(sessionId)
}

/**
 * Install the one global listener. The root host plugin calls this once; the
 * preset tool calls waitForSessionEnd().
 * @param ctx - root Host context.
 */
export function installNotifications(ctx) {
  if (state.installed) return
  if (!ctx || typeof ctx.on !== 'function' || typeof ctx.effect !== 'function') return
  state.installed = true
  state.rootContext = ctx
  ctx.effect(
    () =>
      ctx.on('session/event', (session, event) => {
        settle(session, event)
      }),
    'personal-bot: cross-session notifications',
  )
  ctx.effect(
    () =>
      ctx.on('session/disposed', (sessionId) => {
        const id = typeof sessionId === 'string' ? sessionId : sessionId?.id
        if (id) drop(id)
      }),
    'personal-bot: cross-session cleanup',
  )
}

/**
 * Register one waiter for the next turn of a target Session.
 * @param ctx - Host context used to look up the target Session.
 * @param options - target/origin ids and timeout.
 * @returns {{ installed: boolean, cancel: () => void }}
 */
export function waitForSessionEnd(ctx, { targetSessionId, originSessionId, timeoutMs = 15 * 60_000, silent = false }) {
  if (!state.installed) return { installed: false, cancel() {}, result: Promise.resolve(null) }
  const target = ctx.get?.('sessions')?.get?.(targetSessionId)
  const entry = {
    targetSessionId,
    originSessionId,
    timeoutMs,
    silent,
    afterTurn: target ? lastTurn(target) : 0,
    timer: null,
  }
  entry.result = new Promise((resolve) => {
    entry.resolve = resolve
  })
  let set = state.waiters.get(targetSessionId)
  if (!set) {
    set = new Set()
    state.waiters.set(targetSessionId, set)
  }
  set.add(entry)
  entry.timer = setTimeout(() => {
    entry.timer = null
    void deliver(entry, 'running', '', { kind: 'timeout' })
  }, timeoutMs)
  if (typeof entry.timer.unref === 'function') entry.timer.unref()
  return {
    installed: true,
    result: entry.result,
    cancel() {
      if (entry.timer) clearTimeout(entry.timer)
      entry.timer = null
      set.delete(entry)
      if (set.size === 0) state.waiters.delete(targetSessionId)
    },
  }
}
