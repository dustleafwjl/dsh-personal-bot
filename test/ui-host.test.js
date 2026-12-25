import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../ui-host.js'

function fakeResponse() {
  return {
    status: 0,
    headers: {},
    body: '',
    writeHead(status, headers) {
      this.status = status
      this.headers = { ...headers }
    },
    end(chunk) {
      if (chunk !== undefined && chunk !== null) this.body += String(chunk)
    },
  }
}

async function harness(t, services = {}) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-ui-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const routes = []
  const ctx = {
    webServer: {
      register(route) {
        routes.push(route)
        return () => {}
      },
    },
    effect(callback) {
      return callback()
    },
    get(name) {
      return services[name]
    },
  }
  apply(ctx)
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await fs.rm(home, { recursive: true, force: true })
  })
  return { home, routes, route: routes[0] }
}

async function writeState(home, state) {
  const directory = path.join(home, 'personal-bot')
  await fs.mkdir(directory, { recursive: true })
  await fs.writeFile(path.join(directory, 'state.json'), JSON.stringify(state), 'utf8')
  return directory
}

function call(route, method, url, headers = { host: '127.0.0.1:56189' }, body) {
  const res = fakeResponse()
  const payload = body === undefined ? [] : [Buffer.from(JSON.stringify(body), 'utf8')]
  const req = {
    method,
    url,
    headers,
    async *[Symbol.asyncIterator]() {
      for (const chunk of payload) yield chunk
    },
  }
  return route.handler(req, res).then(() => res)
}

test('serves the space and ledger snapshot, stripping mirror bookkeeping', async (t) => {
  const { home, route } = await harness(t)
  assert.equal(route.kind, 'prefix')
  assert.equal(route.path, '/plugins/dsh-personal-bot')

  await writeState(home, {
    version: 1,
    spaces: {
      sp_active: {
        id: 'sp_active',
        name: '登录体验',
        goal: '顺利登录',
        status: 'active',
        revision: 2,
        updatedAt: '2026-12-09T01:00:00.000Z',
        brief: { progress: '进行中', suggestions: [], conventions: [], decisions: [], log: [], openQuestions: [], nextSteps: [] },
        briefHash: 'secret',
        rejectedEditHash: 'secret2',
        tasks: [{ id: 'tk_1', title: '排查', status: 'running' }],
        verifications: [{ id: 'vr_1', verdict: 'pass', evidence: ['读了正文'] }],
      },
      sp_archived: {
        id: 'sp_archived',
        name: '旧事项',
        goal: '归档',
        status: 'archived',
        revision: 1,
        updatedAt: '2026-12-09T02:00:00.000Z',
        brief: { progress: '完成', suggestions: [], conventions: [], decisions: [], log: [], openQuestions: [], nextSteps: [] },
        briefHash: 'secret3',
        tasks: [],
        verifications: [],
      },
    },
    ledger: [
      { id: 'lg_old', kind: 'constraint', text: '旧规则', status: 'active', updatedAt: '2026-12-09T01:00:00.000Z' },
      { id: 'lg_new', kind: 'correction', text: '新规则', status: 'active', updatedAt: '2026-12-09T02:00:00.000Z' },
    ],
  })

  const res = await call(route, 'GET', '/plugins/dsh-personal-bot/state')
  assert.equal(res.status, 200)
  assert.match(res.headers['Content-Type'], /application\/json/)
  const payload = JSON.parse(res.body)
  assert.equal(payload.ok, true)
  assert.equal(payload.dataDir, path.join(home, 'personal-bot'))
  assert.deepEqual(payload.spaces.map((space) => space.id), ['sp_active', 'sp_archived'])
  assert.equal('briefHash' in payload.spaces[0], false)
  assert.equal('rejectedEditHash' in payload.spaces[0], false)
  assert.deepEqual(payload.ledger.map((entry) => entry.id), ['lg_new', 'lg_old'])
})

test('writes and reports the client-loaded marker', async (t) => {
  const { home, route } = await harness(t)

  const before = await call(route, 'GET', '/plugins/dsh-personal-bot/client-status')
  assert.equal(JSON.parse(before.body).known, false)
  assert.equal(JSON.parse(before.body).marker, null)

  const written = await call(route, 'POST', '/plugins/dsh-personal-bot/client-loaded')
  assert.equal(written.status, 204)

  const after = await call(route, 'GET', '/plugins/dsh-personal-bot/client-status')
  const payload = JSON.parse(after.body)
  assert.equal(payload.ok, true)
  assert.ok(payload.marker.loadedAt)
  const marker = JSON.parse(await fs.readFile(path.join(home, 'personal-bot', 'client.json'), 'utf8'))
  assert.ok(marker.loadedAt)
})

