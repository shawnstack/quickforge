import {
  compactConversation,
  compactionMessageDetails,
  saveCompactBackup,
} from './conversation-compaction.mjs'
import {
  assistantMessageHasPotentialInlineCards,
  sessionScopeTarget,
} from './inline-cards/parser.mjs'
import { estimateContextUsage, evaluateContextCompactionGate } from './context-usage.mjs'
import { isBotOwnedSessionId } from './bots.mjs'
import {
  AUTO_COMPACT_SETTINGS_KEY,
  DEFAULT_AUTO_COMPACT_SETTINGS,
  DEFAULT_TURN_SUMMARY_SETTINGS,
  TURN_SUMMARY_FORCE_MAX,
  TURN_SUMMARY_SETTINGS_KEY,
  TURN_SUMMARY_SUGGESTED_MAX,
  TURN_SUMMARY_SUGGESTED_MIN,
  normalizeAutoCompactSettings,
  normalizeTurnSummarySettings,
  readAutoCompactSettings,
  readTurnSummarySettings,
} from './compaction/settings.mjs'
import {
  buildAutoCompactLoopMessages,
  buildCompactionSourceMessages,
  compactionCutoffMs,
  countTurnsSinceLastCompaction,
  estimateSessionContextUsage,
  hasNewMessagesSinceCompaction,
  lastCompactionMessageIndex,
  minimumProviderUsageIndex,
  syncCompactionIndex,
  userTextMessage,
  withoutStaleProviderUsage,
} from './compaction/context-window.mjs'

export {
  AUTO_COMPACT_SETTINGS_KEY,
  DEFAULT_AUTO_COMPACT_SETTINGS,
  TURN_SUMMARY_SETTINGS_KEY,
  TURN_SUMMARY_SUGGESTED_MIN,
  TURN_SUMMARY_SUGGESTED_MAX,
  TURN_SUMMARY_FORCE_MAX,
  DEFAULT_TURN_SUMMARY_SETTINGS,
  normalizeAutoCompactSettings,
  readAutoCompactSettings,
  normalizeTurnSummarySettings,
  readTurnSummarySettings,
  buildCompactionSourceMessages,
  lastCompactionMessageIndex,
  syncCompactionIndex,
  buildAutoCompactLoopMessages,
  hasNewMessagesSinceCompaction,
  estimateSessionContextUsage,
  countTurnsSinceLastCompaction,
}

export const FORCE_COMPACTION_TTL_MS = 10 * 60 * 1000

export const FORCE_COMPACT_SUMMARY_INTRO = [
  'This session compacted its own context on request.',
  'Treat the following summary as the authoritative replacement for earlier history.',
  'It was produced while work was in progress, so keep task state, decisions, open questions and the next concrete step; if information is missing, ask for clarification instead of guessing.',
].join(' ')

export function requestForceCompaction(session, { reason = 'agent_request', requestedAt = Date.now() } = {}) {
  if (!session) return false
  session.forceCompaction = { reason, requestedAt }
  return true
}

/**
 * 取出并清空标记（一次性）。过期标记直接作废：登记后如果这一轮根本没走到
 * 下一次模型请求（被中止、被关闭），它不该在几小时后的某个 run 上突然生效。
 */
export function takeForceCompactionRequest(session, now = Date.now()) {
  const request = session?.forceCompaction
  if (!request) return null
  session.forceCompaction = null
  const requestedAt = Number(request.requestedAt) || 0
  if (!requestedAt || now - requestedAt > FORCE_COMPACTION_TTL_MS) return null
  return request
}

export const COMPACTION_NOTICE_PHASES = Object.freeze({
  SUMMARIZING: 'summarizing',
})

/**
 * Publish the in-flight notice. `null` clears it.
 *
 * Failure is deliberately NOT a server-owned phase: it is transient and is
 * already carried by `auto_compact_failed`, which the surface renders
 * ephemerally. Keeping it out of the projection means the notice can never go
 * stale on the server side.
 */
export function setCompactionNotice(session, notice, emitSessionEvent) {
  const next = notice ?? null
  const previous = session.compactionNotice ?? null
  if (previous === next) return
  session.compactionNotice = next
  emitSessionEvent?.(session, {
    type: 'auto_compact_state',
    compactionNotice: next,
  })
}

/** Clear the notice only when one is published (avoids empty events). */
export function clearCompactionNotice(session, emitSessionEvent) {
  setCompactionNotice(session, null, emitSessionEvent)
}

