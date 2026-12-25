import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { migrateScope, migrateStateV1ToV2, validateMigration } from '../lib/migrate.js'
import { runMigration } from '../scripts/migrate-context.mjs'
import { runRollback } from '../scripts/rollback-context.mjs'
import { v1State } from './helpers.js'

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'personal-bot-migrate-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  await fs.mkdir(path.join(dir, 'spaces'), { recursive: true })
  await fs.writeFile(path.join(dir, 'state.json'), JSON.stringify(v1State(), null, 2), 'utf8')
  await fs.writeFile(path.join(dir, 'spaces', 'sp_one.md'), '# 发布准备\n', 'utf8')
  const preset = path.join(dir, 'cordis.patch.yml')
  await fs.writeFile(preset, 'version: old\n', 'utf8')
  return { dir, preset }
}

test('scope migration maps every legacy form without guessing', () => {
  assert.deepEqual(migrateScope('all'), { type: 'global', id: null })
  assert.deepEqual(migrateScope('space:sp_1'), { type: 'space', id: 'sp_1' })
  assert.deepEqual(migrateScope('project:D:\\work\\app'), { type: 'project', id: 'D:\\work\\app' })
  assert.deepEqual(migrateScope('D:/work/app'), { type: 'project', id: 'D:/work/app' })
  assert.deepEqual(migrateScope('美术'), { type: 'label', id: '美术' })
})

test('the pure migration moves brief decisions/conventions into the ledger and validates', () => {
  const { state, stats } = migrateStateV1ToV2(v1State(), { now: '2026-12-10T00:00:00.000Z' })
  assert.equal(state.version, 2)
  assert.equal(stats.decisions, 1)
  assert.equal(stats.constraints, 1)
  const decision = state.ledger.find((entry) => entry.kind === 'decision' && entry.origin === 'migration')
  const constraint = state.ledger.find((entry) => entry.kind === 'constraint' && entry.text === '发布只对 official registry')
  assert.ok(decision)
  assert.deepEqual(decision.scope, { type: 'space', id: 'sp_one' })
  assert.equal(decision.sourceMessageId, null)
  assert.ok(constraint)
  assert.equal(state.ledgerRevision, state.ledger.length)
  const legacy = state.ledger.find((entry) => entry.id === 'lg_legacy01')
  assert.equal(legacy.legacyReplaces, '旧做法')
  assert.deepEqual(legacy.scope, { type: 'global', id: null })
  assert.equal(validateMigration(state).ok, true)
})

test('the CLI dry-run writes nothing, apply migrates, and a second apply is idempotent', async (t) => {
  const { dir, preset } = await fixture(t)
  const before = await fs.readFile(path.join(dir, 'state.json'), 'utf8')
  const dry = await runMigration({ dataDir: dir, apply: false, presetPath: preset, log: () => {} })
  assert.equal(dry.ok, true)
  assert.equal(dry.applied, false)
  assert.equal(await fs.readFile(path.join(dir, 'state.json'), 'utf8'), before)

  const applied = await runMigration({ dataDir: dir, apply: true, presetPath: preset, log: () => {} })
  assert.equal(applied.ok, true)
  assert.equal(applied.applied, true)
  assert.ok(applied.backupDir)
  const migrated = JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8'))
  assert.equal(migrated.version, 2)
  assert.ok(migrated.ledger.some((entry) => entry.kind === 'decision'))
  const mirror = await fs.readFile(path.join(dir, 'spaces', 'sp_one.md'), 'utf8')
  assert.match(mirror, /发布前必须确认/)
  assert.match(mirror, /发布只对 official registry/)

  const again = await runMigration({ dataDir: dir, apply: true, presetPath: preset, log: () => {} })
  assert.equal(again.alreadyMigrated, true)
  assert.equal(again.applied, false)
  const backupNames = await fs.readdir(path.join(dir, '.backup'))
  assert.equal(backupNames.length, 1, 'the second apply creates no second backup')
})

test('rollback restores the v1 state, space mirrors and preset', async (t) => {
  const { dir, preset } = await fixture(t)
  await runMigration({ dataDir: dir, apply: true, presetPath: preset, log: () => {} })
  await fs.writeFile(preset, 'version: migrated\n', 'utf8')
  const result = await runRollback({ dataDir: dir, presetPath: preset, yes: true, log: () => {} })
  assert.equal(result.ok, true)
  const restored = JSON.parse(await fs.readFile(path.join(dir, 'state.json'), 'utf8'))
  assert.equal(restored.version, 1)
  assert.equal(await fs.readFile(preset, 'utf8'), 'version: old\n')
  assert.equal(result.restartRequired, true)
  const refused = await runRollback({ dataDir: dir, presetPath: preset, yes: false, log: () => {} })
  assert.equal(refused.ok, false)
})