test('rejects unknown routes and foreign origins', async (t) => {
  const { route } = await harness(t)

  const missing = await call(route, 'GET', '/plugins/dsh-personal-bot/nope')
  assert.equal(missing.status, 404)

  const to = await call(route, 'GET', '/plugins/dsh-personal-bot/state', {
    host: '127.0.0.1:56189',
    origin: 'http://evil.example',
  })
  assert.equal(to.status, 403)

  const wrongMethod = await call(route, 'DELETE', '/plugins/dsh-personal-bot/state')
  assert.equal(wrongMethod.status, 405)
})

test('returns an empty snapshot when state.json does not exist', async (t) => {
  const { route } = await harness(t)
  const res = await call(route, 'GET', '/plugins/dsh-personal-bot/state')
  const payload = JSON.parse(res.body)
  assert.equal(payload.ok, true)
  assert.equal(payload.missing, true)
  assert.deepEqual(payload.spaces, [])
  assert.deepEqual(payload.ledger, [])
})

test('refuses to serve empty state after state.json disappears', async (t) => {
  const { home, route } = await harness(t)
  await writeState(home, {
    version: 2,
    spaces: {
      sp_1: { id: 'sp_1', name: 'Demo', status: 'active', brief: {}, tasks: [], verifications: [] },
    },
    ledger: [],
  })
  const first = await call(route, 'GET', '/plugins/dsh-personal-bot/state')
  assert.equal(first.status, 200)
  const stateFile = path.join(home, 'personal-bot', 'state.json')
  await fs.rm(stateFile)

  const res = await call(route, 'GET', '/plugins/dsh-personal-bot/state')
  assert.equal(res.status, 503)
  const payload = JSON.parse(res.body)
  assert.equal(payload.ok, false)
  assert.equal(payload.code, 'STATE_MISSING')
  assert.match(payload.error, /不存在|停止读取/)
  assert.ok(payload.log)
  await assert.rejects(fs.access(stateFile), 'a refused read must not recreate empty state')
})

test('refuses a corrupt state instead of serving an empty snapshot', async (t) => {
  const { home, route } = await harness(t)
  const directory = path.join(home, 'personal-bot')
  await fs.mkdir(directory, { recursive: true })
  const stateFile = path.join(directory, 'state.json')
  await fs.writeFile(stateFile, '{not json', 'utf8')

  const res = await call(route, 'GET', '/plugins/dsh-personal-bot/state')
  assert.equal(res.status, 503)
  const payload = JSON.parse(res.body)
  assert.equal(payload.code, 'STATE_CORRUPT')
  assert.match(payload.corruptCopy, /state\.json\.corrupt-/)
  assert.equal(await fs.readFile(stateFile, 'utf8'), '{not json')
  const files = await fs.readdir(directory)
  assert.ok(files.some((name) => name.startsWith('state.json.corrupt-')))
})

test('accept-task closes a review_ready task or writes the rework reason back', async (t) => {
  const { home, route } = await harness(t)
  await writeState(home, {
    spaces: {
      sp_1: {
        id: 'sp_1',
        name: 'Demo',
        status: 'active',
        tasks: [
          { id: 'tk_1', title: 'A', status: 'review_ready', doneWhen: ['done'] },
          { id: 'tk_2', title: 'B', status: 'review_ready', doneWhen: ['done'] },
        ],
      },
    },
    ledger: [],
  })
  const accepted = await call(route, 'POST', '/plugins/dsh-personal-bot/accept-task', undefined, {
    taskId: 'tk_1',
    decision: 'accept',
  })
  assert.equal(accepted.status, 200)
  assert.equal(JSON.parse(accepted.body).status, 'closed_verified')

  const reworked = await call(route, 'POST', '/plugins/dsh-personal-bot/accept-task', undefined, {
    taskId: 'tk_2',
    decision: 'rework',
    reason: '首屏还是太慢',
  })
  assert.equal(reworked.status, 200)
  assert.equal(JSON.parse(reworked.body).status, 'rework')

  const state = JSON.parse(await fs.readFile(path.join(home, 'personal-bot', 'state.json'), 'utf8'))
  assert.equal(state.spaces.sp_1.tasks.find((task) => task.id === 'tk_1').status, 'closed_verified')
  assert.equal(state.spaces.sp_1.tasks.find((task) => task.id === 'tk_2').reworkReason, '首屏还是太慢')

  const missingReason = await call(route, 'POST', '/plugins/dsh-personal-bot/accept-task', undefined, {
    taskId: 'tk_1',
    decision: 'rework',
  })
  assert.equal(missingReason.status, 400, 'a change request without a reason is rejected')
})

