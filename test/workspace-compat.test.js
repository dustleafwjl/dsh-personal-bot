import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { apply } from '../tools.js'
import { workspaceDirectory, workspaceIdOf } from '../lib/workspace-compat.js'

test('resolves a DSH 0.4 workspace directory through its default environment', () => {
  const calls = []
  const registry = {
    environments: {
      mainDirectory(id) {
        calls.push(id)
        return 'D:\\work\\current'
      },
    },
  }
  const workspace = {
    id: 'w-current',
    defaultEnvironmentId: 'env-current',
    title: 'Current',
    sessionIds: [],
  }
  assert.equal('path' in workspace, false)
  assert.equal(workspaceDirectory(registry, workspace), 'D:\\work\\current')
  assert.equal(workspaceIdOf(workspace), 'w-current')
  assert.deepEqual(calls, ['env-current'])
})

test('workspace directory falls back through environment resources and legacy views', () => {
  const resources = {
    environments: {
      get(id) {
        assert.equal(id, 'env-resource')
        return { resources: [{ kind: 'dir', path: '/srv/from-resource' }] }
      },
    },
  }
  assert.equal(
    workspaceDirectory(resources, { defaultEnvironmentId: 'env-resource' }),
    '/srv/from-resource',
  )
  assert.equal(
    workspaceDirectory(resources, { workspaceId: 'w-view', path: '/srv/legacy-view' }),
    '/srv/legacy-view',
  )
  assert.equal(workspaceIdOf({ workspaceId: 'w-view' }), 'w-view')
  assert.equal(workspaceDirectory(resources, { defaultEnvironmentId: 'missing' }), null)
  assert.equal(workspaceDirectory(undefined, {}), null)
})

test('all personal_bot tool parameter schemas stay inside the DSH 0.4 JSON Schema subset', async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-schema-040-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const tools = new Map()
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
    get() {
      return undefined
    },
  }
  apply(ctx, {})
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await fs.rm(home, { recursive: true, force: true })
  })
  const allowed = new Set(['type', 'description', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'oneOf', 'const'])
  const inspectNode = (node, where) => {
    assert.ok(node && typeof node === 'object', `${where} is a schema object`)
    for (const key of Object.keys(node)) {
      assert.ok(allowed.has(key), `${where} uses unsupported JSON Schema keyword ${key}`)
    }
    if (node.properties) {
      for (const [key, child] of Object.entries(node.properties)) inspectNode(child, `${where}.${key}`)
    }
    if (node.items) inspectNode(node.items, `${where}[]`)
    if (Array.isArray(node.oneOf)) node.oneOf.forEach((child, index) => inspectNode(child, `${where}.oneOf[${index}]`))
  }
  assert.equal(tools.size, 28)
  for (const [name, definition] of tools) {
    inspectNode(definition.parameters, `${name}.parameters`)
    assert.equal(definition.output.schema.type, 'object')
  }
})

test('DSH 0.4 workspace entities drive inventory, routing and visible session creation', async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-workspace-040-'))
  const project = path.join(home, 'project-040')
  await fs.mkdir(project, { recursive: true })
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  t.after(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await fs.rm(home, { recursive: true, force: true })
  })

  const tools = new Map()
  const prompts = []
  const creates = []
  const workspace = {
    id: 'w-040',
    title: '项目 040',
    defaultEnvironmentId: 'env-040',
    sessionIds: ['s-old', 's-new'],
  }
  const registry = {
    list: () => [workspace],
    environments: {
      mainDirectory(id) {
        assert.equal(id, 'env-040')
        return project
      },
    },
  }
  const services = {
    workspaceRegistry: registry,
    sessionQuery: {
      // DSH 0.4 SessionRecord/SessionHeader have no updatedAt: recency has to
      // come from the last event timestamp in readSurface().
      listSessions: async () => [
        { header: { id: 's-old', agentPreset: 'standard', cwd: project, createdAt: 100 }, live: false, persisted: true },
        { header: { id: 's-new', agentPreset: 'standard', cwd: project, createdAt: 200 }, live: false, persisted: true },
      ],
      readTitleSnapshots: async (ids) =>
        ids.map((sessionId) => ({
          sessionId,
          status: 'fulfilled',
          value: { title: { title: '主线会话' } },
        })),
      readSurface: async (sessionId) => ({
        session: { id: sessionId, cwd: project },
        events: [{ type: 'turn/end', time: sessionId === 's-new' ? 9000 : 1000 }],
      }),
      readSession: async () => ({ session: { cwd: project } }),
    },
    agents: { list: () => [] },
    sessionController: {
      async prompt(request) {
        prompts.push(request)
        return { accepted: true }
      },
      async create(request) {
        creates.push(request)
        return { sessionId: 's-created-040', agentPreset: request.agentPreset }
      },
    },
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
      return services[name]
    },
  }
  apply(ctx, {})
  const call = (name, args = {}, exec = {}) => tools.get(name).execute(args, exec)
  const exec = { agent: { session: { id: 'coordinator-040' } } }

  const inventory = await call('personal_bot_dsh_inventory')
  assert.match(inventory.text, /项目 040/)
  assert.ok(inventory.text.includes(project), 'inventory renders the environment main directory')
  assert.match(inventory.text, /主线会话/)

  const routed = await call(
    'personal_bot_ask_project',
    { project, question: '现在怎么样？' },
    exec,
  )
  assert.equal(routed.found, true)
  assert.ok(routed.text.includes(project), 'routing output uses the environment main directory')
  assert.equal(prompts[0].sessionId, 's-new', 'activity ordering uses surface event time, not a nonexistent updatedAt')

  const created = await call(
    'personal_bot_create_session',
    { project, task: '完成 0.4 升级回归' },
    exec,
  )
  assert.equal(created.created, true)
  assert.equal(created.taskSent, true)
  assert.deepEqual(creates, [{ workspaceId: 'w-040', agentPreset: 'standard' }])
  assert.equal(prompts.at(-1).sessionId, 's-created-040')
  assert.match(created.text, new RegExp(project.replaceAll('\\', '\\\\')))
})
