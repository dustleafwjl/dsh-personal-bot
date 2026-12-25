import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../tools.js'
import { formatBriefMarkdown, parseBriefMarkdown } from '../lib/store.js'

async function harness(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const tools = new Map()
  const commands = new Map()
  const ctx = {
    tools: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
    },
    effect(callback) {
      return callback()
    },
    get(name) {
      if (name === 'sessions') {
        return {
          get(sessionId) {
            if (sessionId !== 'session-1') return undefined
            return {
              snapshotEvents: () => [
                {
                  type: 'user/message',
                  data: {
                    id: 'msg-1',
                    source: { kind: 'user' },
                    content: [
                      {
                        type: 'text',
                        text: '以后先跑测试再交付\n美术只用项目现有素材\n要不要支持微信登录？',
                      },
                    ],
                  },
                },
              ],
            }
          },
        }
      }
      if (name !== 'commands') return undefined
      return {
        register(definition) {
          commands.set(definition.name, definition)
          return () => commands.delete(definition.name)
        },
      }
    },
  }
  const applied = apply(ctx, {})
  assert.equal(applied, undefined, 'Cordis rejects a non-void plugin apply result as an invalid effect')
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await fs.rm(dir, { recursive: true, force: true })
  })
  return { dir, tools, commands }
}

async function call(tools, name, args = {}, exec = {}) {
  const definition = tools.get(name)
  assert.ok(definition, `tool ${name} is registered`)
  return definition.execute(args, exec)
}

async function createSpace(tools) {
  const created = await call(tools, 'personal_bot_space_create', {
    name: '登录体验',
    goal: '让用户能顺利登录并看到可用首页',
    projects: ['D:\\work\\app'],
    conventions: ['技术栈固定为 Electron + React'],
  })
  return created.spaceId
}

