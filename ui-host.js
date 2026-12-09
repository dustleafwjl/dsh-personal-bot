/**
 * Global Host half of the Personal Bot page.
 *
 * Serves one read-only JSON snapshot for the Web page in the left sidebar.
 * It reads `state.json` from disk on every request so the page reflects writes
 * made by the coordinator tools, and it never mutates memory itself.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { dataRoot, normalizeState } from './lib/store.js'
import { installNotifications } from './lib/notifications.js'

export const name = 'personal-bot-ui'
export const inject = ['webServer']

const PREFIX = '/plugins/dsh-personal-bot'

/** Same-origin guard: absent Origin (local tools) is accepted. */
function trusted(req) {
  const origin = req.headers.origin
  if (typeof origin !== 'string' || origin.length === 0) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

/** Strip mirror bookkeeping; the page only renders model memory. */
function publicSpace(space) {
  const { briefHash, rejectedEditHash, rejectedEditBackup, ...rest } = space
  return rest
}

function publicSnapshot(state) {
  const spaces = Object.values(state.spaces ?? {})
    .map(publicSpace)
    .sort((a, b) => {
      const active = Number((b.status ?? 'active') === 'active') - Number((a.status ?? 'active') === 'active')
      if (active !== 0) return active
      return String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''))
    })
  const ledger = [...(state.ledger ?? [])].sort((a, b) =>
    String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')),
  )
  return { spaces, ledger }
}

async function readState() {
  const directory = dataRoot()
  const file = path.join(directory, 'state.json')
  let raw
  try {
    raw = await fs.readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { directory, state: normalizeState({}), missing: true }
    }
    throw error
  }
  return { directory, state: normalizeState(JSON.parse(raw)), missing: false }
}

export function apply(ctx) {
  installNotifications(ctx)
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: PREFIX,
        handler: async (req, res) => {
          try {
            if (!trusted(req)) {
              sendJson(res, 403, { ok: false, error: 'forbidden origin' })
              return
            }
            let route = '/'
            try {
              route = new URL(req.url ?? '/', 'http://dsh.internal').pathname.slice(PREFIX.length)
            } catch {
              route = '/'
            }
            if (route === '/client-action' && req.method === 'POST') {
              const directory = dataRoot()
              const chunks = []
              let size = 0
              for await (const chunk of req) {
                chunks.push(chunk)
                size += chunk.length
                if (size > 16 * 1024) break
              }
              let payload = null
              try {
                payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
              } catch {
                payload = { action: 'unknown', ok: false, detail: 'invalid JSON body' }
              }
              await fs.mkdir(directory, { recursive: true })
              await fs.writeFile(
                path.join(directory, 'client-action.json'),
                `${JSON.stringify({ ...payload, receivedAt: new Date().toISOString() }, null, 2)}\n`,
                'utf8',
              )
              res.writeHead(204, { 'Cache-Control': 'no-store' })
              res.end()
              return
            }
            if (route === '/client-loaded' && req.method === 'POST') {
              const directory = dataRoot()
              await fs.mkdir(directory, { recursive: true })
              await fs.writeFile(
                path.join(directory, 'client.json'),
                `${JSON.stringify({ loadedAt: new Date().toISOString() }, null, 2)}\n`,
                'utf8',
              )
              res.writeHead(204, { 'Cache-Control': 'no-store' })
              res.end()
              return
            }
            if (route === '/client-status' && (req.method === 'GET' || req.method === 'HEAD')) {
              const clientModules = ctx.get?.('clientModules')
              const clientPath = clientModules?.clientPath?.('dsh-personal-bot') ?? null
              let marker = null
              try {
                marker = JSON.parse(await fs.readFile(path.join(dataRoot(), 'client.json'), 'utf8'))
              } catch {
                marker = null
              }
              sendJson(res, 200, { ok: true, known: clientPath !== null, clientPath, marker })
              return
            }
            if (req.method !== 'GET' && req.method !== 'HEAD') {
              sendJson(res, 405, { ok: false, error: 'GET only' })
              return
            }
            if (route !== '/state' && route !== '/state/') {
              sendJson(res, 404, { ok: false, error: `unknown route ${route}` })
              return
            }
            const { directory, state, missing } = await readState()
            const { spaces, ledger } = publicSnapshot(state)
            const payload = {
              ok: true,
              generatedAt: new Date().toISOString(),
              dataDir: directory,
              missing,
              recovered: state.recovered ?? null,
              spaces,
              ledger,
            }
            if (req.method === 'HEAD') {
              res.writeHead(200, { 'Cache-Control': 'no-store' })
              res.end()
              return
            }
            sendJson(res, 200, payload)
          } catch (error) {
            try {
              sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
            } catch {
              /* response already settled */
            }
          }
        },
      }),
    'personal-bot-ui: state route',
  )
}
