import { sendJson, readJsonBody, decodeSegment } from '../utils/response.mjs'
import { logger } from '../utils/logger.mjs'
import { createHash } from 'node:crypto'
import { withReflection } from '../bot-reflection-activity.mjs'
import {
  destroyAgent,
  getSessionStatus,
  isSessionFileRollbackBusy,
  updateSessionAccessMode,
  updateSessionModel,
  updateSessionThinkingLevel,
  updateSessionTitle,
} from '../agent-manager.mjs'
import { ensureBotSession } from '../bot-session.mjs'
import {
  BOT_STORE,
  DEFAULT_MASCOT,
  appendBotInbox,
  ensureBotProject,
  ensureBotWorkspace,
  listBotRecords,
  nextHeartbeatAt,
  normalizeBotName,
  normalizeBotRecord,
  normalizeMascot,
  patchBotRecord,
  readBotHeartbeatTemplate,
  readBotMemoryVersion,
  removeBotRecord,
  reorderBotRecords,
  requireBotRecord,
  resetBotHeartbeatTemplate,
  saveBotRecord,
  writeBotHeartbeatTemplate,
  writeBotMemory,
} from '../bots.mjs'
import { atomicProjectConfigUpdate } from '../storage.mjs'
import { readSessionStateRecord } from '../session-state-service.mjs'
import { runBotHeartbeat } from '../bot-runner.mjs'
import { openPathInFileManager } from '../utils/platform.mjs'

function requestError(message, statusCode = 400, errorCode = null) {
  const error = new Error(message)
  error.statusCode = statusCode
  if (errorCode) error.errorCode = errorCode
  return error
}

function publicBot(bot) {
  return {
    id: bot.id,
    name: bot.name,
    workspacePath: bot.workspacePath,
    memoryFile: bot.memoryFile,
    projectId: bot.projectId,
    managedProjectIds: bot.managedProjectIds ?? [],
    sessionId: bot.sessionId,
    model: bot.model ?? null,
    modelRef: bot.modelRef ?? null,
    thinkingLevel: bot.thinkingLevel,
    accessMode: bot.accessMode,
    sortOrder: bot.sortOrder ?? null,
    heartbeat: bot.heartbeat,
    mascot: normalizeMascot(bot.mascot ?? DEFAULT_MASCOT),
    createdAt: bot.createdAt,
    updatedAt: bot.updatedAt,
  }
}

/**
 * 列表出口的「现状」口径：心跳关着的 bot 没有清错路径（错误要等下一跳真醒成功才清，
 * 而关着就永远不醒），它的 lastError 是历史不是现状，不该再当报警发给界面。
 * 存量记录里这类旧错误不少（开关是后来才加清错的），在出口统一挡掉，落盘的记录不动。
 * 代价：读列表的一方（工作台抽屉的「最近错误」）对这类 bot 会看到空值；
 * bot 设置抽屉读的是单个 bot 接口（publicBot 原样带出），原文仍可在那里查。
 */
export function presentHeartbeat(heartbeat) {
  if (!heartbeat || heartbeat.enabled !== false || !heartbeat.lastError) return heartbeat
  return { ...heartbeat, lastError: null }
}

/** 会话不在内存时（重启 / 空闲回收），从持久化 metadata 取最后活动时间。 */
function storedLastModified(sessionId) {
  if (!sessionId) return null
  try {
    const lastModified = readSessionStateRecord(sessionId)?.metadata?.lastModified
    return typeof lastModified === 'string' ? lastModified : null
  } catch {
    return null
  }
}

async function buildBotList() {
  const bots = await listBotRecords()
  return bots.map((bot) => {
    const session = bot.sessionId ? getSessionStatus(bot.sessionId) : null
    return {
      ...publicBot(bot),
      heartbeat: presentHeartbeat(bot.heartbeat),
      busy: bot.sessionId ? isSessionFileRollbackBusy(bot.sessionId) : false,
      status: session?.status ?? 'idle',
      lastActivityAt: session?.lastModified ?? storedLastModified(bot.sessionId),
    }
  })
}

