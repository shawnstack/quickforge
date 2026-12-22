import { randomUUID } from 'node:crypto'
import {
  assistantTextMessage,
  userTextMessage,
  compactedSessionTitle,
  estimateTokenReduction,
  emitSessionEvent,
  updateSessionMessages,
  getSessionContextUsage,
} from './agent-session-events.mjs'
import {
  approximateMessagesChars,
  compactConversation,
  compactionMessageDetails,
  extractCompactSummaryText,
  isCompactSummaryMessage,
  isCompactionNoticeMessage,
  parseCompactArgs,
  saveCompactBackup,
  splitMessagesForCompaction,
} from './conversation-compaction.mjs'
import {
  assistantMessageHasPotentialInlineCards,
  sessionScopeTarget,
} from './inline-cards/parser.mjs'
import {
  compactSessionInPlace,
  buildCompactionSourceMessages,
  lastCompactionMessageIndex,
  DEFAULT_AUTO_COMPACT_SETTINGS,
  FORCE_COMPACT_SUMMARY_INTRO,
  COMPACTION_NOTICE_PHASES,
  clearCompactionNotice,
  estimateSessionContextUsage,
  readAutoCompactSettings,
  setCompactionNotice,
} from './auto-compaction.mjs'
import { scheduleSessionTitleGeneration } from './agent-run-events.mjs'
import { createAgent, resetIdleTimer } from './agent-manager.mjs'
import { persistSession } from './agent-persistence.mjs'
import { findBotBySessionId, isBotOwnedSessionId } from './bots.mjs'

export function resetSessionCompaction(session) {
  session.contextCompaction = null
  session.lastTransformedContextMessages = null
  session.autoCompacting = false
  session.botTurnCompactAttemptedAtTurn = 0
  clearCompactionNotice(session, emitSessionEvent)
}

function finishManualSessionRun(session, status, errorMessage) {
  session.status = status
  session.finishedAt = new Date().toISOString()
  session.agent.state.isStreaming = false
  session.agent.state.streamingMessage = undefined
  session.agent.state.errorMessage = errorMessage
}

/**
 * 构造 `/summary` 的有效输入范围：优先沿用已有压缩点（`contextCompaction` 元数据，
 * 或 `/summary` 建出会话消息里最后一条摘要消息），只保留其后的非提示增量；
 * 未压缩过的会话返回全部非提示消息。
 */
function buildSummarySourceMessages(session, originalMessages) {
  if (session.contextCompaction?.summaryMessage) {
    return buildCompactionSourceMessages(session, originalMessages)
      .filter((message) => !isCompactionNoticeMessage(message))
  }
  const summaryIndex = lastCompactionMessageIndex(originalMessages)
  if (summaryIndex >= 0) {
    const existingSummary = originalMessages[summaryIndex]
    const tail = originalMessages
      .slice(summaryIndex + 1)
      .filter((message) => !isCompactionNoticeMessage(message))
    return [existingSummary, ...tail]
  }
  return originalMessages.filter((message) => !isCompactionNoticeMessage(message))
}

/**
 * 判断本次 `/summary` 是否可直接复用现成摘要而无需再调模型：
 * - 压缩点之后零新消息（只剩既有摘要一条）：直接复用它建新交接会话，不拒也不重压；
 * - 带 `keepTurns` 时待压区间只剩既有摘要一条：复用旧摘要并带上新回合尾段，避免「摘要的摘要」。
 */
function resolveReusableSummary(sourceMessages, split) {
  if (sourceMessages.length === 1 && isCompactSummaryMessage(sourceMessages[0])) {
    const summary = extractCompactSummaryText(sourceMessages[0])
    if (summary) return { summary, recentTail: [] }
  }
  if (split.compactRange.length === 1 && isCompactSummaryMessage(split.compactRange[0])) {
    const summary = extractCompactSummaryText(split.compactRange[0])
    if (summary) return { summary, recentTail: split.recentTail }
  }
  return null
}

