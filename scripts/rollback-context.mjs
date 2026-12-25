#!/usr/bin/env node
/**
 * Restore the pre-migration state, space mirrors and preset.
 *
 *   node scripts/rollback-context.mjs --yes
 *
 * Keeps context-log.jsonl and the new code files; the old preset simply does
 * not load them. Does not delete backups or commit anything.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { MIGRATION_BACKUP_PREFIX } from '../lib/migrate.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_PRESET = path.resolve(HERE, '..', 'cordis.patch.yml')

async function latestBackup(backupRoot) {
  let entries
  try {
    entries = await fs.readdir(backupRoot, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
  const dirs = entries
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(MIGRATION_BACKUP_PREFIX))
    .map((entry) => path.join(backupRoot, entry.name))
  dirs.sort()
  return dirs.at(-1) ?? null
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

export async function runRollback(options) {
  const {
    dataDir,
    backupRoot = path.join(dataDir, '.backup'),
    backupDir = null,
    presetPath = DEFAULT_PRESET,
    yes = false,
    log = console.log,
  } = options
  if (!yes) {
    log(JSON.stringify({ ok: false, error: '需要 --yes 明确确认回滚' }))
    return { ok: false, error: 'confirmation-required' }
  }
  const chosen = backupDir ?? (await latestBackup(backupRoot))
  if (!chosen) {
    log(JSON.stringify({ ok: false, error: `没有找到 ${MIGRATION_BACKUP_PREFIX}* 备份` }))
    return { ok: false, error: 'backup-missing' }
  }
  const stateBackup = path.join(chosen, 'state.json')
  const stateText = await fs.readFile(stateBackup, 'utf8')
  const state = JSON.parse(stateText)
  await fs.copyFile(stateBackup, path.join(dataDir, 'state.json'))
  await copyDir(path.join(chosen, 'spaces'), path.join(dataDir, 'spaces'))
  const presetBackup = path.join(chosen, 'cordis.patch.yml.pre-context')
  let presetRestored = false
  try {
    await fs.copyFile(presetBackup, presetPath)
    presetRestored = true
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  const result = {
    ok: true,
    restored: {
      state: path.join(dataDir, 'state.json'),
      spaces: path.join(dataDir, 'spaces'),
      preset: presetRestored ? presetPath : null,
    },
    version: state.version,
    backupDir: chosen,
    restartRequired: true,
    message: '重启 DSH 后生效。context-log.jsonl 与新增代码文件保留。',
  }
  log(JSON.stringify(result, null, 2))
  return result
}

function parseArgs(argv) {
  const args = { yes: false }
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index]
    if (value === '--yes') args.yes = true
    else if (value === '--data-dir') args.dataDir = argv[++index]
    else if (value === '--backup') args.backupDir = argv[++index]
    else if (value === '--backup-root') args.backupRoot = argv[++index]
    else if (value === '--preset') args.presetPath = argv[++index]
  }
  return args
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const dataDir = args.dataDir
    ? path.resolve(args.dataDir)
    : path.resolve(
        process.env.DSH_HOME?.trim() || path.join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh'),
        'personal-bot',
      )
  const result = await runRollback({
    dataDir,
    backupRoot: args.backupRoot ? path.resolve(args.backupRoot) : undefined,
    backupDir: args.backupDir ? path.resolve(args.backupDir) : null,
    presetPath: args.presetPath ? path.resolve(args.presetPath) : DEFAULT_PRESET,
    yes: args.yes,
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