async function createBot(body) {
  const name = normalizeBotName(body?.name)
  const existing = await listBotRecords()
  if (existing.some((bot) => bot.name === name)) {
    throw requestError('A bot with this name already exists', 409, 'BOT_NAME_TAKEN')
  }

  const requestedHeartbeat = body?.heartbeat && typeof body.heartbeat === 'object' ? body.heartbeat : {}
  const heartbeatEnabled = requestedHeartbeat.enabled === undefined ? true : requestedHeartbeat.enabled === true
  let bot = normalizeBotRecord({
    name,
    thinkingLevel: body?.thinkingLevel ?? 'xhigh',
    accessMode: body?.accessMode ?? 'full-access',
    modelRef: body?.modelRef ?? null,
    model: body?.model ?? null,
    mascot: body?.mascot,
    sortOrder: existing.length,
    heartbeat: {
      enabled: heartbeatEnabled,
      alwaysWake: requestedHeartbeat.alwaysWake === true,
      ...(requestedHeartbeat.intervalMinutes !== undefined
        ? { intervalMinutes: requestedHeartbeat.intervalMinutes }
        : {}),
    },
  })
  bot = normalizeBotRecord({
    ...bot,
    heartbeat: {
      ...bot.heartbeat,
      nextRunAt: bot.heartbeat.enabled ? nextHeartbeatAt(bot) : null,
    },
  }, bot)

  await ensureBotWorkspace(bot, { goal: typeof body?.goal === 'string' ? body.goal : '' })
  const { project } = await ensureBotProject({ name, workspacePath: bot.workspacePath })
  bot = { ...bot, projectId: project.id }
  bot = await saveBotRecord(bot)

  try {
    bot = await ensureBotSession(bot)
  } catch (error) {
    logger.warn(`Bot ${bot.name} created without a session yet:`, error)
  }

  return bot
}

async function deleteBotProject(projectId) {
  if (!projectId) return
  try {
    await atomicProjectConfigUpdate((config) => {
      config.projects = config.projects.filter((project) => project.id !== projectId)
      if (config.activeProjectId === projectId) config.activeProjectId = config.projects[0]?.id ?? null
      return config
    })
  } catch (error) {
    logger.warn('Failed to remove bot project registration:', error)
  }
}

// 打开系统文件管理器是本机动作：局域网/远端调用会把窗口开到主人桌面上。
// 与 project.mjs 的 open-in-explorer 同一条边界——路由文件各守一次，守卫就地写小。
function assertLocalExternalAction(context) {
  if (context?.isLocalRequest === true) return
  const error = new Error('Opening applications is only allowed from this computer')
  error.statusCode = 403
  throw error
}