/**
 * `/summary` 与 `/compact` 走同一次摘要请求，但 `/summary` 会另建一个承接摘要的会话。
 *
 * 输入口径与 `/compact` 一致：优先复用已有摘要点加增量，不重读压过的全文；
 * 待压区间只剩现成摘要时直接复用，不报错也不做有损重压。通知里的条数与降幅
 * 仍按整段原文口径算，否则用户看到的「原 N 条」会跟着缩小。
 *
 * 标题不阻塞：新会话先用 `Compacted: 原标题` 兜底建出来，AI 标题交给
 * `scheduleSessionTitleGeneration` 用干净的摘要正文后台补写。晚到的标题由
 * `titleGenerationId` 守卫丢弃，用户在补写期间手动改名不会被覆盖。
 */
export async function summarySession(session, initialUserMessage, summaryOptions) {
  if (session.agent.state.isStreaming) {
    session.agent.state.messages = [
      ...session.agent.state.messages,
      initialUserMessage,
      assistantTextMessage('Cannot summarize while a generation is still running. Stop it or wait until it finishes, then run /summary again.', session.model),
    ]
    await persistSession(session)
    const messages = session.agent.state.messages
    emitSessionEvent(session, { type: 'message_end', messages })
    emitSessionEvent(session, { type: 'agent_end', messages })
    return { sessionId: session.sessionId, status: session.status }
  }

  const sourceStatus = session.status
  const sourceStartedAt = session.startedAt
  const sourceFinishedAt = session.finishedAt
  const sourceErrorMessage = session.agent.state.errorMessage

  resetIdleTimer(session)
  session.status = 'running'
  session.startedAt = session.startedAt ?? new Date().toISOString()
  session.finishedAt = null
  session.agent.state.isStreaming = true
  session.agent.state.errorMessage = undefined
  emitSessionEvent(session, { type: 'agent_start' })

  try {
    const originalMessages = session.agent.state.messages.slice()
    const options = parseCompactArgs(summaryOptions?.args || '')

    if (options.unsupported?.length) {
      session.agent.state.messages = [
        ...originalMessages,
        initialUserMessage,
        assistantTextMessage(`Unsupported /summary option(s): ${options.unsupported.join(', ')}\n\nSupported usage: /summary or /summary keep=0`, session.model),
      ]
      finishManualSessionRun(session, 'idle')
      await persistSession(session)
      const messages = session.agent.state.messages
      emitSessionEvent(session, { type: 'message_end', messages })
      emitSessionEvent(session, { type: 'agent_end', messages })
      return { sessionId: session.sessionId, status: session.status }
    }

    const replyNotEnoughHistory = async () => {
      session.agent.state.messages = [
        ...originalMessages,
        initialUserMessage,
        assistantTextMessage('Not enough earlier history to summarize. Continue chatting and run /summary again later.', session.model),
      ]
      finishManualSessionRun(session, 'idle')
      await persistSession(session)
      const messages = session.agent.state.messages
      emitSessionEvent(session, { type: 'message_end', messages })
      emitSessionEvent(session, { type: 'agent_end', messages })
      return { sessionId: session.sessionId, status: session.status }
    }

    const sourceMessages = buildSummarySourceMessages(session, originalMessages)
    const split = splitMessagesForCompaction(sourceMessages, { keepTurns: options.keepTurns })
    const reusable = resolveReusableSummary(sourceMessages, split)

    if (!reusable) {
      const hasExistingSummary = sourceMessages.some(isCompactSummaryMessage)
      if (split.compactRange.length === 0 || (!hasExistingSummary && sourceMessages.length < 2)) {
        return replyNotEnoughHistory()
      }
    }

    let result
    if (reusable) {
      result = {
        skipped: false,
        summary: reusable.summary,
        keepTurns: options.keepTurns,
        recentTail: reusable.recentTail,
        finalApproxChars: reusable.summary.length + approximateMessagesChars(reusable.recentTail),
      }
    } else {
      setCompactionNotice(session, {
        phase: COMPACTION_NOTICE_PHASES.SUMMARIZING,
        source: 'summary',
        requestedAt: new Date().toISOString(),
      }, emitSessionEvent)

      let inlineCards = []
      if (sourceMessages.some((message) => assistantMessageHasPotentialInlineCards(message))) {
        try {
          const { listSessionInlineCards } = await import('./inline-cards/repository.mjs')
          inlineCards = listSessionInlineCards(sessionScopeTarget(session))
        } catch {
          inlineCards = []
        }
      }
      result = await compactConversation({
        messages: sourceMessages,
        model: session.model,
        thinkingLevel: session.thinkingLevel,
        getApiKey: session.getApiKey,
        keepTurns: options.keepTurns,
        inlineCards,
      })

      if (result.skipped) return replyNotEnoughHistory()
    }

    await saveCompactBackup(session.sessionId, originalMessages)

    const reduction = estimateTokenReduction(
      approximateMessagesChars(originalMessages),
      result.finalApproxChars,
    )
    const summaryMessage = userTextMessage([
      'The previous conversation has been compacted. Treat the following summary as the authoritative replacement for earlier history. If information is missing, ask for clarification instead of guessing.',
      '',
      '<compact_summary>',
      result.summary,
      '</compact_summary>',
    ].join('\n'), compactionMessageDetails('summary'))
    const notice = assistantTextMessage([
      `已基于当前对话创建压缩后的新对话：原 ${originalMessages.length} 条消息 → ${result.recentTail.length + 2} 条消息。`,
      `当前原对话已完整保留，保留最近 ${result.keepTurns} 个用户回合原文，估算新对话上下文减少约 ${reduction}%。`,
      '压缩前历史已保存到本地备份。',
    ].join('\n'), session.model, compactionMessageDetails('notice'))

    const compactedMessages = [summaryMessage, notice, ...result.recentTail]
    const compactedTitle = compactedSessionTitle(session.title)
    const compactedSessionId = randomUUID()
    const compactedSession = await createAgent(compactedSessionId, {
      scope: session.scope,
      projectId: session.projectId,
      accessMode: session.accessMode,
      yoloMode: session.yoloMode,
      model: session.model,
      modelRef: session.modelRef,
      modelAccessContext: session.modelAccessContext,
      resolvePersistedModel: true,
      thinkingLevel: session.thinkingLevel,
      messages: compactedMessages,
      title: compactedTitle,
      titleSource: 'fallback',
      createdAt: new Date().toISOString(),
    })
    updateSessionMessages(compactedSession, compactedMessages)
    await persistSession(compactedSession)

    session.status = sourceStatus
    session.startedAt = sourceStartedAt
    session.finishedAt = sourceFinishedAt
    session.agent.state.isStreaming = false
    session.agent.state.streamingMessage = undefined
    session.agent.state.errorMessage = sourceErrorMessage
    await persistSession(session)

    const messages = session.agent.state.messages
    emitSessionEvent(session, { type: 'agent_end', messages })
    emitSessionEvent(session, {
      type: 'session_forked',
      sourceSessionId: session.sessionId,
      targetSessionId: compactedSessionId,
      title: compactedSession.title,
      createdAt: compactedSession.createdAt,
      scope: compactedSession.scope,
      projectId: compactedSession.projectId,
      messages: compactedSession.agent.state.messages,
    })
    emitSessionEvent(compactedSession, { type: 'message_end', messages: compactedSession.agent.state.messages })
    emitSessionEvent(compactedSession, { type: 'agent_end', messages: compactedSession.agent.state.messages })
    scheduleSessionTitleGeneration(compactedSession, userTextMessage(result.summary))
    return { sessionId: session.sessionId, status: session.status, compactedSessionId }
  } catch (err) {
    const errorMessage = err?.message || 'Conversation compaction failed'
    session.agent.state.messages = [
      ...session.agent.state.messages,
      initialUserMessage,
      assistantTextMessage(`Conversation compaction failed: ${errorMessage}`, session.model),
    ]
    finishManualSessionRun(session, 'error', errorMessage)
    await persistSession(session)
    const messages = session.agent.state.messages
    emitSessionEvent(session, { type: 'error', error: errorMessage })
    emitSessionEvent(session, { type: 'agent_end', messages, errorMessage })
    return { sessionId: session.sessionId, status: session.status }
  } finally {
    clearCompactionNotice(session, emitSessionEvent)
  }
}

