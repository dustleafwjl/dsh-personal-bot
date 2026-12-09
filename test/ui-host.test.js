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

async function harness(t) {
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
    get() {
      return undefined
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

function call(route, method, url, headers = { host: '127.0.0.1:56189' }) {
  const res = fakeResponse()
  return route.handler({ method, url, headers }, res).then(() => res)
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