test('reports a version/capability handshake and rejects non-POST answer with a structured error', async (t) => {
  const { route } = await harness(t)
  const version = await call(route, 'GET', '/plugins/dsh-personal-bot/version')
  assert.equal(version.status, 200)
  const payload = JSON.parse(version.body)
  assert.equal(payload.ok, true)
  assert.equal(payload.apiVersion, 3)
  assert.ok(payload.capabilities.includes('answer'))
  assert.ok(payload.capabilities.includes('decisions'))
  assert.ok(payload.capabilities.includes('context'))

  const wrongMethod = await call(route, 'GET', '/plugins/dsh-personal-bot/answer')
  assert.equal(wrongMethod.status, 405)
  assert.deepEqual(JSON.parse(wrongMethod.body), { ok: false, error: 'POST required', code: 'method-not-allowed' })
})

test('creates the dedicated assistant workspace and validates a project directory', async (t) => {
  const { home, route } = await harness(t)
  const created = await call(route, 'POST', '/plugins/dsh-personal-bot/assistant-workspace')
  assert.equal(created.status, 200)
  const createdPayload = JSON.parse(created.body)
  assert.equal(createdPayload.ok, true)
  assert.equal(createdPayload.path, path.join(home, 'personal-bot-workspace'))
  assert.ok(await fs.stat(createdPayload.path))

  const good = await call(
    route,
    'POST',
    '/plugins/dsh-personal-bot/workspace-check',
    { host: '127.0.0.1:56189', 'content-type': 'application/json' },
    { path: home },
  )
  assert.equal(good.status, 200)
  assert.equal(JSON.parse(good.body).ok, true)

  const missing = await call(
    route,
    'POST',
    '/plugins/dsh-personal-bot/workspace-check',
    { host: '127.0.0.1:56189', 'content-type': 'application/json' },
    { path: path.join(home, 'does-not-exist') },
  )
  assert.equal(missing.status, 400)
  assert.match(JSON.parse(missing.body).error, /目录不存在或不可写/)
})

test('imports a hand-edited brief and answers an open question inline', async (t) => {
  const followups = []
  const { home, route } = await harness(t, {
    agents: {
      get(sessionId) {
        return {
          followup(message) {
            followups.push({ sessionId, message })
          },
        }
      },
    },
  })
  const directory = await writeState(home, {
    version: 1,
    spaces: {
      sp_answer: {
        id: 'sp_answer',
        name: '发布准备',
        goal: '发布',
        status: 'active',
        revision: 1,
        updatedAt: '2026-12-09T01:00:00.000Z',
        brief: {
          progress: '待决定',
          suggestions: [],
          conventions: [],
          decisions: [],
          log: [],
          openQuestions: [],
          nextSteps: [],
        },
        tasks: [{ id: 'tk_1', title: '发布', status: 'awaiting_user', sessionId: 'session-1' }],
        verifications: [],
      },
    },
    ledger: [],
  })
  await fs.mkdir(path.join(directory, 'spaces'), { recursive: true })
  await fs.writeFile(
    path.join(directory, 'spaces', 'sp_answer.md'),
    [
      '# 发布准备',
      '',
      '目标：发布',
      '',
      '## 最新进展',
      '- 待决定',
      '',
      '## 推进建议',
      '',
      '## 约定',
      '',
      '## 已定事项',
      '',
      '## 进展',
      '',
      '## 待定问题',
      '- 用哪个 registry 发布？（问过 1 次）',
      '',
      '## 下一步',
      '',
    ].join('\n'),
    'utf8',
  )
  const first = await call(route, 'GET', '/plugins/dsh-personal-bot/state')
  const firstPayload = JSON.parse(first.body)
  const question = firstPayload.spaces[0].brief.openQuestions[0]
  assert.equal(question.question, '用哪个 registry 发布？')
  assert.equal(question.status, 'open')

  const answered = await call(
    route,
    'POST',
    '/plugins/dsh-personal-bot/answer',
    { host: '127.0.0.1:56189', 'content-type': 'application/json' },
    { spaceId: 'sp_answer', question: '用哪个 registry 发布？', answer: '用官方 registry' },
  )
  const answerPayload = JSON.parse(answered.body)
  assert.equal(answered.status, 200)
  assert.equal(answerPayload.ok, true)
  assert.equal(answerPayload.answered, true)
  assert.equal(answerPayload.delivered, true)
  assert.equal(followups.length, 1)
  assert.equal(followups[0].sessionId, 'session-1')
  assert.equal(followups[0].message.source.kind, 'personal-bot/notification')
  assert.match(followups[0].message.content[0].text, /用官方 registry/)

  const after = await call(route, 'GET', '/plugins/dsh-personal-bot/state')
  const afterSpace = JSON.parse(after.body).spaces[0]
  assert.equal(afterSpace.brief.openQuestions[0].status, 'answered')
  assert.equal(afterSpace.brief.openQuestions[0].answer, '用官方 registry')
  const brief = await fs.readFile(path.join(directory, 'spaces', 'sp_answer.md'), 'utf8')
  assert.match(brief, /answered/)
  assert.match(brief, /用官方 registry/)
})