/**
 * 同步压缩：会话空闲时由 `POST /api/agents/:id/compact` 触发。
 *
 * 和 `/compact` 斜杠命令的区别在**失败怎么表达**：斜杠命令的唯一回执是对话
 * 本身，所以它必须往消息里插一条 assistant 文本；这里的调用方是脚本，结论
 * 走 HTTP 响应，会话不该被一条「历史不够」的系统提示污染。
 *
 * 摘要会作为一条 `quickforgeCompaction` 消息插在压缩点，调用方拿到的是
 * 结构化结果（压缩前后用量 + 摘要正文），可以直接转述给人。
 */
export async function compactSessionNow(session, { usage: usageHint, reason = 'agent_compact' } = {}) {
  if (!session?.agent?.state) return { compacted: false, reason: 'session_not_found' }
  if (session.agent.state.isStreaming || session.abortPending) {
    return { compacted: false, reason: 'generation_running', usage: getSessionContextUsage(session) }
  }

  const messages = session.agent.state.messages.slice()
  const usage = usageHint ?? getSessionContextUsage(session)
  const settings = await readAutoCompactSettings().catch(() => DEFAULT_AUTO_COMPACT_SETTINGS)

  resetIdleTimer(session)
  session.status = 'running'
  session.startedAt = session.startedAt ?? new Date().toISOString()
  session.finishedAt = null
  session.agent.state.isStreaming = true
  session.agent.state.errorMessage = undefined
  emitSessionEvent(session, { type: 'agent_start' })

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
      reason,
      summaryIntro: FORCE_COMPACT_SUMMARY_INTRO,
      onBeforePersist: () => finishManualSessionRun(session, 'idle'),
    })

    if (!result.compacted) {
      finishManualSessionRun(session, 'idle')
      await persistSession(session)
      const unchanged = session.agent.state.messages
      emitSessionEvent(session, { type: 'message_end', messages: unchanged })
      emitSessionEvent(session, { type: 'agent_end', messages: unchanged })
      return { compacted: false, reason: result.reason || 'skipped', usage }
    }

    const nextMessages = session.agent.state.messages
    emitSessionEvent(session, { type: 'message_end', messages: nextMessages })
    emitSessionEvent(session, { type: 'agent_end', messages: nextMessages })
    return {
      compacted: true,
      reason,
      summary: result.result?.summary ?? null,
      usageBefore: usage,
      usageAfter: estimateSessionContextUsage(session, nextMessages),
    }
  } catch (error) {
    const errorMessage = error?.message || 'Conversation compaction failed'
    finishManualSessionRun(session, 'error', errorMessage)
    await persistSession(session)
    const nextMessages = session.agent.state.messages
    emitSessionEvent(session, { type: 'error', error: errorMessage })
    emitSessionEvent(session, { type: 'agent_end', messages: nextMessages, errorMessage })
    return { compacted: false, reason: 'error', error: errorMessage }
  } finally {
    clearCompactionNotice(session, emitSessionEvent)
  }
}