/** 把 messages 换成新数组：与 agent-manager 的 updateSessionMessages 同一语义。 */
function replaceSessionMessages(session, messages) {
  if (session?.agent?.state) session.agent.state.messages = messages
}

/**
 * 压缩点 = 压缩发生的那一刻，即当时的消息数组末尾。
 *
 * 分割线是一条真实消息（方案 B），界面位置就是数组下标；摘要边界与线的
 * 位置共用同一个下标，因此「线落在压缩发生点」意味着：到那一刻为止的
 * 全部历史（含本轮已执行完的 tool 调用与当前用户请求）都并入摘要，之后
 * 产生的新消息天然排在线下方——与排队消息被消费时插入数组尾部的位置
 * 逻辑一致，只是渲染成时间线分割线而不是消息气泡。当前用户请求不在线
 * 下重复保留，由摘要承载（COMPACT_SYSTEM_PROMPT 要求保留 user's final
 * goal 与 current task state）。
 *
 * 压缩历史每一次压缩追加一条自带当次摘要与用量的记录，不设上限也不截断。
 */
export async function compactSessionInPlace({
  session,
  messages,
  usage,
  thresholdPercent,
  emitSessionEvent,
  persistSession,
  reason = 'manual_compact',
  summaryIntro = 'The previous conversation has been compacted. Treat the following summary as the authoritative replacement for earlier history. If information is missing, ask for clarification instead of guessing.',
  onBeforePersist,
}) {
  const source = Array.isArray(messages) ? messages : []
  const sourceMessages = buildCompactionSourceMessages(session, source)
  if (sourceMessages.length < 2) {
    return { compacted: false, usage, reason: 'not_enough_history' }
  }

  let inlineCards = []
  if (sourceMessages.some((message) => assistantMessageHasPotentialInlineCards(message))) {
    try {
      const { listSessionInlineCards } = await import('./inline-cards/repository.mjs')
      inlineCards = listSessionInlineCards(sessionScopeTarget(session))
    } catch {
      inlineCards = []
    }
  }
  const result = await compactConversation({
    messages: sourceMessages,
    model: session.model,
    thinkingLevel: session.thinkingLevel,
    getApiKey: session.getApiKey,
    keepTurns: 0,
    inlineCards,
  })

  if (result.skipped) return { compacted: false, usage, reason: result.reason || 'skipped' }

  await saveCompactBackup(session.sessionId, sourceMessages)
  const compactedAt = new Date().toISOString()
  const summaryMessage = userTextMessage([
    summaryIntro,
    '',
    '<compact_summary>',
    result.summary,
    '</compact_summary>',
  ].join('\n'), compactionMessageDetails('summary'))
  const tailStart = source.length
  const nextMessages = [...source, summaryMessage]
  replaceSessionMessages(session, nextMessages)
  const compactedUpToIndex = nextMessages.length
  const historyEntry = {
    compactedAt,
    occurredAtIndex: tailStart,
    boundaryIndex: tailStart,
    summaryMessage,
    sourceMessageCount: source.length,
    usageBefore: usage,
    thresholdPercent,
  }
  const previousHistory = Array.isArray(session.contextCompaction?.history) ? session.contextCompaction.history : []
  session.contextCompaction = {
    summaryMessage,
    compactedUpToIndex,
    compactedAt,
    sourceMessageCount: nextMessages.length,
    usageBefore: usage,
    thresholdPercent,
    history: [...previousHistory, historyEntry],
  }
  session.botTurnCompactAttemptedAtTurn = 0
  onBeforePersist?.({ result, sourceMessages, tailStart, summaryMessage, messages: nextMessages })
  await persistSession?.(session, { forceMessagesReplace: true })
  const contextUsage = estimateSessionContextUsage(session, nextMessages)
  emitSessionEvent?.(session, {
    type: 'auto_compact_completed',
    reason,
    usage,
    thresholdPercent,
    contextCompaction: session.contextCompaction,
    contextUsage,
  })
  emitSessionEvent?.(session, {
    type: 'messages_replaced',
    reason,
    messages: nextMessages,
    contextCompaction: session.contextCompaction,
    contextUsage,
  })
  return { compacted: true, usage, result, sourceMessages, tailStart, messages: nextMessages }
}