export async function handleBotsApi(req, res, url, context = {}) {
  const parts = url.pathname.split('/').filter(Boolean) // ['api','bots',...]
  const [, , rawId, rawSub] = parts
  const botId = rawId ? decodeSegment(rawId) : null
  const sub = rawSub ? decodeSegment(rawSub) : null

  if (rawId === 'reorder' && !sub) {
    if (req.method !== 'PUT') throw requestError('Method not allowed', 405)
    const body = await readJsonBody(req)
    const bots = await reorderBotRecords(body?.orderedIds)
    if (!bots) throw requestError('orderedIds must be an array of bot ids')
    sendJson(res, 200, { bots: bots.map((bot) => publicBot(bot)) })
    return
  }

  if (!botId) {
    if (req.method === 'GET') {
      sendJson(res, 200, { bots: await buildBotList() })
      return
    }
    if (req.method === 'POST') {
      const body = await readJsonBody(req)
      const bot = await createBot(body || {})
      logger.info(`Created bot ${bot.name} (${bot.id})`, { workspace: bot.workspacePath })
      sendJson(res, 201, { bot: publicBot(bot) })
      return
    }
    throw requestError('Method not allowed', 405)
  }

  if (!sub) {
    if (req.method === 'GET') {
      const bot = await requireBotRecord(botId)
      sendJson(res, 200, {
        bot: publicBot(bot),
        busy: bot.sessionId ? isSessionFileRollbackBusy(bot.sessionId) : false,
        status: bot.sessionId ? (getSessionStatus(bot.sessionId)?.status ?? 'idle') : 'idle',
      })
      return
    }

    if (req.method === 'PATCH' || req.method === 'PUT') {
      const existing = await requireBotRecord(botId)
      const body = await readJsonBody(req)
      const basePatch = {}
      if (body?.name !== undefined && body.name !== existing.name) {
        const name = normalizeBotName(body.name)
        const others = await listBotRecords()
        if (others.some((bot) => bot.id !== botId && bot.name === name)) {
          throw requestError('A bot with this name already exists', 409, 'BOT_NAME_TAKEN')
        }
        basePatch.name = name
      }
      if (body?.thinkingLevel !== undefined) basePatch.thinkingLevel = body.thinkingLevel
      if (body?.modelRef !== undefined) basePatch.modelRef = body.modelRef
      if (body?.model !== undefined) basePatch.model = body.model
      if (body?.accessMode !== undefined) basePatch.accessMode = body.accessMode
      if (body?.mascot !== undefined) basePatch.mascot = body.mascot

      const bot = await patchBotRecord(botId, (current) => {
        const nextPatch = { ...basePatch }
        if (body?.heartbeat !== undefined) {
          const nextHeartbeat = { ...current.heartbeat, ...(body.heartbeat || {}) }
          if (nextHeartbeat.intervalMinutes !== current.heartbeat.intervalMinutes
            || (nextHeartbeat.enabled && !current.heartbeat.enabled)) {
            nextHeartbeat.nextRunAt = nextHeartbeatAt(
              { heartbeat: { ...current.heartbeat, intervalMinutes: nextHeartbeat.intervalMinutes } },
            )
          }
          if (!nextHeartbeat.enabled) nextHeartbeat.nextRunAt = null
          if (nextHeartbeat.enabled && !nextHeartbeat.nextRunAt) {
            nextHeartbeat.nextRunAt = nextHeartbeatAt({ heartbeat: nextHeartbeat })
          }
          if (nextHeartbeat.enabled !== current.heartbeat.enabled) {
            nextHeartbeat.lastError = null
            nextHeartbeat.lastIdleReason = null
            nextHeartbeat.consecutiveFailures = 0
          }
          nextPatch.heartbeat = nextHeartbeat
        }
        return nextPatch
      })

      if (basePatch.name !== undefined && basePatch.name !== existing.name) {
        try {
          await ensureBotProject({ name: bot.name, workspacePath: bot.workspacePath })
        } catch (error) {
          logger.warn(`Failed to sync project name for bot ${bot.id}:`, error)
        }
        if (bot.sessionId) {
          try {
            await updateSessionTitle(bot.sessionId, bot.name)
          } catch (error) {
            logger.warn(`Failed to sync session title for bot ${bot.id}:`, error)
          }
        }
      }

      if (bot.sessionId) {
        if (basePatch.thinkingLevel !== undefined && basePatch.thinkingLevel !== existing.thinkingLevel) {
          try {
            await updateSessionThinkingLevel(bot.sessionId, bot.thinkingLevel)
          } catch (error) {
            logger.warn(`Failed to sync thinkingLevel for bot ${bot.id}:`, error)
          }
        }
        if (basePatch.accessMode !== undefined && basePatch.accessMode !== existing.accessMode) {
          try {
            await updateSessionAccessMode(bot.sessionId, bot.accessMode)
          } catch (error) {
            logger.warn(`Failed to sync accessMode for bot ${bot.id}:`, error)
          }
        }
        if ((basePatch.model !== undefined || basePatch.modelRef !== undefined) && bot.model) {
          try {
            await updateSessionModel(bot.sessionId, bot.model, bot.modelRef ?? null)
          } catch (error) {
            logger.warn(`Failed to sync model for bot ${bot.id}:`, error)
          }
        }
      }

      sendJson(res, 200, { bot: publicBot(bot) })
      return
    }

    if (req.method === 'DELETE') {
      const existing = await withReflection(await requireBotRecord(botId), () => removeBotRecord(botId))
      if (!existing) throw requestError('Bot not found', 404, 'BOT_NOT_FOUND')
      if (existing.sessionId) {
        try {
          await destroyAgent(existing.sessionId)
        } catch (error) {
          logger.warn(`Failed to destroy session for deleted bot ${existing.id}:`, error)
        }
      }
      await deleteBotProject(existing.projectId)
      sendJson(res, 200, { ok: true })
      return
    }

    throw requestError('Method not allowed', 405)
  }

  if (sub === 'open-in-explorer') {
    if (req.method !== 'POST') throw requestError('Method not allowed', 405)
    assertLocalExternalAction(context)
    const bot = await requireBotRecord(botId)
    await openPathInFileManager(bot.workspacePath)
    sendJson(res, 200, { ok: true, path: bot.workspacePath })
    return
  }

  if (sub === 'session') {
    if (req.method !== 'POST') throw requestError('Method not allowed', 405)
    const bot = await requireBotRecord(botId)
    try {
      const ensured = await ensureBotSession(bot)
      sendJson(res, 200, { sessionId: ensured.sessionId })
    } catch (error) {
      logger.warn(`Failed to ensure session for bot ${bot.name}:`, error)
      throw requestError('Unable to open this bot right now', 502, 'BOT_SESSION_UNAVAILABLE')
    }
    return
  }

  if (sub === 'reflection-timeline' && parts.length === 4) {
    if (req.method !== 'GET') throw requestError('Method not allowed', 405)
    const { readTimeline } = await import('../bot-reflection-timeline.mjs')
    const bot = await requireBotRecord(botId)
    sendJson(res, 200, await readTimeline(bot, url.searchParams.get('sessionId'), url.searchParams.get('cursor'), url.searchParams.get('runId')))
    return
  }

  if (sub === 'reflection' && parts.length === 4) {
    const { reflectionAction, reflectionState, configureReflection } = await import('../bot-reflection.mjs')
    if (req.method === 'PATCH') await configureReflection(botId, await readJsonBody(req))
    else if (req.method === 'POST') await reflectionAction(botId, await readJsonBody(req))
    else if (req.method !== 'GET') throw requestError('Method not allowed', 405)
    sendJson(res, 200, await reflectionState(botId, req.method === 'GET' ? url.searchParams.get('cursor') : null))
    return
  }

  if (sub === 'memory') {
    const bot = await requireBotRecord(botId)
    if (req.method === 'GET') {
      sendJson(res, 200, { ...await readBotMemoryVersion(bot), file: bot.memoryFile })
      return
    }
    if (req.method === 'PUT' || req.method === 'PATCH') {
      const body = await readJsonBody(req)
      if (typeof body?.content !== 'string') throw requestError('content is required')
      await writeBotMemory(bot, body.content, { expectedRevision: body.expectedRevision })
      const revision = createHash('sha256').update(body.content).digest('hex')
      sendJson(res, 200, { ok: true, file: bot.memoryFile, revision })
      return
    }
    throw requestError('Method not allowed', 405)
  }

  if (sub === 'heartbeat-template') {
    const bot = await requireBotRecord(botId)
    if (req.method === 'GET') {
      sendJson(res, 200, await readBotHeartbeatTemplate(bot))
      return
    }
    if (req.method === 'PUT' || req.method === 'PATCH') {
      const body = await readJsonBody(req)
      if (typeof body?.content !== 'string') throw requestError('content is required')
      const saved = await writeBotHeartbeatTemplate(bot, body.content)
      sendJson(res, 200, { ok: true, ...saved })
      return
    }
    if (req.method === 'DELETE') {
      const reset = await resetBotHeartbeatTemplate(bot)
      sendJson(res, 200, { ok: true, ...reset })
      return
    }
    throw requestError('Method not allowed', 405)
  }

  if (sub === 'wake') {
    if (req.method !== 'POST') throw requestError('Method not allowed', 405)
    const bot = await requireBotRecord(botId)
    const result = await runBotHeartbeat(bot, { manual: true })
    sendJson(res, 200, result)
    return
  }

  if (sub === 'inbox') {
    if (req.method !== 'POST') throw requestError('Method not allowed', 405)
    const bot = await requireBotRecord(botId)
    const body = await readJsonBody(req)
    const text = typeof body?.text === 'string' ? body.text.trim() : ''
    if (!text) throw requestError('text is required')
    if (text.length > 20000) throw requestError('text is too long')
    const file = await appendBotInbox(bot, text)
    const willWakeSoon = Boolean(bot.heartbeat?.enabled)
    let latest = bot
    if (willWakeSoon) {
      latest = await patchBotRecord(bot.id, (current) => (
        current.heartbeat?.enabled
          ? { heartbeat: { nextRunAt: new Date().toISOString() } }
          : {}
      ))
    }
    let wakeResult = null
    if (body?.wakeNow === true) {
      wakeResult = await runBotHeartbeat(latest, { manual: true })
    }
    logger.info(`Fed bot ${bot.name} (${bot.id})`, { chars: text.length, wakeNow: body?.wakeNow === true })
    sendJson(res, 200, { ok: true, file, willWakeSoon, ...(wakeResult ? { wakeResult } : {}) })
    return
  }

  throw requestError('Not found', 404)
}

export { BOT_STORE }
