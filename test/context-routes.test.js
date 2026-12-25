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
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-routes-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const routes = []
  const ctx = {
    webServer: { register(route) { routes.push(route); return () => {} } },
    effect(callback) { return callback() },
    get(name) { return services[name] },
  }
  apply(ctx)
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await fs.rm(home, { recursive: true, force: true })
  })
  return { home, route: routes[0] }
}

function call(route, method, url, body, headers = { host: '127.0.0.1:56189' }) {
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

async function writeState(home, state) {
  const dir = path.join(home, 'personal-bot')
  await fs.mkdir(path.join(dir, 'spaces'), { recursive: true })
  await fs.writeFile(path.join(dir, 'state.json'), JSON.stringify(state), 'utf8')
  return dir
}

function stateV2() {
  return {
    version: 2,
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
    ledgerRevision: 3,
    spaces: {
      sp_one: {
        id: 'sp_one',
        name: '发布',
        goal: '发布',
        status: 'active',
        revision: 1,
        updatedAt: '2026-12-10T00:00:00.000Z',
        brief: { progress: '', suggestions: [], conventions: [], decisions: [], log: [], openQuestions: [], nextSteps: [] },
        tasks: [],
        verifications: [],
      },
    },
    ledger: [
      {
        id: 'lg_active1',
        kind: 'decision',
        text: '发布前必须确认',
        scope: { type: 'global', id: null },
        status: 'active',
        supersedes: [],
        revision: 1,
        createdAt: '2026-12-10T00:00:00.000Z',
        updatedAt: '2026-12-10T00:00:00.000Z',
      },
      {
        id: 'lg_cand1',
        kind: 'decision',
        text: '候选决定',
        scope: { type: 'global', id: null },
        status: 'candidate',
        supersedes: [],
        revision: 1,
        createdAt: '2026-12-10T00:00:00.000Z',
        updatedAt: '2026-12-10T00:00:00.000Z',
      },
    ],
    miner: { cursors: {}, failures: {}, lastRunAt: null },
    reconcile: null,
  }
}

test('state keeps every old field and adds decisions, context, reconcile and migration flags', async (t) => {
  const { home, route } = await harness(t)
  await writeState(home, stateV2())
  const res = await call(route, 'GET', '/plugins/dsh-personal-bot/state')
  assert.equal(res.status, 200)
  const payload = JSON.parse(res.body)
  assert.equal(payload.ok, true)
  assert.ok(Array.isArray(payload.spaces))
  assert.ok(Array.isArray(payload.ledger))
  assert.equal(payload.migrationRequired, false)
  assert.equal(payload.ledgerRevision, 3)
  assert.equal(payload.decisions.length, 2)
  assert.equal(payload.decisions[0].scope.type, 'global')
  assert.equal(payload.context.enabled, false)
  assert.ok(payload.capabilities.includes('decisions'))
})

test('decisions CRUD routes create, list, confirm, supersede and retire', async (t) => {
  const { home, route } = await harness(t)
  await writeState(home, stateV2())
  const created = await call(route, 'POST', '/plugins/dsh-personal-bot/decisions', {
    text: '新决定：先跑预检',
    scope: 'all',
  })
  assert.equal(created.status, 200)
  const createdPayload = JSON.parse(created.body)
  assert.equal(createdPayload.ok, true)
  assert.equal(createdPayload.decision.status, 'active')
  assert.equal(createdPayload.decision.origin, 'user')
  const duplicate = await call(route, 'POST', '/plugins/dsh-personal-bot/decisions', {
    text: '新决定：先跑预检',
    scope: 'all',
  })
  assert.equal(JSON.parse(duplicate.body).duplicate, true)
  assert.equal(JSON.parse(duplicate.body).decision.id, createdPayload.decision.id)

  const listed = await call(route, 'GET', '/plugins/dsh-personal-bot/decisions')
  const listPayload = JSON.parse(listed.body)
  assert.equal(listPayload.ok, true)
  assert.ok(listPayload.total >= 3)

  const confirmed = await call(route, 'POST', '/plugins/dsh-personal-bot/decisions/confirm', {
    entryId: 'lg_cand1',
  })
  assert.equal(confirmed.status, 200)
  assert.equal(JSON.parse(confirmed.body).decision.status, 'active')

  const superseded = await call(route, 'POST', '/plugins/dsh-personal-bot/decisions/supersede', {
    entryId: 'lg_active1',
    text: '发布前必须由用户当场确认',
    reason: '措辞更明确',
  })
  assert.equal(superseded.status, 200)
  const supersededPayload = JSON.parse(superseded.body)
  assert.equal(supersededPayload.superseded, 'lg_active1')
  assert.equal(supersededPayload.decision.status, 'active')

  const retired = await call(route, 'POST', '/plugins/dsh-personal-bot/decisions/retire', {
    entryId: 'lg_cand1',
    reason: '不再需要',
  })
  assert.equal(retired.status, 200)
  assert.equal(JSON.parse(retired.body).decision.status, 'done')
})

test('decision routes validate input and reject foreign origins', async (t) => {
  const { home, route } = await harness(t)
  await writeState(home, stateV2())
  const bad = await call(route, 'POST', '/plugins/dsh-personal-bot/decisions', {
    text: '',
    scope: 'all',
  })
  assert.equal(bad.status, 400)
  assert.equal(JSON.parse(bad.body).code, 'DECISION_TEXT_INVALID')

  const badScope = await call(route, 'POST', '/plugins/dsh-personal-bot/decisions', {
    text: 'x',
    scope: 'not-a-scope',
  })
  assert.equal(badScope.status, 400)
  assert.equal(JSON.parse(badScope.body).code, 'DECISION_SCOPE_INVALID')

  const missing = await call(route, 'POST', '/plugins/dsh-personal-bot/decisions/confirm', { entryId: 'lg_nope' })
  assert.equal(missing.status, 404)
  assert.equal(JSON.parse(missing.body).code, 'DECISION_NOT_FOUND')

  const foreign = await call(route, 'GET', '/plugins/dsh-personal-bot/decisions', undefined, {
    host: '127.0.0.1:56189',
    origin: 'http://evil.example',
  })
  assert.equal(foreign.status, 403)

  const wrongMethod = await call(route, 'DELETE', '/plugins/dsh-personal-bot/decisions')
  assert.equal(wrongMethod.status, 405)
})

test('context returns enabled:false without a loaded service and reads the service when present', async (t) => {
  const disabled = await harness(t)
  const res = await call(disabled.route, 'GET', '/plugins/dsh-personal-bot/context')
  assert.equal(res.status, 200)
  assert.equal(JSON.parse(res.body).enabled, false)

  const service = {
    lastStatus: {
      available: true,
      percent: 50.1,
      pressureTokens: 525134,
      contextWindow: 1048576,
      packChars: 3820,
      packTokens: 2547,
      ledgerRevision: 3,
      compactionCount: 2,
    },
    compactionCount: 2,
    lastPack: null,
    readLastEvent: async () => null,
  }
  const enabled = await harness(t, { personalBotContext: service })
  await writeState(enabled.home, stateV2())
  const live = await call(enabled.route, 'GET', '/plugins/dsh-personal-bot/context')
  assert.equal(live.status, 200)
  const payload = JSON.parse(live.body)
  assert.equal(payload.ok, true)
  assert.equal(payload.enabled, true)
  assert.equal(payload.context.packChars, 3820)
  assert.equal(payload.context.compactionCount, 2)
})
