import { logger } from './utils/logger.mjs'
import { beginHeartbeat, cancelReflections, endHeartbeat } from './bot-reflection-activity.mjs'
import { extractSafeReflectionDiagnostics } from './bot-reflection-prompt.mjs'
import { isDreamingRunning } from './dreaming/runner.mjs'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  abortRun,
  agentEvents,
  getSessionEventBus,
  isSessionFileRollbackBusy,
  runPrompt,
} from './agent-manager.mjs'
import { agentSessions } from './agent-session-store.mjs'
import { ensureBotSession, sessionExists } from './bot-session.mjs'
import { buildInstructionsPayload } from './project-config.mjs'
import {
  BOT_HEARTBEAT_TEMPLATE_FILE,
  archiveClaimedInbox,
  claimBotInbox,
  defaultHeartbeatTemplate,
  ensureBotWorkspace,
  getBotRecord,
  inspectBotWork,
  listBotRecords,
  nextHeartbeatAfterFailure,
  nextHeartbeatAt,
  patchBotRecord,
  releaseClaimedInbox,
} from './bots.mjs'

export const BOT_CHECK_INTERVAL_MS = 30 * 1000

export const BOT_HEARTBEAT_REPORT_PREFIX = '[报告]'
export const BOT_HEARTBEAT_RUN_TIMEOUT_MS = 30 * 60 * 1000
export const BOT_REPORT_RATE_WINDOW_MS = 60 * 60 * 1000
export const BOT_REPORT_MAX_PER_WINDOW = 6

const reportHistoryByBot = new Map()

/** 清空内存中的心跳通知频控记录（用于测试隔离）。 */
export function resetBotReportRateLimits() {
  reportHistoryByBot.clear()
}

function consumeReportQuota(botId, now = Date.now()) {
  const cutoff = now - BOT_REPORT_RATE_WINDOW_MS
  const recent = (reportHistoryByBot.get(botId) ?? []).filter((ts) => ts > cutoff)
  if (recent.length >= BOT_REPORT_MAX_PER_WINDOW) {
    reportHistoryByBot.set(botId, recent)
    return false
  }
  recent.push(now)
  reportHistoryByBot.set(botId, recent)
  return true
}

function extractAssistantText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
}

