import { sendJson, readJsonBody, decodeSegment } from '../utils/response.mjs'
import { logger } from '../utils/logger.mjs'
import { destroyAgent, getSessionStatus, isSessionFileRollbackBusy, updateSessionTitle } from '../agent-manager.mjs'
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
  patchBotRecord,
  readBotMemory,
  removeBotRecord,
  reorderBotRecords,
  requireBotRecord,
  saveBotRecord,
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
    sessionId: bot.sessionId,
    thinkingLevel: bot.thinkingLevel,
    accessMode: bot.accessMode,
    sortOrder: bot.sortOrder ?? null,
    heartbeat: bot.heartbeat,
    mascot: bot.mascot ?? DEFAULT_MASCOT,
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
    // SQLite 还没初始化时 getSqliteStorage() 必抛（早期启动、只读诊断、单测）。
    // 列表接口不该被这条「锦上添花」的时间戳打成 500：拿不到就回退，
    // 调用方会退到 heartbeat.lastWakeAt。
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
      // 会话最后活动时间（用户直聊、心跳真醒都会刷新）：侧栏「X 分钟前」用它，
      // 比 heartbeat.lastWakeAt（只有心跳整跳完成才写）更贴近用户直觉——
      // 否则用户刚跟 bot 说过话，侧栏还显示几小时前。
      // getSessionStatus 只覆盖内存中的会话；重启后未加载的 bot 再也拿不到
      // 真实活动时间，会退回更旧的 lastWakeAt，所以这里补一次落盘值。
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

  let bot = normalizeBotRecord({
    name,
    thinkingLevel: body?.thinkingLevel ?? 'xhigh',
    modelRef: body?.modelRef ?? null,
    model: body?.model ?? null,
    mascot: body?.mascot,
    // 新 bot 排在列表末尾；顺序之后可由拖动排序改写。
    sortOrder: existing.length,
  })

  await ensureBotWorkspace(bot)
  const { project } = await ensureBotProject({ name, workspacePath: bot.workspacePath })
  bot = { ...bot, projectId: project.id }
  bot = await saveBotRecord(bot)

  // 一个 bot 只有一条会话：建的时候就把这条会话建出来，心跳之后一直复用它。
  // 建会话失败不阻断创建（比如这台机器还没配模型），下次心跳会再试。
  try {
    bot = await ensureBotSession(bot)
  } catch (error) {
    logger.warn(`Bot ${bot.name} created without a session yet:`, error)
  }

  bot = await patchBotRecord(bot.id, {
    heartbeat: {
      ...bot.heartbeat,
      enabled: body?.heartbeat?.enabled ?? true,
      intervalMinutes: body?.heartbeat?.intervalMinutes ?? bot.heartbeat.intervalMinutes,
      nextRunAt: nextHeartbeatAt(bot),
    },
  })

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

  // PUT /api/bots/reorder：整组重排（body: { orderedIds }）。放在 :id 分发之前，
  // 否则 'reorder' 会被当成 botId 直接 404。与 PUT /api/project/reorder 同构。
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
      const patch = {}
      if (body?.name !== undefined && body.name !== existing.name) {
        const name = normalizeBotName(body.name)
        const others = await listBotRecords()
        if (others.some((bot) => bot.id !== botId && bot.name === name)) {
          throw requestError('A bot with this name already exists', 409, 'BOT_NAME_TAKEN')
        }
        patch.name = name
      }
      if (body?.thinkingLevel !== undefined) patch.thinkingLevel = body.thinkingLevel
      if (body?.modelRef !== undefined) patch.modelRef = body.modelRef
      if (body?.model !== undefined) patch.model = body.model
      if (body?.accessMode !== undefined) patch.accessMode = body.accessMode
      // 只合并传入的那几项：颜色和开关可以分开改，其余沿用上一次的值。
      if (body?.mascot !== undefined) patch.mascot = body.mascot

      if (body?.heartbeat !== undefined) {
        const nextHeartbeat = { ...existing.heartbeat, ...(body.heartbeat || {}) }
        if (nextHeartbeat.intervalMinutes !== existing.heartbeat.intervalMinutes
          || (nextHeartbeat.enabled && !existing.heartbeat.enabled)) {
          nextHeartbeat.nextRunAt = nextHeartbeatAt(
            { heartbeat: { ...existing.heartbeat, intervalMinutes: nextHeartbeat.intervalMinutes } },
          )
        }
        if (!nextHeartbeat.enabled) nextHeartbeat.nextRunAt = null
        if (nextHeartbeat.enabled && !nextHeartbeat.nextRunAt) {
          nextHeartbeat.nextRunAt = nextHeartbeatAt({ heartbeat: nextHeartbeat })
        }
        // 切换开关是开始新的一轮，运行态归零：关掉期间旧错误已不可见，重新打开后
        // 突然冒出来更怪（而且要等下一跳成功才会消失）。两个方向都清才自洽。
        // 只改间隔/颜色等不碰开关的 patch 不动 lastError，保持现有行为。
        if (nextHeartbeat.enabled !== existing.heartbeat.enabled) {
          nextHeartbeat.lastError = null
          nextHeartbeat.lastIdleReason = null
        }
        patch.heartbeat = nextHeartbeat
      }

      const bot = await patchBotRecord(botId, patch)
      if (patch.name !== undefined && patch.name !== existing.name) {
        // 改名同步两处外部引用，都按尽力而为处理：失败不回滚改名，只记日志。
        // ① projects.json 里 kind:'bot' 项目的显示名（ensureBotProject 原地更新）；
        // ② 这条持久会话的标题——只在建会话时写过一次，此后不跟名字走。会话还没
        //    落盘时 404 属正常，下次 ensureBotSession 自然用新名字。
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
      sendJson(res, 200, { bot: publicBot(bot) })
      return
    }

    if (req.method === 'DELETE') {
      const existing = await removeBotRecord(botId)
      if (!existing) throw requestError('Bot not found', 404, 'BOT_NOT_FOUND')
      // 先销毁会话再删项目登记：destroyAgent 会 abort 在途生成、停 goal/watcher、
      // 做最终 persist 后把会话从内存移除。历史消息保留在存储里（只停机不删档），
      // 但绝不能再留着活跃会话往 SSE 总线广播——那正是「删了 bot 实时显示还在滚」的根因。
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
    // bot 目录是它自己的家（记忆、投喂、工作日志都在里面），设置页给一个直达入口。
    // 目录不存在时 openPathInFileManager 自己抛 400，不用在这里先判一次。
    if (req.method !== 'POST') throw requestError('Method not allowed', 405)
    assertLocalExternalAction(context)
    const bot = await requireBotRecord(botId)
    await openPathInFileManager(bot.workspacePath)
    sendJson(res, 200, { ok: true, path: bot.workspacePath })
    return
  }

  if (sub === 'session') {
    // 打开 bot 之前先确认它那条会话还在。
    //
    // 为什么需要这一步：空会话在持久化时会被当作空壳清理掉，所以 bot 记录里的
    // sessionId 只是「同一个 id 永远用它」，不保证内存/存储里此刻有它。
    // 打开、心跳、催醒都走这个 ensure，语义才一致。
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

  if (sub === 'memory') {
    const bot = await requireBotRecord(botId)
    if (req.method === 'GET') {
      sendJson(res, 200, { content: await readBotMemory(bot), file: bot.memoryFile })
      return
    }
    if (req.method === 'PUT' || req.method === 'PATCH') {
      const body = await readJsonBody(req)
      if (typeof body?.content !== 'string') throw requestError('content is required')
      await writeBotMemory(bot, body.content)
      sendJson(res, 200, { ok: true, file: bot.memoryFile })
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
    // 只提前节拍，不直接唤醒：保持单飞约束，下一轮 runner 扫描（≤30s）即醒。
    if (bot.heartbeat?.enabled) {
      await patchBotRecord(bot.id, {
        heartbeat: { ...bot.heartbeat, nextRunAt: new Date().toISOString() },
      })
    }
    logger.info(`Fed bot ${bot.name} (${bot.id})`, { chars: text.length })
    sendJson(res, 200, { ok: true, file })
    return
  }

  throw requestError('Not found', 404)
}

export { BOT_STORE }
