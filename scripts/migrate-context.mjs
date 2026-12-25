#!/usr/bin/env node
/**
 * One-time v1 → v2 context migration.
 *
 *   node scripts/migrate-context.mjs --dry-run
 *   node scripts/migrate-context.mjs --apply
 *
 * Backs up state.json, spaces/*.md and the preset before writing. The write is
 * transactional (temp file + parse check + rename) and the migration is
 * idempotent: a v2 state exits without writing.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { hashText } from '../lib/store.js'
import { formatBriefMarkdown } from '../lib/store.js'
import { MIGRATION_BACKUP_PREFIX, migrateStateV1ToV2, validateMigration } from '../lib/migrate.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_PRESET = path.resolve(HERE, '..', 'cordis.patch.yml')

function stamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

async function copyDir(from, to) {
  let entries
  try {
    entries = await fs.readdir(from, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return
    throw error
  }
  await fs.mkdir(to, { recursive: true })
  for (const entry of entries) {
    const source = path.join(from, entry.name)
    const target = path.join(to, entry.name)
    if (entry.isDirectory()) await copyDir(source, target)
    else await fs.copyFile(source, target)
  }
}

/**
 * @param {object} options
 * @param {string} options.dataDir directory containing state.json
 * @param {boolean} options.apply write the migration
 * @param {string} [options.presetPath]
 * @param {string} [options.backupRoot]
 * @param {Date} [options.now]
 */
export async function runMigration(options) {
  const {
    dataDir,
    apply = false,
    presetPath = DEFAULT_PRESET,
    backupRoot = path.join(dataDir, '.backup'),
    now = new Date(),
    log = console.log,
  } = options
  const statePath = path.join(dataDir, 'state.json')
  const rawText = await fs.readFile(statePath, 'utf8')
  const raw = JSON.parse(rawText)
  if (Number(raw.version) >= 2) {
    log(JSON.stringify({ ok: true, alreadyMigrated: true, version: raw.version }))
    return { ok: true, alreadyMigrated: true, applied: false }
  }
  const { state, stats } = migrateStateV1ToV2(raw, { now: now.toISOString() })
  const validation = validateMigration(state)
  if (!validation.ok) {
    log(JSON.stringify({ ok: false, phase: 'pre-validate', errors: validation.errors }))
    return { ok: false, errors: validation.errors }
  }
  const result = {
    ok: true,
    alreadyMigrated: false,
    applied: false,
    stats,
    backupDir: null,
    statePath,
  }
  if (!apply) {
    log(JSON.stringify({ ...result, dryRun: true }, null, 2))
    return result
  }

  const backupDir = path.join(backupRoot, `${MIGRATION_BACKUP_PREFIX}${stamp(now)}`)
  await fs.mkdir(backupDir, { recursive: true })
  await fs.copyFile(statePath, path.join(backupDir, 'state.json'))
  await copyDir(path.join(dataDir, 'spaces'), path.join(backupDir, 'spaces'))
  try {
    await fs.copyFile(presetPath, path.join(backupDir, 'cordis.patch.yml.pre-context'))
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  await fs.writeFile(
    path.join(backupDir, 'meta.json'),
    `${JSON.stringify({ createdAt: now.toISOString(), dataDir, presetPath, stats }, null, 2)}\n`,
    'utf8',
  )
  result.backupDir = backupDir

  try {
    await fs.mkdir(path.join(dataDir, 'spaces'), { recursive: true })
    for (const space of Object.values(state.spaces ?? {})) {
      const markdown = formatBriefMarkdown(space)
      await fs.writeFile(path.join(dataDir, 'spaces', `${space.id}.md`), markdown, 'utf8')
      space.briefHash = hashText(markdown)
    }
    const tmp = `${statePath}.${process.pid}.migration.tmp`
    await fs.writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
    JSON.parse(await fs.readFile(tmp, 'utf8'))
    await fs.rename(tmp, statePath)
    const written = JSON.parse(await fs.readFile(statePath, 'utf8'))
    const post = validateMigration(written)
    if (!post.ok) throw new Error(`迁移后校验失败：${post.errors.join('；')}`)
    result.applied = true
    result.validation = { ok: true, spaces: Object.keys(written.spaces ?? {}).length }
    log(JSON.stringify(result, null, 2))
    return result
  } catch (error) {
    // Restore the backup on any failure after the backup exists.
    try {
      await fs.copyFile(path.join(backupDir, 'state.json'), statePath)
      await copyDir(path.join(backupDir, 'spaces'), path.join(dataDir, 'spaces'))
    } catch {
      /* the original error is more useful */
    }
    log(JSON.stringify({ ok: false, error: String(error?.message ?? error), restored: true, backupDir }))
    return { ok: false, error: String(error?.message ?? error), backupDir }
  }
}

function parseArgs(argv) {
  const args = { apply: false, dryRun: false }
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index]
    if (value === '--apply') args.apply = true
    else if (value === '--dry-run') args.dryRun = true
    else if (value === '--data-dir') args.dataDir = argv[++index]
    else if (value === '--preset') args.presetPath = argv[++index]
    else if (value === '--backup-root') args.backupRoot = argv[++index]
  }
  if (!args.apply && !args.dryRun) args.dryRun = true
  return args
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const dataDir = args.dataDir ? path.resolve(args.dataDir) : path.resolve(process.env.DSH_HOME?.trim() || path.join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh'), 'personal-bot')
  const result = await runMigration({
    dataDir,
    apply: args.apply,
    presetPath: args.presetPath ? path.resolve(args.presetPath) : DEFAULT_PRESET,
    backupRoot: args.backupRoot ? path.resolve(args.backupRoot) : undefined,
  })
  if (!result.ok) process.exitCode = 1
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  main().catch((error) => {
    console.error(String(error?.stack ?? error))
    process.exitCode = 1
  })
}