test('creates, lists and reads a space with the seven-section brief', async (t) => {
  const { tools, dir } = await harness(t)
  const spaceId = await createSpace(tools)

  const list = await call(tools, 'personal_bot_space_list')
  assert.match(list.text, /登录体验/)
  assert.match(list.text, /sp_/)
  assert.equal(list.count, 1)

  const detail = await call(tools, 'personal_bot_space_get', { spaceId })
  assert.match(detail.text, /## 最新进展/)
  assert.match(detail.text, /## 推进建议/)
  assert.match(detail.text, /## 下一步/)
  assert.match(detail.text, /技术栈固定为 Electron \+ React/)

  const mirror = await fs.readFile(path.join(dir, 'personal-bot', 'spaces', `${spaceId}.md`), 'utf8')
  assert.match(mirror, /^# 登录体验/m)
  assert.match(mirror, /## 待定问题/)
})

test('updates a brief only with the current revision and reports conflicts', async (t) => {
  const { tools } = await harness(t)
  const spaceId = await createSpace(tools)

  const first = await call(tools, 'personal_bot_space_update', {
    spaceId,
    revision: 1,
    progress: '正在核对登录页，预计今天有结果',
    suggestions: ['看一版修复后的登录页'],
    appendLog: { summary: '修完登录跳转', reportPath: 'reports/login.md' },
    openQuestions: [{ question: '登录失败要不要自动重试？', askedCount: 1 }],
    nextSteps: ['修完首页白屏'],
  })
  assert.equal(first.conflict, false)
  assert.equal(first.revision, 2)

  const stale = await call(tools, 'personal_bot_space_update', {
    spaceId,
    revision: 1,
    progress: '旧版本写入',
  })
  assert.equal(stale.conflict, true)
  assert.match(stale.text, /版本冲突/)
  assert.match(stale.text, /正在核对登录页/)

  const detail = await call(tools, 'personal_bot_space_get', { spaceId })
  assert.match(detail.text, /正在核对登录页/)
  assert.match(detail.text, /reports\/login\.md/)
  assert.match(detail.text, /登录失败要不要自动重试？/)
})

test('imports hand-edited brief Markdown and makes the next agent write conflict', async (t) => {
  const { tools, dir } = await harness(t)
  const spaceId = await createSpace(tools)
  const file = path.join(dir, 'personal-bot', 'spaces', `${spaceId}.md`)

  const mine = formatBriefMarkdown({
    name: '登录体验',
    goal: '让用户能顺利登录并看到可用首页',
    brief: {
      progress: '我改过了：今天先看登录',
      suggestions: ['先看登录'],
      conventions: ['技术栈固定为 Electron + React', '我的新约定'],
      decisions: ['不自动重试'],
      log: [{ date: '2026-12-09', summary: '用户手工记一条' }],
      openQuestions: [{ question: '白屏算不算登录问题？', status: 'open', askedCount: 2 }],
      nextSteps: ['看首页白屏'],
    },
  })
  await fs.writeFile(file, mine, 'utf8')

  const detail = await call(tools, 'personal_bot_space_get', { spaceId })
  assert.match(detail.text, /我改过了：今天先看登录/)
  assert.match(detail.text, /我的新约定/)
  assert.match(detail.text, /白屏算不算登录问题？/)
  assert.match(detail.text, /修订：2/)

  const stale = await call(tools, 'personal_bot_space_update', {
    spaceId,
    revision: 1,
    progress: 'agent 的旧写入',
  })
  assert.equal(stale.conflict, true)

  const accepted = await call(tools, 'personal_bot_space_update', {
    spaceId,
    revision: 2,
    progress: '合并后继续看登录',
  })
  assert.equal(accepted.conflict, false)
  assert.equal(accepted.revision, 3)
})

test('ledger enforces correction replaces and supports list, update and close', async (t) => {
  const { tools } = await harness(t)

  await assert.rejects(
    () =>
      call(tools, 'personal_bot_ledger_add', {
        kind: 'correction',
        text: '以后先跑测试',
        sourceQuote: '以后先跑测试再交付',
        sourceConversation: 'session-1',
        sourceMessageId: 'msg-1',
        evidenceRef: 'msg-1',
      }),
    /replaces/,
  )

  const correction = await call(tools, 'personal_bot_ledger_add', {
    kind: 'correction',
    text: '以后先跑测试再交付',
    sourceQuote: '以后先跑测试再交付',
    sourceConversation: 'session-1',
    sourceMessageId: 'msg-1',
    evidenceRef: 'msg-1',
    replaces: '以前只看代码不跑',
  })
  const constraint = await call(tools, 'personal_bot_ledger_add', {
    kind: 'constraint',
    text: '美术只用项目现有素材',
    sourceQuote: '美术只用项目现有素材',
    sourceConversation: 'session-1',
    sourceMessageId: 'msg-1',
    evidenceRef: 'msg-1',
    scope: 'all',
  })
  const question = await call(tools, 'personal_bot_ledger_add', {
    kind: 'open_question',
    text: '要不要支持微信登录？',
    sourceQuote: '要不要支持微信登录？',
    sourceConversation: 'session-1',
    sourceMessageId: 'msg-1',
    askedCount: 2,
  })
  assert.ok(correction.entryId)
  assert.ok(constraint.entryId)
  assert.ok(question.entryId)

  const listed = await call(tools, 'personal_bot_ledger_list')
  assert.match(listed.text, /以后先跑测试再交付/)
  assert.match(listed.text, /出处：用户原话「以后先跑测试再交付」/)
  assert.match(listed.text, /问过 2 次/)

  const updated = await call(tools, 'personal_bot_ledger_update', {
    entryId: constraint.entryId,
    text: '美术只用项目现有素材，禁止外部下载',
  })
  assert.match(updated.text, /禁止外部下载/)

  await call(tools, 'personal_bot_ledger_close', { entryId: question.entryId, reason: '已问用户', answer: '不支持' })
  const afterClose = await call(tools, 'personal_bot_ledger_list', { includeClosed: true })
  assert.match(afterClose.text, /用户答复：不支持/)
})

test('tasks and verification records stay attached to the space', async (t) => {
  const { tools } = await harness(t)
  const spaceId = await createSpace(tools)

  const task = await call(tools, 'personal_bot_task_add', {
    spaceId,
    title: '登录失败排查',
    description: '用户点登录后停在加载页；需要定位原因并给出修复。',
    doneWhen: ['登录后能进入首页'],
    sessionId: 'sess_123',
  })
  assert.ok(task.taskId)

  await call(tools, 'personal_bot_task_update', { taskId: task.taskId, status: 'completed', report: '修好了，测试通过' })

  const recorded = await call(tools, 'personal_bot_verify_record', {
    spaceId,
    taskId: task.taskId,
    sessionId: 'sess_123',
    verdict: 'pass_with_issues',
    evidence: ['本地实跑登录成功', '截图 login.png'],
    outstandingIssues: ['首屏加载仍偏慢'],
    deliverables: [{ path: 'reports/login.md', role: 'deliverable' }],
  })
  assert.match(recorded.text, /通过（有遗留）/)

  const list = await call(tools, 'personal_bot_verify_list', { spaceId })
  assert.match(list.text, /登录失败排查/)
  assert.match(list.text, /首屏加载仍偏慢/)

  const detail = await call(tools, 'personal_bot_space_get', { spaceId })
  assert.match(detail.text, /\[review_ready\] 登录失败排查/)
})

test('parseBriefMarkdown ignores non-brief documents', () => {
  assert.equal(parseBriefMarkdown('# hello\n\nsome notes'), null)
  const parsed = parseBriefMarkdown(
    [
      '# 事项',
      '',
      '## 最新进展',
      '- 一句话进展',
      '',
      '## 进展',
      '- 2026-12-09 做完一件事（报告：a.md）',
      '',
      '## 待定问题',
      '- 要不要继续？（问过 3 次）',
    ].join('\n'),
  )
  assert.equal(parsed.progress, '一句话进展')
  assert.deepEqual(parsed.log, [{ date: '2026-12-09', summary: '做完一件事', reportPath: 'a.md' }])
  assert.deepEqual(parsed.openQuestions, [{ question: '要不要继续？', status: 'open', askedCount: 3 }])
})

test('registers the /personal-bot overview command with spaces and ledger counts', async (t) => {
  const { tools, commands } = await harness(t)
  await createSpace(tools)
  await call(tools, 'personal_bot_ledger_add', {
    kind: 'constraint',
    text: '只用项目现有素材',
    sourceQuote: '美术只用项目现有素材',
    sourceConversation: 'session-1',
    sourceMessageId: 'msg-1',
    evidenceRef: 'msg-1',
  })

  const command = commands.get('personal-bot')
  assert.ok(command)
  const result = await command.handler({ rawInput: '', agent: { id: 'sess' }, signal: new AbortController().signal })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /登录体验/)
  assert.match(result.text, /\[约束\] 只用项目现有素材/)
})

test('writes an activation beacon and keeps the exported version in sync', async (t) => {
  const { dir } = await harness(t)
  const beacon = JSON.parse(await fs.readFile(path.join(dir, 'personal-bot', 'activation.json'), 'utf8'))
  const pkg = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const module = await import('../tools.js')
  assert.equal(beacon.version, pkg.version)
  assert.equal(module.VERSION, pkg.version)
  assert.ok(Number.isInteger(beacon.pid))
})

test('can rename a space, rewrite its goal and replace projects', async (t) => {
  const { tools } = await harness(t)
  const spaceId = await createSpace(tools)
  await call(tools, 'personal_bot_space_update', {
    spaceId,
    revision: 1,
    name: '登录体验二期',
    goal: '登录后能直接进入首页',
    projects: ['D:\\work\\app2'],
  })
  const detail = await call(tools, 'personal_bot_space_get', { spaceId })
  assert.match(detail.text, /登录体验二期/)
  assert.match(detail.text, /登录后能直接进入首页/)
  assert.match(detail.text, /app2/)
})

test('enforces the brief limits the PRD states', async (t) => {
  const { tools } = await harness(t)
  const spaceId = await createSpace(tools)
  await assert.rejects(
    () => call(tools, 'personal_bot_space_update', { spaceId, revision: 1, progress: '字'.repeat(31) }),
    /不能超过 30/,
  )
  await assert.rejects(
    () =>
      call(tools, 'personal_bot_space_update', {
        spaceId,
        revision: 1,
        suggestions: ['一', '二', '三'],
      }),
    /最多 2 项/,
  )
})

test('requires evidence for a passing verdict and findings for rework', async (t) => {
  const { tools } = await harness(t)
  const spaceId = await createSpace(tools)
  await assert.rejects(() => call(tools, 'personal_bot_verify_record', { spaceId, verdict: 'pass' }), /证据/)
  await assert.rejects(
    () => call(tools, 'personal_bot_verify_record', { spaceId, verdict: 'rework', evidence: ['差异截图'] }),
    /差距|outstandingIssues/,
  )
  const unverified = await call(tools, 'personal_bot_verify_record', { spaceId, verdict: 'unverified' })
  assert.match(unverified.text, /未验证/)
})

test('amends a verification record and renders deliverable roles', async (t) => {
  const { tools } = await harness(t)
  const spaceId = await createSpace(tools)
  const recorded = await call(tools, 'personal_bot_verify_record', {
    spaceId,
    verdict: 'pass',
    evidence: ['读了报告正文'],
    deliverables: [{ path: 'reports/a.md', role: 'evidence' }],
  })
  await call(tools, 'personal_bot_verify_amend', {
    verificationId: recorded.verificationId,
    deliverables: [{ path: 'reports/a.md', role: 'deliverable' }],
  })
  const detail = await call(tools, 'personal_bot_space_get', { spaceId })
  assert.match(detail.text, /reports\/a\.md（deliverable）/)
  const list = await call(tools, 'personal_bot_verify_list', { spaceId })
  assert.match(list.text, /reports\/a\.md（deliverable）/)
})

test('replaces the progress log and keeps an open-question answer in the mirror', async (t) => {
  const { tools, dir } = await harness(t)
  const spaceId = await createSpace(tools)
  await call(tools, 'personal_bot_space_update', {
    spaceId,
    revision: 1,
    log: [
      { date: '2026-12-01', summary: '第一条' },
      { date: '2026-12-02', summary: '第二条', reportPath: 'r.md' },
    ],
    openQuestions: [{ question: '要不要重试？', status: 'answered', askedCount: 2, answer: '要' }],
  })
  const detail = await call(tools, 'personal_bot_space_get', { spaceId })
  assert.match(detail.text, /第二条/)
  assert.match(detail.text, /答：要/)
  const mirror = await fs.readFile(path.join(dir, 'personal-bot', 'spaces', `${spaceId}.md`), 'utf8')
  assert.match(mirror, /（答：要）/)
  const parsed = parseBriefMarkdown(mirror)
  assert.equal(parsed.openQuestions[0].answer, '要')
  assert.equal(parsed.log.length, 2)
})

test('rolls back a rejected ledger update instead of persisting a broken rule', async (t) => {
  const { tools } = await harness(t)
  const created = await call(tools, 'personal_bot_ledger_add', {
    kind: 'correction',
    text: '新做法',
    sourceQuote: '以后先跑测试再交付',
    sourceConversation: 'session-1',
    sourceMessageId: 'msg-1',
    evidenceRef: 'msg-1',
    replaces: '旧做法',
  })
  await assert.rejects(() => call(tools, 'personal_bot_ledger_update', { entryId: created.entryId, replaces: '' }), /replaces/)
  const listed = await call(tools, 'personal_bot_ledger_list')
  assert.match(listed.text, /旧做法/)
})

test('refuses a corrupt state file instead of treating it as empty', async (t) => {
  const { tools, dir } = await harness(t)
  const stateFile = path.join(dir, 'personal-bot', 'state.json')
  await fs.writeFile(stateFile, '{not json', 'utf8')
  await assert.rejects(
    () => call(tools, 'personal_bot_space_list'),
    /STATE_CORRUPT/,
    'a corrupt state must not be rewritten as an empty state',
  )
  assert.equal(await fs.readFile(stateFile, 'utf8'), '{not json')
  const files = await fs.readdir(path.join(dir, 'personal-bot'))
  assert.ok(files.some((file) => file.startsWith('state.json.corrupt-')))
  const log = await fs.readFile(path.join(dir, 'personal-bot', 'state-errors.log'), 'utf8')
  assert.match(log, /STATE_CORRUPT/)
})

test('backs up an unrecognizable brief once and repairs the mirror', async (t) => {
  const { tools, dir } = await harness(t)
  const spaceId = await createSpace(tools)
  const file = path.join(dir, 'personal-bot', 'spaces', `${spaceId}.md`)
  await fs.writeFile(file, 'garbage only\n', 'utf8')
  await call(tools, 'personal_bot_space_list')
  await call(tools, 'personal_bot_space_list')
  const files = await fs.readdir(path.join(dir, 'personal-bot', 'spaces'))
  assert.equal(files.filter((name) => name.includes('.user-edit-')).length, 1)
  const repaired = await fs.readFile(file, 'utf8')
  assert.match(repaired, /## 最新进展/)
})

test('super-agent inventory lists workspaces, sessions and live status', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-inventory-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const tools = new Map()
  const registry = {
    list: () => [{ id: 'w1', title: '项目 A', path: 'D:\\a', sessionIds: ['s1'] }],
  }
  const sessionQuery = {
    listSessions: async () => [{ header: { id: 's1', cwd: 'D:\\a', agentPreset: 'personal-bot' } }],
    readTitleSnapshots: async () => [
      { sessionId: 's1', status: 'fulfilled', value: { title: { title: '登录修复' } } },
    ],
  }
  const agents = { list: () => [{ id: 's1' }] }
  const ctx = {
    tools: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
    },
    effect(callback) {
      return callback()
    },
    get(name) {
      if (name === 'workspaceRegistry') return registry
      if (name === 'sessionQuery') return sessionQuery
      if (name === 'agents') return agents
      return undefined
    },
  }
  apply(ctx, {})
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await fs.rm(dir, { recursive: true, force: true })
  })

  const result = await call(tools, 'personal_bot_dsh_inventory', {})
  assert.match(result.text, /项目 A/)
  assert.match(result.text, /登录修复/)
  assert.match(result.text, /在线/)
  assert.equal(result.workspaces, 1)
  assert.equal(result.sessions, 1)
})

test('personal_bot_session_send delivers a message into an existing session', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-send-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const tools = new Map()
  let captured
  let capturedSignal
  const ctx = {
    tools: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
    },
    effect(callback) {
      return callback()
    },
    get(name) {
      if (name !== 'sessionController') return undefined
      return {
        async prompt(request, signal) {
          captured = request
          capturedSignal = signal
          return { accepted: true }
        },
      }
    },
  }
  apply(ctx, {})
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await fs.rm(dir, { recursive: true, force: true })
  })

  const exec = { agent: { session: { id: 'session-origin-1' } } }
  const result = await call(
    tools,
    'personal_bot_session_send',
    {
      sessionId: 'session-existing-1',
      text: '继续把登录页修完',
    },
    exec,
  )
  assert.equal(captured.sessionId, 'session-existing-1')
  assert.equal(captured.mode, 'queue')
  assert.deepEqual(captured.content, [{ type: 'text', text: '继续把登录页修完' }])
  assert.ok(typeof captured.requestId === 'string' && captured.requestId.length > 0)
  assert.ok(capturedSignal)
  assert.equal(result.accepted, true)
  assert.equal(result.sessionId, 'session-existing-1')

  const steer = await call(
    tools,
    'personal_bot_session_send',
    {
      sessionId: 'session-existing-1',
      text: '改成先跑测试',
      mode: 'steer',
    },
    exec,
  )
  assert.equal(captured.mode, 'steer')
  assert.equal(steer.mode, 'steer')

  await assert.rejects(
    () => call(tools, 'personal_bot_session_send', { sessionId: '', text: 'x' }),
    /sessionId/,
  )
})

