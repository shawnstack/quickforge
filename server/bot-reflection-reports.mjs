import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { dataDir } from './storage.mjs'
import { getWorkspaceMemoryRevision, writeWorkspaceMemory } from './global-memory.mjs'

const PAGE_SIZE = 8
const REPORT_ID = /^\d{13}-[a-f0-9-]{36}$/

export function digest(text) {
  return createHash('sha256').update(text).digest('hex')
}

export function invalidReflection(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode })
}

function validateId(id) {
  if (typeof id !== 'string' || !REPORT_ID.test(id)) throw invalidReflection('无效的自省记录。')
  return id
}

function directory(bot) {
  return path.join(dataDir, 'bot-reflections', digest(JSON.stringify([bot.id, bot.createdAt])))
}

async function persist(bot, report) {
  const dir = directory(bot)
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

async function readReport(bot, id) {
  const file = path.join(directory(bot), `${validateId(id)}.json`)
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
  return report
}

export async function listReflectionReports(bot, cursor = null) {
  if (cursor !== null) validateId(cursor)
  const files = await fs.readdir(directory(bot)).catch(error => {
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

function proposalFor(memory, suggestion, limited) {
  if (typeof memory !== 'string' || limited.includes('memory')) return null
  const merged = mergeAdjacentMemory(memory)
  if (merged !== memory) return { before: memory, after: merged, status: 'pending' }
  if (!suggestion) return null
  const newline = memory.includes('\r\n') ? '\r\n' : '\n'
  const after = `${memory}${memory.endsWith('\n') ? '' : newline}${newline}- ${suggestion}${newline}`
  if (Buffer.byteLength(after) > 16384) {
    limited.push('memory')
    return null
  }
  return { before: memory, after, status: 'pending' }
}

/** 先保存含原文的写入意图；若进程在两次落盘间中断，读取时按记忆版本识别实际结果。 */
async function commitChange(bot, report, restore, guard) {
  const change = report.proposal
  const original = change.status
  change.status = restore ? 'restoring' : 'applying'
  await persist(bot, report)
  try {
    await writeWorkspaceMemory({ markdown: restore ? change.before : change.after }, bot.workspacePath, {
      expectedRevision: digest(restore ? change.after : change.before),
      beforeCommit: guard,
    })
  } catch (error) {
    change.status = error.errorCode === 'BOT_MEMORY_CONFLICT' ? 'conflict' : original
    await persist(bot, report)
    throw error
  }
  change.status = restore ? 'restored' : 'applied'
  await persist(bot, report)
}

export async function saveReflectionReport(bot, source, result, { depth, trigger, guard }) {
  const limited = [...source.limited]
  const proposal = proposalFor(source.memory, result.memorySuggestion, limited)
  const report = {
    id: `${Date.now()}-${randomUUID()}`, createdAt: new Date().toISOString(), depth, trigger,
    summary: result.summary, findings: result.findings, scripts: source.scripts, limited, proposal,
    suggestedNote: result.memorySuggestion && !proposal?.after.includes(result.memorySuggestion) ? result.memorySuggestion : null,
  }
  if (proposal && await getWorkspaceMemoryRevision(bot.workspacePath) !== digest(proposal.before)) proposal.status = 'conflict'
  guard()
  if (bot.reflection.mode === 'safe' && proposal?.status === 'pending' && proposal.after === mergeAdjacentMemory(proposal.before)) {
    try {
      await commitChange(bot, report, false, guard)
    } catch (error) {
      if (error.errorCode !== 'BOT_MEMORY_CONFLICT') throw error
    }
  } else {
    await persist(bot, report)
  }
  return report
}

export async function decideReflection(bot, action, id, guard) {
  const report = await readReport(bot, id)
  const change = report.proposal
  if (change?.status !== (action === 'restore' ? 'applied' : 'pending')) throw invalidReflection('该建议已处理或失效。', 409)
  guard()
  if (action === 'dismiss') {
    change.status = 'dismissed'
    await persist(bot, report)
  } else if (action === 'restore' || action === 'apply') {
    await commitChange(bot, report, action === 'restore', guard)
  } else {
    throw invalidReflection('未知自省操作。')
  }
}
