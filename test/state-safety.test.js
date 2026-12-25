import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  AUTO_BACKUP_LIMIT,
  MemoryStore,
  STATE_MARKER,
  latestStateBackup,
} from '../lib/store.js'

async function tempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-safety-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}

function addSpace(id) {
  return (state) => {
    state.spaces[id] = {
      id,
      name: id.toUpperCase(),
      status: 'active',
      brief: {},
      tasks: [],
      verifications: [],
      projects: [],
      revision: 0,
    }
    return id
  }
}

test('a fresh directory reads empty and the first write creates the marker', async (t) => {
  const dir = await tempDir(t)
  await fs.writeFile(path.join(dir, 'activation.json'), '{}\n', 'utf8')
  await fs.writeFile(path.join(dir, 'client.json'), '{"known":true}\n', 'utf8')
  const store = new MemoryStore(dir)
  const fresh = await store.read()
  assert.deepEqual(fresh.spaces, {})
  await assert.rejects(fs.access(path.join(dir, STATE_MARKER)), 'read-only fresh access must not create the marker')

  await store.mutate(addSpace('sp_a'))
  assert.equal(await fs.readFile(path.join(dir, STATE_MARKER), 'utf8').then(() => true), true)
  const reloaded = await store.read()
  assert.ok(reloaded.spaces.sp_a)
})

test('a missing state after any user data is refused, and mutate does not recreate it', async (t) => {
  const dir = await tempDir(t)
  const store = new MemoryStore(dir)
  await store.mutate(addSpace('sp_a'))
  await store.mutate(addSpace('sp_b'))
  const backup = await latestStateBackup(dir)
  assert.ok(backup, 'the second write leaves an auto backup')

  await fs.rm(path.join(dir, 'state.json'))
  await assert.rejects(
    () => store.read(),
    (error) => error?.code === 'STATE_MISSING' && Boolean(error.latestBackup),
  )
  await assert.rejects(() => store.mutate(addSpace('sp_c')), /STATE_MISSING/)
  await assert.rejects(fs.access(path.join(dir, 'state.json')), 'a refused read must not initialize empty state')
  const log = await fs.readFile(path.join(dir, 'state-errors.log'), 'utf8')
  assert.match(log, /STATE_MISSING/)
})

test('evidence of prior data without a marker is treated as a lost state', async (t) => {
  const dir = await tempDir(t)
  await fs.mkdir(path.join(dir, 'spaces'), { recursive: true })
  await fs.writeFile(path.join(dir, 'spaces', 'sp_old.md'), '# old\n', 'utf8')
  const store = new MemoryStore(dir)
  await assert.rejects(
    () => store.read(),
    (error) => error?.code === 'STATE_MISSING' && /spaces\/\*\.md/.test(error.message),
  )
})

test('a corrupt state is preserved and refused rather than replaced by empty state', async (t) => {
  const dir = await tempDir(t)
  await fs.writeFile(path.join(dir, 'state.json'), '{not json', 'utf8')
  const store = new MemoryStore(dir)
  await assert.rejects(
    () => store.read(),
    (error) => error?.code === 'STATE_CORRUPT' && /STATE_CORRUPT/.test(error.message),
  )
  assert.equal(await fs.readFile(path.join(dir, 'state.json'), 'utf8'), '{not json')
  const files = await fs.readdir(dir)
  assert.ok(files.some((name) => name.startsWith('state.json.corrupt-')))
})

test('every write backs up the previous state and keeps only the newest auto backups', async (t) => {
  const dir = await tempDir(t)
  const store = new MemoryStore(dir)
  await store.mutate(addSpace('sp_0'))
  await store.mutate(addSpace('sp_1'))
  const early = (await fs.readdir(path.join(dir, '.backup'))).filter((name) => name.startsWith('auto-'))
  const earlyStates = await Promise.all(
    early.map(async (name) => JSON.parse(await fs.readFile(path.join(dir, '.backup', name, 'state.json'), 'utf8'))),
  )
  assert.ok(
    earlyStates.some((state) => state.spaces.sp_0 && !state.spaces.sp_1),
    'the backup taken before the second write contains the pre-write state',
  )
  for (let index = 2; index <= AUTO_BACKUP_LIMIT + 2; index += 1) {
    await store.mutate(addSpace(`sp_${index}`))
  }
  const auto = (await fs.readdir(path.join(dir, '.backup'))).filter((name) => name.startsWith('auto-'))
  assert.equal(auto.length, AUTO_BACKUP_LIMIT)
})

test('a backup failure aborts the write and leaves state.json unchanged', async (t) => {
  const dir = await tempDir(t)
  const store = new MemoryStore(dir)
  await store.mutate(addSpace('sp_a'))
  const before = await fs.readFile(path.join(dir, 'state.json'), 'utf8')
  await fs.rm(path.join(dir, '.backup'), { recursive: true, force: true })
  await fs.writeFile(path.join(dir, '.backup'), 'blocked', 'utf8')

  await assert.rejects(
    () => store.mutate(addSpace('sp_b')),
    (error) => error?.code === 'STORE_BACKUP_FAILED',
  )
  assert.equal(await fs.readFile(path.join(dir, 'state.json'), 'utf8'), before)
  const log = await fs.readFile(path.join(dir, 'state-errors.log'), 'utf8')
  assert.match(log, /STORE_BACKUP_FAILED/)
})