test('personal_bot_ask_project routes a question to the most relevant project session', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-ask-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const tools = new Map()
  const prompts = []
  const workspace = {
    workspaceId: 'w1',
    title: 'App',
    path: 'D:\\work\\app',
    sessionIds: ['s1', 's2'],
  }
  const emptyWorkspace = {
    workspaceId: 'w2',
    title: 'Empty',
    path: 'D:\\work\\empty',
    sessionIds: [],
  }
  const ctx = {
    tools: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
    },
    effect(callback) {
      return callback()
    },
    get(name) {
      if (name === 'workspaceRegistry') {
        return { list: () => [workspace, emptyWorkspace] }
      }
      if (name === 'sessionQuery') {
        return {
          listSessions: async () => [
            { header: { id: 's1', agentPreset: 'standard', updatedAt: 10 } },
            { header: { id: 's2', agentPreset: 'cordis', updatedAt: 20 } },
          ],
          readTitleSnapshots: async (ids) =>
            ids.map((sessionId) => ({
              sessionId,
              status: 'fulfilled',
              value: { title: { title: sessionId === 's2' ? '当前主线' : '旧会话' } },
            })),
        }
      }
      if (name === 'agents') {
        return { list: () => [{ id: 's2' }] }
      }
      if (name === 'sessionController') {
        return {
          async prompt(request) {
            prompts.push(request)
            return { accepted: true }
          },
        }
      }
      return undefined
    },
  }
  apply(ctx, {})
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await fs.rm(dir, { recursive: true, force: true })
  })
  const exec = { agent: { session: { id: 'session-origin-1' } } }

  const routed = await call(
    tools,
    'personal_bot_ask_project',
    { project: 'D:\\work\\app', question: '现在项目怎么样？' },
    exec,
  )
  assert.equal(routed.found, true)
  assert.equal(routed.sessionId, 's2')
  assert.equal(prompts.length, 1)
  assert.equal(prompts[0].sessionId, 's2')
  assert.match(prompts[0].content[0].text, /现在项目怎么样/)

  const excluded = await call(
    tools,
    'personal_bot_ask_project',
    { project: 'D:\\work\\app', question: '现在项目怎么样？', excludeSessionIds: ['s2'] },
    exec,
  )
  assert.equal(excluded.sessionId, 's1')
  assert.equal(prompts[1].sessionId, 's1')

  const noSession = await call(
    tools,
    'personal_bot_ask_project',
    { project: 'D:\\work\\empty', question: '现在项目怎么样？' },
    exec,
  )
  assert.equal(noSession.found, false)
  assert.match(noSession.text, /没有可提问/)
})