export async function compactSession(session, initialUserMessage, compactOptions) {
  if (session.agent.state.isStreaming) {
    session.agent.state.messages = [
      ...session.agent.state.messages,
      initialUserMessage,
      assistantTextMessage('Cannot compact while a generation is still running. Stop it or wait until it finishes, then run /compact again.', session.model),
    ]
    await persistSession(session)
    const messages = session.agent.state.messages
    emitSessionEvent(session, { type: 'message_end', messages })
    emitSessionEvent(session, { type: 'agent_end', messages })
    return { sessionId: session.sessionId, status: session.status }
  }

  const args = String(compactOptions?.args || '').trim()
  if (args) {
    session.agent.state.messages = [
      ...session.agent.state.messages,
      initialUserMessage,
      assistantTextMessage('Unsupported /compact option(s). Supported usage: /compact', session.model),
    ]
    session.status = 'idle'
    session.finishedAt = new Date().toISOString()
    await persistSession(session)
    const messages = session.agent.state.messages
    emitSessionEvent(session, { type: 'message_end', messages })
    emitSessionEvent(session, { type: 'agent_end', messages })
    return { sessionId: session.sessionId, status: session.status }
  }

  resetIdleTimer(session)
  session.status = 'running'
  session.startedAt = session.startedAt ?? new Date().toISOString()
  session.finishedAt = null
  session.agent.state.isStreaming = true
  session.agent.state.errorMessage = undefined
  emitSessionEvent(session, { type: 'agent_start' })

  try {
    const messages = session.agent.state.messages.slice()
    const settings = await readAutoCompactSettings().catch(() => DEFAULT_AUTO_COMPACT_SETTINGS)
    const usage = getSessionContextUsage(session)
    setCompactionNotice(session, {
      phase: COMPACTION_NOTICE_PHASES.SUMMARIZING,
      usage,
      thresholdPercent: settings.thresholdPercent,
      requestedAt: new Date().toISOString(),
    }, emitSessionEvent)
    const result = await compactSessionInPlace({
      session,
      messages,
      usage,
      thresholdPercent: settings.thresholdPercent,
      emitSessionEvent,
      persistSession,
      reason: 'manual_compact',
      onBeforePersist: () => {
        finishManualSessionRun(session, 'idle')
      },
    })

    if (!result.compacted) {
      session.agent.state.messages = [
        ...messages,
        initialUserMessage,
        assistantTextMessage('Not enough earlier history to compact. Continue chatting and run /compact again later.', session.model),
      ]
      finishManualSessionRun(session, 'idle')
      await persistSession(session)
      const nextMessages = session.agent.state.messages
      emitSessionEvent(session, { type: 'message_end', messages: nextMessages })
      emitSessionEvent(session, { type: 'agent_end', messages: nextMessages })
      return { sessionId: session.sessionId, status: session.status }
    }

    const nextMessages = session.agent.state.messages
    emitSessionEvent(session, { type: 'message_end', messages: nextMessages })
    emitSessionEvent(session, { type: 'agent_end', messages: nextMessages })
    return { sessionId: session.sessionId, status: session.status }
  } catch (err) {
    const errorMessage = err?.message || 'Conversation compaction failed'
    session.agent.state.messages = [
      ...session.agent.state.messages,
      initialUserMessage,
      assistantTextMessage(`Conversation compaction failed: ${errorMessage}`, session.model),
    ]
    finishManualSessionRun(session, 'error', errorMessage)
    await persistSession(session)
    const messages = session.agent.state.messages
    emitSessionEvent(session, { type: 'error', error: errorMessage })
    emitSessionEvent(session, { type: 'agent_end', messages, errorMessage })
    return { sessionId: session.sessionId, status: session.status }
  } finally {
    clearCompactionNotice(session, emitSessionEvent)
  }
}

