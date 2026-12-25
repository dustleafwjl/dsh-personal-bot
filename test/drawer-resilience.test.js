import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

/**
 * Logic-level coverage for the Workbench resilience rules:
 * - one drawer-level data state (loading / error / stale / ready);
 * - host compatibility and retry classification;
 * - request timeout releases the busy flag.
 *
 * The full drawer is React/hook-driven and the existing client harness does
 * not render hooks, so these tests exercise the same pure helpers the drawer
 * uses at its boundaries.
 */
function loadClientHelpers() {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let registered
  const previousWindow = globalThis.window
  globalThis.window = {
    __ModuleLoader__: {
      load(definition) {
        registered = definition
      },
    },
  }
  const run = new Function('require', source)
  run((id) => {
    if (id === 'react') return { createElement() {} }
    throw new Error(`unexpected client import: ${id}`)
  })
  assert.ok(registered?.factory, 'client registers a module factory')
  const client = registered.factory((id) => {
    if (id === 'react') return { createElement() {} }
    throw new Error(`unexpected client import: ${id}`)
  })
  assert.ok(client?.testing, 'client exposes its resilience helpers for tests')
  return {
    helpers: client.testing,
    restore() {
      if (previousWindow === undefined) delete globalThis.window
      else globalThis.window = previousWindow
    },
  }
}

test('drawer data state separates loading, error, stale and ready', (t) => {
  const { helpers, restore } = loadClientHelpers()
  t.after(restore)
  assert.equal(helpers.deriveDataState({ data: null, loading: true, error: null }), 'loading')
  assert.equal(helpers.deriveDataState({ data: null, loading: false, error: 'HTTP 500' }), 'error')
  assert.equal(
    helpers.deriveDataState({ data: { spaces: [] }, loading: false, error: 'HTTP 500' }),
    'stale',
  )
  assert.equal(
    helpers.deriveDataState({ data: { spaces: [] }, loading: false, error: null }),
    'ready',
  )
})

test('host handshake accepts newer compatible hosts and classifies failures', (t) => {
  const { helpers, restore } = loadClientHelpers()
  t.after(restore)
  const capabilities = helpers.REQUIRED_HOST_CAPABILITIES

  assert.equal(helpers.resolveHostStatus({ ok: true, apiVersion: 3, capabilities }), 'ready')
  assert.equal(
    helpers.resolveHostStatus({ ok: true, apiVersion: 4, capabilities }),
    'ready',
    'newer API versions are accepted when the required capability set is present',
  )
  assert.equal(
    helpers.resolveHostStatus({ ok: true, apiVersion: 2, capabilities }),
    'outdated',
  )
  assert.equal(
    helpers.resolveHostStatus({ ok: true, apiVersion: 3, capabilities: ['state'] }),
    'outdated',
  )
  assert.equal(helpers.resolveHostStatus({ ok: false }), 'outdated')

  assert.equal(helpers.classifyHostFailure(404), 'outdated')
  assert.equal(helpers.classifyHostFailure(405), 'outdated')
  assert.equal(helpers.classifyHostFailure(0), 'unreachable')
  assert.equal(helpers.classifyHostFailure(500), 'unreachable')
  assert.equal(helpers.classifyHostFailure(403), 'unreachable')

  assert.deepEqual(
    [0, 1, 2, 3, 4].map((attempt) => helpers.nextHostRetryDelay(attempt)),
    [2000, 5000, 15000, 15000, 15000],
  )
  assert.equal(helpers.isWriteRouteMissing({ status: 405 }, null), true)
  assert.equal(helpers.isWriteRouteMissing({ status: 400 }, { error: 'GET only' }), true)
  assert.equal(
    helpers.isWriteRouteMissing({ status: 404 }, { error: 'unknown route /decisions' }),
    true,
  )
  assert.equal(
    helpers.isWriteRouteMissing({ status: 404 }, { error: 'DECISION_NOT_FOUND: candidate gone' }),
    false,
    'a domain 404 is not a version mismatch',
  )
  assert.equal(helpers.isWriteRouteMissing({ status: 500 }, null), false)
})

test('request timeout rejects with a readable code and releases busy', async (t) => {
  const { helpers, restore } = loadClientHelpers()
  const previousFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = previousFetch
    restore()
  })
  globalThis.fetch = () => new Promise(() => {})

  const busyCalls = []
  await assert.rejects(
    helpers.runWithBusy(
      (value) => busyCalls.push(value),
      () => helpers.fetchWithTimeout('/slow', {}, 20),
    ),
    (error) => error?.code === helpers.REQUEST_TIMEOUT_CODE,
  )
  assert.deepEqual(busyCalls, [true, false], 'busy is set and cleared even when the request times out')
  assert.equal(
    helpers.requestErrorMessage({ code: helpers.REQUEST_TIMEOUT_CODE }, (key) => key),
    'requestTimeout',
  )
})

test('internal error codes are mapped to user-facing copy', (t) => {
  const { helpers, restore } = loadClientHelpers()
  t.after(restore)
  const t9 = (key) => key
  assert.equal(helpers.humanizeError({ code: 'DECISION_NOT_FOUND' }, t9), 'errorStale')
  assert.equal(helpers.humanizeError({ code: 'DECISION_TEXT_INVALID' }, t9), 'errorInvalid')
  assert.equal(helpers.humanizeError({ code: 'STORE_BACKUP_FAILED' }, t9), 'errorBackupFailed')
  assert.equal(helpers.humanizeError({ message: 'GET only' }, t9), 'hostOutdated')
  assert.equal(helpers.humanizeError({ status: 500 }, t9), 'errorServer')
  assert.equal(helpers.humanizeError({}, t9), 'errorRequest')
  assert.equal(helpers.originLabel('assistant', t9), 'originAssistant')
  assert.equal(helpers.originLabel('user-edit', t9), 'originUserEdit')
  assert.equal(helpers.originLabel('unknown-origin', t9), 'originUnknown')
})

test('missing context percent shows an em dash, while a real zero shows 0%', (t) => {
  const { helpers, restore } = loadClientHelpers()
  t.after(restore)
  assert.equal(helpers.contextPercentLabel(null), '—')
  assert.equal(helpers.contextPercentLabel(undefined), '—')
  assert.equal(helpers.contextPercentLabel(''), '—')
  assert.equal(helpers.contextPercentLabel('not-a-number'), '—')
  assert.equal(helpers.contextPercentLabel(0), '0%')
  assert.equal(helpers.contextPercentLabel('0'), '0%')
  assert.equal(helpers.contextPercentLabel(3.4), '3%')
  assert.equal(helpers.readContextPercent(null), null)
  assert.equal(helpers.readContextPercent(0), 0)
})