test('personal_bot_ask_user records durable questions and gates task closure', async (t) => {
  const { tools } = await harness(t)
  const spaceId = await createSpace(tools, 'HITL', '验证提问必须落简报')
  const first = await call(tools, 'personal_bot_ask_user', {
    spaceId,
    question: '要不要现在发布？',
    sessionId: 'session-1',
  })
  assert.ok(first.questionId)
  assert.equal(first.askedCount, 1)
  const second = await call(tools, 'personal_bot_ask_user', {
    spaceId,
    question: '要不要现在发布？',
  })
  assert.equal(second.askedCount, 2)
  await call(tools, 'personal_bot_ask_user', { spaceId, question: '要不要现在发布？' })
  await assert.rejects(
    () => call(tools, 'personal_bot_ask_user', { spaceId, question: '要不要现在发布？' }),
    /最多|3 次/,
  )
  const task = await call(tools, 'personal_bot_task_add', {
    spaceId,
    title: '发布',
    description: '发布',
    doneWhen: ['发布成功且可回滚'],
    sessionId: 'session-1',
  })
  await assert.rejects(
    () => call(tools, 'personal_bot_task_update', { taskId: task.taskId, status: 'completed' }),
    /open 待决问题/,
  )
  await call(tools, 'personal_bot_question_update', {
    spaceId,
    questionId: first.questionId,
    status: 'answered',
    answer: '现在发',
  })
  const completed = await call(tools, 'personal_bot_task_update', { taskId: task.taskId, status: 'completed' })
  assert.equal(completed.status, 'completed')
  const brief = await call(tools, 'personal_bot_space_get', { spaceId })
  assert.match(brief.text, /answered/)
  assert.match(brief.text, /最近/)
})