test('context stale is age-based and ledger revision is pending injection', async (t) => {
  const service = {
    lastStatus: {
      at: new Date().toISOString(),
      ledgerRevision: 7,
      percent: 12,
      packChars: 748,
      compactionCount: 0,
    },
    lastPack: null,
    compactionCount: 0,
    injectionCount: 0,
    degraded: false,
  }
  const { home, route } = await harness(t, { personalBotContext: service })
  await writeState(home, { version: 2, ledgerRevision: 16, spaces: {}, ledger: [] })

  const stateRes = await call(route, 'GET', '/plugins/dsh-personal-bot/state')
  assert.equal(stateRes.status, 200)
  const statePayload = JSON.parse(stateRes.body)
  assert.equal(statePayload.context.stale, false)
  assert.equal(statePayload.context.pendingInjection, true)
  assert.equal(statePayload.context.ledgerRevision, 16)

  const contextRes = await call(route, 'GET', '/plugins/dsh-personal-bot/context')
  assert.equal(contextRes.status, 200)
  const contextPayload = JSON.parse(contextRes.body)
  assert.equal(contextPayload.context.stale, false)
  assert.equal(contextPayload.context.pendingInjection, true)
  assert.equal(contextPayload.context.ledgerRevision, 16)
})

test('context without a recent sample is stale, while a real 0 percent stays 0', async (t) => {
  const service = {
    lastStatus: {
      at: new Date(Date.now() - 11 * 60 * 1000).toISOString(),
      ledgerRevision: 16,
      percent: 0,
      packChars: 748,
      compactionCount: 0,
    },
    lastPack: null,
    compactionCount: 0,
    injectionCount: 0,
    degraded: false,
  }
  const { home, route } = await harness(t, { personalBotContext: service })
  await writeState(home, { version: 2, ledgerRevision: 16, spaces: {}, ledger: [] })
  const payload = JSON.parse((await call(route, 'GET', '/plugins/dsh-personal-bot/state')).body)
  assert.equal(payload.context.stale, true)
  assert.equal(payload.context.pendingInjection, false)
  assert.equal(payload.context.percent, 0)
})

test('context reports stale when it has never sampled', async (t) => {
  const service = {
    lastStatus: null,
    lastPack: { chars: 748, tokens: 100, hash: 'h' },
    compactionCount: 0,
    injectionCount: 0,
    degraded: false,
  }
  const { home, route } = await harness(t, { personalBotContext: service })
  await writeState(home, { version: 2, ledgerRevision: 2, spaces: {}, ledger: [] })
  const payload = JSON.parse((await call(route, 'GET', '/plugins/dsh-personal-bot/state')).body)
  assert.equal(payload.context.stale, true)
  assert.equal(payload.context.pendingInjection, false)
  assert.equal(payload.context.percent, undefined)
  assert.equal(payload.context.packChars, 748)
})

test('reuses the assistant workspace through a DSH 0.4 default environment', async (t) => {
  let created = null
  let createCalls = 0
  let renameCalls = 0
  const registry = {
    list: () => (created ? [created.entity] : []),
    async create(directory, title) {
      createCalls += 1
      created = { directory, entity: null }
      created.entity = {
        id: 'w-assistant-040',
        title,
        defaultEnvironmentId: 'env-assistant-040',
        sessionIds: [],
        async setTitle(next) {
          renameCalls += 1
          created.entity.title = next
        },
      }
      return created.entity
    },
    environments: {
      mainDirectory(id) {
        assert.equal(id, 'env-assistant-040')
        return created.directory
      },
    },
  }
  const { route } = await harness(t, { workspaceRegistry: registry })
  const first = await call(route, 'POST', '/plugins/dsh-personal-bot/assistant-workspace')
  assert.equal(first.status, 200)
  const payload = JSON.parse(first.body)
  assert.equal(payload.registered, true)
  assert.equal(payload.workspaceId, 'w-assistant-040')
  assert.equal(payload.path, created.directory)
  const second = await call(route, 'POST', '/plugins/dsh-personal-bot/assistant-workspace')
  assert.equal(second.status, 200)
  assert.equal(JSON.parse(second.body).workspaceId, 'w-assistant-040')
  assert.equal(createCalls, 1, 'the existing environment-backed workspace is reused')
  assert.equal(renameCalls, 0, 'a correctly titled workspace is not renamed')
})
