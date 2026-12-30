import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { dataDir } from './storage.mjs'
import { getWorkspaceMemoryRevision, writeWorkspaceMemory } from './global-memory.mjs'
import {
  pruneWorkspaceSnapshots,
  removeWorkspaceSnapshot,
  restoreWorkspaceSnapshot,
} from './bot-reflection-snapshot.mjs'

const PAGE_SIZE = 8
const REPORT_ID = /^\d{13}-[a-f0-9-]{36}$/

export function digest(text) {
  return createHash('sha256').update(text).digest('hex')
}

export function invalidReflection(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode })
}

export function validateId(id) {
  if (typeof id !== 'string' || !REPORT_ID.test(id)) throw invalidReflection('无效的自省记录。')
  return id
}

export function reflectionDirectory(bot) {
  return path.join(dataDir, 'bot-reflections', digest(JSON.stringify([bot.id, bot.createdAt])))
}

export async function persistReflectionRecord(bot, report, dir = reflectionDirectory(bot)) {
  const file = path.join(dir, `${validateId(report.id)}.json`)
  await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  const tmp = `${file}.${randomUUID()}.tmp`
  try {
    await fs.writeFile(tmp, JSON.stringify(report), { flag: 'wx', mode: 0o600 })
    await fs.rename(tmp, file)
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => {})
  }
}

export async function readReport(bot, id) {
  const file = path.join(reflectionDirectory(bot), `${validateId(id)}.json`)
  const text = await fs.readFile(file, 'utf8').catch(error => {
    if (error.code === 'ENOENT') throw invalidReflection('找不到自省记录。', 404)
    throw error
  })
  const report = JSON.parse(text)
  if (report.id !== id) throw invalidReflection('自省记录不一致。', 409)
  const change = report.proposal
  if (change && ['applying', 'restoring'].includes(change.status)) {
    const current = await getWorkspaceMemoryRevision(bot.workspacePath)
    if (current === digest(change.after)) change.status = 'applied'
    else if (current === digest(change.before)) change.status = change.status === 'restoring' ? 'restored' : 'pending'
    else change.status = 'conflict'
  }
  if (report.snapshot?.status === 'restoring') {
    report.snapshot.status = 'conflict'
  }
  return report
}

export async function listReflectionReports(bot, cursor = null) {
  if (cursor !== null) validateId(cursor)
  const files = await fs.readdir(reflectionDirectory(bot)).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const ids = files.filter(name => name.endsWith('.json')).map(name => name.slice(0, -5))
    .filter(id => REPORT_ID.test(id) && (!cursor || id < cursor)).sort().reverse()
  const page = ids.slice(0, PAGE_SIZE)
  const reports = await Promise.all(page.map(id => readReport(bot, id)))
  return { reports, nextCursor: ids.length > page.length ? page.at(-1) : null }
}

/** 仅处理独立的顶层普通条目，不合并任务、代码块或带子项的列表。 */
export function mergeAdjacentMemory(text) {
  if (/```|~~~|<|\r(?!\n)/.test(text)) return text
  const lines = text.split(/(?<=\n)/)
  const plain = line => line.replace(/\r?\n$/, '')
  return lines.filter((line, index) => {
    const next = lines[index + 1]
    if (!next || plain(line) !== plain(next) || !/^[-*] (?!\[)\S/.test(line)) return true
    const following = lines[index + 2]
    return following !== undefined && !/^(?:[-*] |#|\s*$)/.test(following)
  }).join('')
}

/** 兼容重构前旧报告（仅记录 MEMORY.md 快照）的恢复逻辑。 */
async function commitLegacyMemoryRestore(bot, report, guard) {
  const change = report.proposal
  const original = change.status
  change.status = 'restoring'
  await persistReflectionRecord(bot, report)
  try {
    await writeWorkspaceMemory({ markdown: change.before }, bot.workspacePath, {
      expectedRevision: digest(change.after),
      beforeCommit: guard,
    })
  } catch (error) {
    change.status = error.errorCode === 'BOT_MEMORY_CONFLICT' ? 'conflict' : original
    await persistReflectionRecord(bot, report)
    throw error
  }
  change.status = 'restored'
  await persistReflectionRecord(bot, report)
}

export async function saveReflectionReport(bot, source, result, {
  depth,
  trigger,
  guard,
  run,
  snapshot = null,
  workspaceChanges = [],
  memoryChange = null,
}) {
  const changes = Array.isArray(workspaceChanges) ? workspaceChanges : []
  const hasChanges = changes.length > 0
  const proposal = memoryChange && memoryChange.before !== memoryChange.after
    ? { before: memoryChange.before, after: memoryChange.after, status: 'applied' }
    : null
  const snapshotMeta = snapshot && hasChanges
    ? { status: 'applied', fileCount: changes.length }
    : null

  const report = {
    id: run.id,
    createdAt: new Date().toISOString(),
    depth,
    trigger,
    summary: result.summary,
    findings: result.findings,
    scripts: source.scripts,
    limited: source.limited,
    proposal,
    suggestedNote: result.memorySuggestion ?? null,
    toolCalls: Number.isFinite(result.toolCalls) ? result.toolCalls : 0,
    actions: Array.isArray(result.actions) ? result.actions : [],
    workspaceChanges: changes,
    snapshot: snapshotMeta,
    ...(result.model ? { model: result.model } : {}),
    ...(Number.isFinite(result.durationMs) ? { durationMs: result.durationMs } : {}),
  }

  guard()
  run.advance('save')
  await persistReflectionRecord(bot, report)

  const dir = reflectionDirectory(bot)
  if (snapshot) {
    if (hasChanges) {
      await pruneWorkspaceSnapshots(dir)
    } else {
      await removeWorkspaceSnapshot(dir, run.id)
    }
  }
  return report
}

export async function restoreReflection(bot, id, guard) {
  const report = await readReport(bot, id)
  if (report.snapshot?.status === 'applied' && Array.isArray(report.workspaceChanges) && report.workspaceChanges.length > 0) {
    const prevSnapshotStatus = report.snapshot.status
    const prevProposalStatus = report.proposal?.status ?? null
    report.snapshot.status = 'restoring'
    if (report.proposal) report.proposal.status = 'restoring'
    await persistReflectionRecord(bot, report)
    try {
      await restoreWorkspaceSnapshot(bot, reflectionDirectory(bot), report.id, report.workspaceChanges, {
        guard,
        force: false,
      })
    } catch (error) {
      const nextStatus = error.errorCode === 'BOT_MEMORY_CONFLICT' ? 'conflict' : prevSnapshotStatus
      report.snapshot.status = nextStatus
      if (report.proposal) {
        report.proposal.status = error.errorCode === 'BOT_MEMORY_CONFLICT' ? 'conflict' : prevProposalStatus
      }
      await persistReflectionRecord(bot, report)
      throw error
    }
    report.snapshot.status = 'restored'
    if (report.proposal) report.proposal.status = 'restored'
    await persistReflectionRecord(bot, report)
    return
  }

  if (report.proposal?.status === 'applied') {
    guard()
    await commitLegacyMemoryRestore(bot, report, guard)
    return
  }

  throw invalidReflection('没有可恢复的自省快照。', 409)
}