test('personal_bot_create_session creates a visible workspace session and sends the first task', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-create-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const tools = new Map()
  const createdRequests = []
  const prompts = []
  let actualCwd = dir
  const ctx = {
    tools: {
      register(definition) {
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
    },
    effect(callback) {
      return callback()
    },
    get(name) {
      if (name === 'workspaceRegistry') {
        return {
          list: () => [
            { id: 'w-app', title: 'App', path: dir, sessionIds: [] },
          ],
        }
      }
      if (name === 'sessionController') {
        return {
          async create(request) {
            createdRequests.push(request)
            return { sessionId: 'session-visible-1', agentPreset: request.agentPreset }
          },
          async prompt(request) {
            prompts.push(request)
            return { accepted: true }
          },
        }
      }
      if (name === 'sessionQuery') {
        return {
          async readSession() {
            return { session: { cwd: actualCwd } }
          },
        }
      }
      return undefined
    },
  }
  apply(ctx, {})
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await fs.rm(dir, { recursive: true, force: true })
  })
  const exec = { agent: { session: { id: 'session-origin-1' } } }
  const result = await call(
    tools,
    'personal_bot_create_session',
    { project: dir, task: '修登录页并跑测试' },
    exec,
  )
  assert.equal(result.created, true)
  assert.equal(result.sessionId, 'session-visible-1')
  assert.equal(createdRequests[0].workspaceId, 'w-app')
  assert.equal(createdRequests[0].agentPreset, 'standard')
  assert.equal(prompts[0].sessionId, 'session-visible-1')
  assert.match(prompts[0].content[0].text, /修登录页/)
  actualCwd = 'C:\\Users\\somebody\\.dsh\\profiles\\desktop'
  const mismatch = await call(
    tools,
    'personal_bot_create_session',
    { project: dir, task: '这个任务不应发出' },
    exec,
  )
  assert.equal(mismatch.created, true)
  assert.equal(mismatch.workspaceMismatch, true)
  assert.equal(mismatch.taskSent, false)
  assert.match(mismatch.text, /而不是请求的项目路径/)
  assert.equal(prompts.length, 1)
  await assert.rejects(
    () =>
      call(
        tools,
        'personal_bot_create_session',
        { project: 'D:\\work\\app', task: 'x', agentPreset: 'personal-bot' },
        exec,
      ),
    /不要用 personal-bot/,
  )
})

