import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { agentEvents } from './agent-manager.mjs'
import { digest, invalidReflection, persistReflectionRecord, readReport, reflectionDirectory, validateId } from './bot-reflection-reports.mjs'
import { logger } from './utils/logger.mjs'

const active = new Map()
const PAGE_SIZE = 32

function directory(bot) {
  return path.join(reflectionDirectory(bot), 'timeline', digest(bot.sessionId))
}

function publish(event) {
  if (!event.sessionId) return
  try {
    agentEvents.emit('agent_event', {
      type: 'bot_reflection_progress', botId: event.botId, sessionId: event.sessionId, reflection: event,
    })
  } catch {
    logger.warn('Bot reflection progress delivery failed', { botId: event.botId })
  }
}

/** The timeline stores only display facts, never model input, memory snapshots or assistant turns. */
export function beginReflectionRun(bot, depth, trigger) {
  const now = Date.now()
  let event = {
    id: `${now}-${randomUUID()}`, botId: bot.id, sessionId: bot.sessionId,
    startedAt: new Date(now).toISOString(), endedAt: null, depth, trigger,
    stage: 'collect', status: 'running', revision: 1,
  }
  function advance(stage, facts = {}) {
    event = { ...event, ...facts, stage, revision: event.revision + 1 }
    active.set(bot.id, event)
    publish(event)
  }
  active.set(bot.id, event)
  publish(event)
  return {
    id: event.id,
    advance,
    async finish(status, facts = {}) {
      event = { ...event, ...facts, status, endedAt: new Date().toISOString(), revision: event.revision + 1 }
      try {
        if (bot.sessionId) await persistReflectionRecord(bot, event, directory(bot))
      } catch {
        logger.warn('Bot reflection timeline save failed', { botId: bot.id })
      } finally {
        active.delete(bot.id)
        publish(event)
      }
    },
  }
}

async function readEvent(bot, id) {
  const file = path.join(directory(bot), `${validateId(id)}.json`)
  const event = JSON.parse(await fs.readFile(file, 'utf8'))
  if (event.id !== id || event.botId !== bot.id || event.sessionId !== bot.sessionId) throw invalidReflection('自省记录不匹配。', 409)
  return event
}

export async function markReflectionRestored(bot, id) {
  if (!bot.sessionId) return
  const event = await readEvent(bot, id).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  if (!event) return
  const restored = { ...event, restored: true, revision: event.revision + 1 }
  await persistReflectionRecord(bot, restored, directory(bot))
  publish(restored)
}

export async function readTimeline(bot, sessionId, cursor = null, runId = null) {
  if (!sessionId || sessionId !== bot.sessionId || !sessionId.startsWith(`bot-${bot.id}-`)) throw invalidReflection('找不到对应的 Bot 会话。', 404)
  if (runId !== null) {
    const event = await readEvent(bot, runId).catch(error => {
      if (error.code === 'ENOENT') throw invalidReflection('找不到本次自省。', 404)
      throw error
    })
    if (event.status !== 'done') throw invalidReflection('本次没有已完成的报告。', 404)
    const report = await readReport(bot, runId)
    const duplicates = report.scripts.filter(item => item.duplicateOf).map(({ path, duplicateOf }) => ({ path, duplicateOf }))
    const changedFiles = Array.isArray(report.workspaceChanges)
      ? report.workspaceChanges.map(({ path: filePath, action, addedLines, removedLines }) => ({
        path: filePath,
        action,
        addedLines: Number.isFinite(addedLines) ? addedLines : 0,
        removedLines: Number.isFinite(removedLines) ? removedLines : 0,
      }))
      : []
    const removedLines = []
    if (event.mergedCount && report.proposal) {
      const before = report.proposal.before.split(/\r?\n/)
      const after = report.proposal.after.split(/\r?\n/)
      let next = 0
      for (const [index, line] of before.entries()) {
        if (after[next] === line) next++
        else removedLines.push(index + 1)
      }
    }
    return { duplicates, removedLines, changedFiles }
  }
  if (cursor !== null) validateId(cursor)
  const live = active.get(bot.id)
  const files = await fs.readdir(directory(bot)).catch(error => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const ids = files.filter(name => name.endsWith('.json')).map(name => name.slice(0, -5))
    .filter(id => !cursor || id < cursor).sort().reverse()
  const page = ids.slice(0, PAGE_SIZE)
  const events = await Promise.all(page.map(id => readEvent(bot, id)))
  const current = active.get(bot.id) ?? live
  if (!cursor && current?.sessionId === sessionId && !events.some(item => item.id === current.id)) events.unshift(current)
  return { events, nextCursor: ids.length > page.length ? page.at(-1) : null }
}