export async function maybeAutoCompactSession({ session, messages, signal, emitSessionEvent, persistSession, logger }) {
  if (!session || session.autoCompacting) return { compacted: false }
  if (signal?.aborted) return { compacted: false, reason: 'aborted' }

  const forced = takeForceCompactionRequest(session)

  const settings = await readAutoCompactSettings()
  if (!settings.enabled) return { compacted: false, reason: 'disabled', forced: Boolean(forced) }

  const loopMessages = buildAutoCompactLoopMessages(session, messages)
  const usage = estimateContextUsage({
    systemPrompt: session.agent.state.systemPrompt,
    messages: withoutStaleProviderUsage(loopMessages, compactionCutoffMs(session, messages)),
    tools: session.agent.state.tools,
    model: session.model,
    minimumProviderUsageIndex: minimumProviderUsageIndex(session, messages),
  })
  const gate = forced
    ? { shouldCompact: true, reason: null }
    : evaluateContextCompactionGate(usage, settings.thresholdPercent)
  if (!gate.shouldCompact) return { compacted: false, usage, reason: gate.reason }

  if (!hasNewMessagesSinceCompaction(session, messages)) {
    return { compacted: false, usage, reason: 'not_enough_new_messages' }
  }

  const sourceMessages = buildCompactionSourceMessages(session, messages)
  if (sourceMessages.length < 2) {
    return { compacted: false, usage, reason: 'not_enough_history' }
  }

  session.autoCompacting = true
  setCompactionNotice(session, {
    phase: COMPACTION_NOTICE_PHASES.SUMMARIZING,
    usage,
    thresholdPercent: settings.thresholdPercent,
    requestedAt: new Date().toISOString(),
  }, emitSessionEvent)

  try {
    const result = await compactSessionInPlace({
      session,
      messages,
      usage,
      thresholdPercent: settings.thresholdPercent,
      emitSessionEvent,
      persistSession,
      reason: forced ? 'agent_compact' : 'auto_compact',
      summaryIntro: forced
        ? FORCE_COMPACT_SUMMARY_INTRO
        : 'The previous conversation has been automatically compacted. Treat the following summary as the authoritative replacement for earlier history. If information is missing, ask for clarification instead of guessing.',
    })
    if (!result.compacted) return result
    return { compacted: true, usage, forced: Boolean(forced), reason: forced ? 'agent_compact' : 'auto_compact' }
  } catch (error) {
    logger?.warn?.(`Auto compact failed for session ${session.sessionId}:`, error?.message || error, { sessionId: session.sessionId })
    emitSessionEvent?.(session, {
      type: 'auto_compact_failed',
      usage,
      thresholdPercent: settings.thresholdPercent,
      error: error?.message || String(error),
    })
    return { compacted: false, usage, reason: 'error', error }
  } finally {
    session.autoCompacting = false
    setCompactionNotice(session, null, emitSessionEvent)
  }
}

export const BOT_TURN_AUTO_COMPACT_SUMMARY_INTRO = [
  'The previous conversation has been automatically compacted after reaching the turn threshold.',
  'Treat the following summary as the authoritative replacement for earlier history.',
  'If information is missing, ask for clarification instead of guessing.',
].join(' ')

function isBotSessionBusyForTurnCompaction(session, isSessionActive) {
  if (!session?.agent?.state) return true
  if (isSessionActive && !isSessionActive(session)) return true
  return Boolean(
    session.autoCompacting
    || session.botTurnCompacting
    || session.agent.state.isStreaming
    || session.abortPending
    || session.activePromptPromise
    || session.goalRun,
  )
}

/**
 * Bot 会话轮末自动原地整理：开启按轮次设置且最近摘要后累计达到建议轮次时，
 * 直接走原地压缩收拢上下文，保留固定 bot 会话 ID 不变且无需用户确认。
 */