export async function clearSession(session) {
  if (session.agent.state.isStreaming) {
    session.agent.state.messages = [
      ...session.agent.state.messages,
      assistantTextMessage('Cannot clear while a generation is still running. Stop it or wait until it finishes, then run /clear again.', session.model),
    ]
    await persistSession(session)
    const messages = session.agent.state.messages
    emitSessionEvent(session, { type: 'message_end', messages })
    emitSessionEvent(session, { type: 'agent_end', messages })
    return { sessionId: session.sessionId, status: session.status }
  }

  updateSessionMessages(session, [])
  resetSessionCompaction(session)
  session.authorizedExternalReadPaths = []
  session.status = 'idle'
  session.startedAt = null
  session.finishedAt = new Date().toISOString()
  if (isBotOwnedSessionId(session.sessionId)) {
    const bot = await findBotBySessionId(session.sessionId).catch(() => null)
    if (bot?.name) {
      session.title = bot.name
      session.titleSource = 'manual'
    }
  } else {
    session.title = 'New chat'
    session.titleSource = 'default'
  }
  session.titleGenerationId += 1
  session.agent.state.isStreaming = false
  session.agent.state.streamingMessage = undefined
  session.agent.state.errorMessage = undefined

  await persistSession(session)
  const messages = session.agent.state.messages
  emitSessionEvent(session, { type: 'message_end', messages })
  emitSessionEvent(session, { type: 'agent_end', messages })
  emitSessionEvent(session, { type: 'title_updated', title: session.title })
  return { sessionId: session.sessionId, status: session.status, cleared: true }
}