test('task_add refuses a task without a doneWhen contract', async (t) => {
  const { tools } = await harness(t)
  const spaceId = await createSpace(tools)
  await assert.rejects(
    () => call(tools, 'personal_bot_task_add', { spaceId, title: 'x', description: 'y' }),
    /doneWhen/,
  )
})

test('ledger rejects quotes that are not verbatim in the original message', async (t) => {
  const { tools } = await harness(t)
  await assert.rejects(
    () =>
      call(tools, 'personal_bot_ledger_add', {
        kind: 'correction',
        text: '规范',
        sourceQuote: '我从来没说过这句',
        sourceConversation: 'session-1',
        evidenceRef: 'msg-1',
        replaces: '旧规范',
      }),
    /未在原文中找到该引用/,
  )
  await assert.rejects(
    () =>
      call(tools, 'personal_bot_ledger_add', {
        kind: 'constraint',
        text: '只用现有素材',
        sourceQuote: '美术只用项目现有素材',
        sourceConversation: 'session-1',
      }),
    /evidenceRef/,
  )
  await assert.rejects(
    () =>
      call(tools, 'personal_bot_ledger_add', {
        kind: 'context_gap',
        text: '待定',
        sourceQuote: '随便',
        sourceConversation: 'session-missing',
      }),
    /无法核对出处/,
  )
})

test('ledger stops at 120 live entries instead of dropping the oldest', async (t) => {
  const { tools } = await harness(t)
  for (let index = 0; index < 120; index += 1) {
    await call(tools, 'personal_bot_ledger_add', {
      kind: 'context_gap',
      text: 'note ' + index,
      sourceQuote: '要不要支持微信登录？',
      sourceConversation: 'session-1',
    })
  }
  await assert.rejects(
    () =>
      call(tools, 'personal_bot_ledger_add', {
        kind: 'context_gap',
        text: 'overflow',
        sourceQuote: '要不要支持微信登录？',
        sourceConversation: 'session-1',
      }),
    /120/,
  )
})