export async function maybeAutoCompactBotSessionByTurns({
  session,
  emitSessionEvent,
  persistSession,
  logger,
  isSessionActive,
  readTurnSettings,
  readCompactSettings,
}) {
  if (!session?.agent?.state || !isBotOwnedSessionId(session.sessionId)) {
    return { compacted: false, reason: 'not_bot_session' }
  }
  if (isBotSessionBusyForTurnCompaction(session, isSessionActive)) {
    return { compacted: false, reason: 'busy' }
  }

  const turnSettings = await (readTurnSettings ? readTurnSettings() : readTurnSummarySettings())
  if (!turnSettings.enabled) {
    return { compacted: false, reason: 'disabled' }
  }
  if (isBotSessionBusyForTurnCompaction(session, isSessionActive)) {
    return { compacted: false, reason: 'busy' }
  }

  const messages = session.agent.state.messages.slice()
  const turnCount = countTurnsSinceLastCompaction(session, messages)
  if (turnCount < turnSettings.suggestedTurns) {
    return { compacted: false, reason: 'below_turn_threshold', turnCount }
  }
  if (turnCount <= (Number(session.botTurnCompactAttemptedAtTurn) || 0)) {
    return { compacted: false, reason: 'already_attempted', turnCount }
  }
  if (!hasNewMessagesSinceCompaction(session, messages)) {
    return { compacted: false, reason: 'not_enough_new_messages', turnCount }
  }

  const compactSettings = await (readCompactSettings ? readCompactSettings() : readAutoCompactSettings())
    .catch(() => DEFAULT_AUTO_COMPACT_SETTINGS)
  if (isBotSessionBusyForTurnCompaction(session, isSessionActive)) {
    return { compacted: false, reason: 'busy', turnCount }
  }

  const latestMessages = session.agent.state.messages.slice()
  const latestTurnCount = countTurnsSinceLastCompaction(session, latestMessages)
  if (latestTurnCount < turnSettings.suggestedTurns) {
    return { compacted: false, reason: 'below_turn_threshold', turnCount: latestTurnCount }
  }
  if (latestTurnCount <= (Number(session.botTurnCompactAttemptedAtTurn) || 0)) {
    return { compacted: false, reason: 'already_attempted', turnCount: latestTurnCount }
  }

  const usage = estimateSessionContextUsage(session, latestMessages)
  session.botTurnCompacting = true
  session.autoCompacting = true
  session.botTurnCompactAttemptedAtTurn = latestTurnCount
  session.status = 'running'
  session.startedAt = session.startedAt ?? new Date().toISOString()
  session.finishedAt = null
  session.agent.state.isStreaming = true
  session.agent.state.errorMessage = undefined
  emitSessionEvent?.(session, { type: 'agent_start' })
  setCompactionNotice(session, {
    phase: COMPACTION_NOTICE_PHASES.SUMMARIZING,
    usage,
    thresholdPercent: compactSettings.thresholdPercent,
    requestedAt: new Date().toISOString(),
  }, emitSessionEvent)

  const restoreIdle = () => {
    session.status = 'idle'
    session.finishedAt = new Date().toISOString()
    session.agent.state.isStreaming = false
    session.agent.state.streamingMessage = undefined
    session.agent.state.errorMessage = undefined
  }

  try {
    const result = await compactSessionInPlace({
      session,
      messages: latestMessages,
      usage,
      thresholdPercent: compactSettings.thresholdPercent,
      emitSessionEvent,
      persistSession,
      reason: 'bot_turn_auto_compact',
      summaryIntro: BOT_TURN_AUTO_COMPACT_SUMMARY_INTRO,
      onBeforePersist: restoreIdle,
    })

    if (!result.compacted) {
      restoreIdle()
      const unchanged = session.agent.state.messages
      emitSessionEvent?.(session, { type: 'agent_end', messages: unchanged, status: 'idle' })
      return { compacted: false, reason: result.reason || 'skipped', turnCount: latestTurnCount }
    }

    const nextMessages = session.agent.state.messages
    emitSessionEvent?.(session, { type: 'message_end', messages: nextMessages })
    emitSessionEvent?.(session, { type: 'agent_end', messages: nextMessages, status: 'idle' })
    return { compacted: true, reason: 'bot_turn_auto_compact', turnCount: latestTurnCount, usage }
  } catch (error) {
    restoreIdle()
    logger?.warn?.(`Bot turn auto compact failed for session ${session.sessionId}:`, error?.message || error, {
      sessionId: session.sessionId,
      turnCount: latestTurnCount,
    })
    emitSessionEvent?.(session, {
      type: 'auto_compact_failed',
      usage,
      thresholdPercent: compactSettings.thresholdPercent,
      error: error?.message || String(error),
    })
    emitSessionEvent?.(session, { type: 'agent_end', messages: session.agent.state.messages, status: 'idle' })
    return { compacted: false, reason: 'error', turnCount: latestTurnCount, error }
  } finally {
    session.autoCompacting = false
    session.botTurnCompacting = false
    clearCompactionNotice(session, emitSessionEvent)
  }
}