function parseReportMarkerFromLine(rawLine) {
  const trimmed = String(rawLine ?? '').trim()
  if (!trimmed) return { matched: false, summary: null }
  const cleaned = trimmed
    .replace(/^[#>*\-\s]+/, '')
    .replace(/^(?:\*\*|__|`)+\s*/, '')
  const match = cleaned.match(/^(?:\[报告\]|【报告】)\s*(?:\*\*|__|`)?\s*[:：\-—]*\s*(.*)$/)
  if (!match) return { matched: false, summary: null }
  const summary = match[1].replace(/(?:\*\*|__|`)+$/, '').trim()
  return { matched: true, summary: summary || '有事找你' }
}

/**
 * 解析本轮心跳回复首行的 [报告] 标记。
 * 同时兼容字符串与 content block 数组，且遇到本轮 user 消息即停止回溯，避免误报历史旧报告。
 */
export function parseHeartbeatReport(messages) {
  const list = Array.isArray(messages) ? messages : []
  for (let i = list.length - 1; i >= 0; i--) {
    const message = list[i]
    if (message?.role === 'user' || message?.role === 'user-with-attachments') break
    if (message?.role !== 'assistant') continue
    const text = extractAssistantText(message.content)
    const firstLine = text.split('\n')[0].trim()
    if (!firstLine) continue
    const parsed = parseReportMarkerFromLine(firstLine)
    return parsed.matched ? parsed.summary : null
  }
  return null
}

/**
 * 心跳轮结束后检查 [报告] 并实施单跳超时与通知频控。
 * 优先挂在会话 eventBus；会话冷启动/空闲回收尚未入内存时挂在全局 agentEvents，防止首跳漏通知。
 */
function watchBotHeartbeatReport(bot, sessionId, reportKey, options = {}) {
  const eventBus = getSessionEventBus(sessionId)
  const useGlobalBus = !eventBus && typeof agentEvents?.on === 'function'
  const bus = eventBus || (useGlobalBus ? agentEvents : null)
  if (!bus) return () => {}

  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : BOT_HEARTBEAT_RUN_TIMEOUT_MS
  let done = false

  const finish = () => {
    if (done) return
    done = true
    clearTimeout(timer)
    bus.removeListener?.('agent_event', handler)
  }

  const handler = (event) => {
    if (useGlobalBus && event?.sessionId !== sessionId) return
    if (event?.type !== 'agent_end') return
    const messages = Array.isArray(event.messages)
      ? event.messages
      : agentSessions.get(sessionId)?.agent?.state?.messages
    const summary = parseHeartbeatReport(messages)
    finish()
    if (!summary) return
    if (!consumeReportQuota(bot.id)) {
      logger.warn(`Bot heartbeat report rate-limited for ${bot.name} (${bot.id})`)
      return
    }
    agentEvents.emit('agent_event', {
      type: 'bot_heartbeat_notification',
      sessionId,
      botId: bot.id,
      reportKey,
      title: `BOT「${bot.name}」有事报告`,
      status: 'idle',
      message: summary.length > 120 ? `${summary.slice(0, 120)}…` : summary,
    })
  }

  const timer = setTimeout(() => {
    finish()
    logger.warn(`Bot heartbeat timed out after ${timeoutMs}ms for ${bot.name} (${bot.id}), aborting run`)
    if (typeof abortRun === 'function') {
      void Promise.resolve(abortRun(sessionId)).catch((error) => {
        logger.warn(`Failed to abort timed-out heartbeat for ${bot.name} (${bot.id}):`, error)
      })
    }
  }, timeoutMs)
  timer.unref?.()
  bus.on('agent_event', handler)
  return finish
}

const scheduledReflections = new Set()
let timer = null
let tickPromise = null

const WAKE_REASON_LABELS = {
  'first-wake': '首次唤醒（认识目录与环境）',
  inbox: '用户向收件箱投喂了新内容',
  'workspace-changed': '工作目录出现了新变化',
  stale: '距上次唤醒已超过 3 小时，例行巡检',
  manual: '用户手动催醒',
  'always-wake': '定时常驻唤醒',
}

async function hasQuickforgeApiForBot(bot) {
  if (!bot?.projectId) return true
  try {
    const payload = await buildInstructionsPayload(bot.projectId)
    return Array.isArray(payload?.skills) && payload.skills.some((skill) => skill?.name === 'quickforge-api')
  } catch {
    return true
  }
}

/**
 * 心跳指令 = 固定头（处境 + 唤醒原因 + 投喂正文 + 自进化授权）+ bot 自己的操作模板 + 固定尾（硬契约）。
 * 模板缺失时回退种子文案；当 quickforge-api 未启用时省略派活指令，避免引导调用不可用命令。
 */
export async function heartbeatInstruction(bot, context = {}) {
  let template
  try {
    template = await fs.readFile(path.join(bot.workspacePath, BOT_HEARTBEAT_TEMPLATE_FILE), 'utf8')
  } catch {
    template = defaultHeartbeatTemplate()
  }
  const body = template.trim() || defaultHeartbeatTemplate()
  const wakeLabel = context.wakeReason ? WAKE_REASON_LABELS[context.wakeReason] : null
  const header = wakeLabel
    ? `[心跳] 你醒了，不是用户在说话。这是你的自主时间。你的目录：${bot.workspacePath}。本次唤醒原因：${wakeLabel}。`
    : `[心跳] 你醒了，不是用户在说话。这是你的自主时间。你的目录：${bot.workspacePath}。`

  const sections = [
    header,
    '',
    '你的两份东西都可以自己改：操作模板 .bot/heartbeat.md（你每次醒来怎么干活）、记忆 MEMORY.md（你是谁、在做什么）。觉得不好用就改，改完下一跳生效——改它们本身就是自我进化的一部分。',
  ]

  if (context.hasQuickforgeApi !== false) {
    sections.push(
      '',
      '用户的项目的活，你负责发现、拆解、派活、验收：调研和实现都不在本会话里做——读代码、查调用链、跑测试都算项目活，用 quickforge-api 的 spawn 派给绑定该项目的子会话，必须带 --project <项目 id>（不带就落在你自己的目录，读不到项目文件）；派活时把规矩带过去（留痕、不 commit、回报结果），用 show / messages 收结果再验收。',
    )
  }

  if (typeof context.inboxContent === 'string' && context.inboxContent.trim()) {
    sections.push(
      '',
      '以下是用户向你投喂的新内容（服务端已自动归档清空 .bot/inbox.md，请优先处理）：',
      '<bot_inbox>',
      context.inboxContent.trim(),
      '</bot_inbox>',
    )
  }

  sections.push(
    '',
    body,
    '',
    '首行以纯文本 [报告] 开头（不要加粗、不要加标题或列表符号），60 字内说清，他才会收到通知；没有就不带。不向他提问。改动永远不 commit——留在工作区让用户决定去留。',
  )

  return sections.join('\n')
}

async function markIdle(bot, reason) {
  const updated = await patchBotRecord(bot.id, (existing) => ({
    heartbeat: {
      lastIdleReason: reason,
      nextRunAt: nextHeartbeatAt(existing),
    },
  }))
  return {
    woke: false,
    reason,
    nextRunAt: updated.heartbeat.nextRunAt,
  }
}

/**
 * 跑一次心跳判定（可能叫醒模型，也可能只记一笔）。
 * 手动触发或 bot.heartbeat.alwaysWake 打开时跳过「有没有活」的判定。
 */
export async function runBotHeartbeat(bot, options = {}) {
  const botId = bot.id
  if (!beginHeartbeat(botId)) return { woke: false, reason: 'already-waking' }
  try {
    await ensureBotWorkspace(bot).catch(() => {})
    if (!bot?.sessionId || !(await sessionExists(bot.sessionId))) {
      try {
        bot = await ensureBotSession(bot)
      } catch (error) {
        logger.warn(`Bot ${bot?.name} has no session yet:`, error)
        return { woke: false, reason: 'no-session' }
      }
    }
    if (!bot?.sessionId) {
      return { woke: false, reason: 'no-session' }
    }
    if (isSessionFileRollbackBusy(bot.sessionId)) {
      return await markIdle(bot, 'busy')
    }

    let wakeReason = options.manual ? 'manual' : 'always-wake'
    if (!options.manual && bot?.heartbeat?.alwaysWake !== true) {
      const work = await inspectBotWork(bot)
      if (!work.hasWork) return await markIdle(bot, work.reason)
      wakeReason = work.reason
    }

    let claimedInbox = null
    let cancelWatch = null
    try {
      const startedAt = new Date().toISOString()
      claimedInbox = await claimBotInbox(bot).catch(() => null)
      const hasQuickforgeApi = await hasQuickforgeApiForBot(bot)
      const content = await heartbeatInstruction(bot, {
        wakeReason,
        inboxContent: claimedInbox?.content ?? null,
        hasQuickforgeApi,
      })
      cancelWatch = watchBotHeartbeatReport(bot, bot.sessionId, `${bot.id}:${startedAt}`, {
        timeoutMs: options.timeoutMs,
      })
      await runPrompt(bot.sessionId, {
        role: 'user',
        content,
        timestamp: startedAt,
        details: { quickforgeBotHeartbeat: { version: 1, wakeReason } },
      }, [], null, null, { source: 'bot-heartbeat', botId: bot.id })
      await archiveClaimedInbox(bot, claimedInbox).catch((error) => {
        logger.warn(`Failed to archive claimed inbox for ${bot.name} (${bot.id}):`, error)
      })
      const updated = await patchBotRecord(bot.id, (existing) => ({
        heartbeat: {
          lastWakeAt: startedAt,
          lastSessionId: bot.sessionId,
          lastIdleReason: null,
          lastError: null,
          consecutiveFailures: 0,
          nextRunAt: nextHeartbeatAt(existing),
        },
      }))
      logger.info(`Bot heartbeat woke ${bot.name} (${bot.id})`, { manual: Boolean(options.manual), wakeReason })
      return { woke: true, reason: options.manual ? 'manual' : 'signal', wakeReason, nextRunAt: updated.heartbeat.nextRunAt }
    } catch (error) {
      cancelWatch?.()
      await releaseClaimedInbox(bot, claimedInbox).catch((releaseError) => {
        logger.warn(`Failed to restore claimed inbox for ${bot.name} (${bot.id}):`, releaseError)
      })
      const isGenerating = error?.statusCode === 409 || error?.errorCode === 'GENERATION_ALREADY_RUNNING'
      await patchBotRecord(bot.id, (existing) => {
        if (isGenerating) {
          return {
            heartbeat: {
              lastError: null,
              lastIdleReason: 'generating',
              nextRunAt: nextHeartbeatAt(existing),
            },
          }
        }
        const nextFailures = (existing.heartbeat?.consecutiveFailures ?? 0) + 1
        return {
          heartbeat: {
            lastError: error?.message || String(error),
            consecutiveFailures: nextFailures,
            nextRunAt: nextHeartbeatAfterFailure(existing, nextFailures),
          },
        }
      }).catch(() => {})
      if (!isGenerating) logger.error(`Bot heartbeat failed for ${bot.name} (${bot.id}):`, error)
      return { woke: false, reason: isGenerating ? 'generating' : 'error' }
    }
  } finally {
    endHeartbeat(botId)
  }
}

function scheduleReflection(bot, now) {
  if (!bot.reflection?.enabled || Date.parse(bot.reflection.nextRunAt) > now || scheduledReflections.has(bot.id)) return
  if (isDreamingRunning()) return
  scheduledReflections.add(bot.id)
  void import('./bot-reflection.mjs')
    .then(({ runReflection }) => scheduledReflections.has(bot.id) && runReflection(bot.id))
    .catch(error => {
      if (error?.statusCode !== 409 && error?.statusCode !== 404) {
        logger.warn('Bot reflection failed', {
          botId: bot.id,
          status: error?.statusCode ?? null,
          ...extractSafeReflectionDiagnostics(error),
        })
      }
    })
    .finally(() => scheduledReflections.delete(bot.id))
}

async function botTick() {
  const bots = await listBotRecords()
  const now = Date.now()
  for (const bot of bots) {
    const heartbeat = bot.heartbeat || {}
    const heartbeatDue = heartbeat.enabled && Date.parse(heartbeat.nextRunAt) <= now
    if (!heartbeatDue) scheduleReflection(bot, now)
    if (!heartbeat.enabled) continue
    if (!heartbeat.nextRunAt) {
      await patchBotRecord(bot.id, (existing) => ({
        heartbeat: { nextRunAt: nextHeartbeatAt(existing) },
      })).catch(() => {})
      continue
    }
    if (Date.parse(heartbeat.nextRunAt) > now) continue
    const latest = await getBotRecord(bot.id)
    if (!latest) continue
    await runBotHeartbeat(latest).catch((error) => {
      logger.error(`Bot tick failed for ${bot.id}:`, error)
    })
  }
}

export function requestBotTick() {
  if (tickPromise) return tickPromise
  tickPromise = botTick()
    .catch((error) => logger.error('Bot tick failed:', error))
    .finally(() => { tickPromise = null })
  return tickPromise
}

export function startBotRunner() {
  if (timer) return
  timer = setInterval(requestBotTick, BOT_CHECK_INTERVAL_MS)
  timer.unref?.()
  requestBotTick()
}

export function stopBotRunner() {
  scheduledReflections.clear()
  cancelReflections()
  if (!timer) return
  clearInterval(timer)
  timer = null
}
