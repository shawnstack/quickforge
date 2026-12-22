import {
  emitSessionEvent,
  addToolTimingToEvent,
  updateRuntimeToolExecution,
  appendAssistantErrorMessageOnce,
  markLatestAssistantProcessFinished,
} from './agent-session-events.mjs'
import {
  activeGoalStatus,
  failGoalRunOnPersist,
  finishGoalRun,
  recordGoalToolExecution,
  settleDeferredGoalContinuation,
} from './goal/engine.mjs'
import {
  persistSession,
  scheduleSessionPersist,
  flushSessionPersist,
} from './agent-persistence.mjs'
import { agentSessions } from './agent-session-store.mjs'
import { maybeAutoCompactBotSessionByTurns } from './auto-compaction.mjs'
import { isBotOwnedSessionId } from './bots.mjs'
import { clearSessionTurn } from './agent-turn-ids.mjs'
import { resetIdleTimer } from './agent-idle-recycler.mjs'
import { generateAiTitle } from './session-utils.mjs'
import { assistantMessageHasPotentialInlineCards } from './inline-cards/parser.mjs'
import {
  cancelPendingNextIntents,
  finalizeNextIntentsBeforePersistSync,
  scheduleSidecarNextIntents,
} from './next-intents/service.mjs'
import { logger } from './utils/logger.mjs'

async function syncPotentialInlineCards(session, message, messageIndex) {
  if (!assistantMessageHasPotentialInlineCards(message)) return
  const { syncAssistantMessageInlineCards } = await import('./inline-cards/service.mjs')
  await syncAssistantMessageInlineCards(session, message, messageIndex)
}

// Goal continuations are scheduled only from here: after the run's final state
// was persisted successfully. persistSession/flushSessionPersist return null on
// CAS conflict or write failure, which must never lead to another round.
export async function afterGoalRunPersisted(session, persisted, endStatus) {
  if (!session.goalRun && !session.goalContinuationAfterTurn) return
  const promptSettled = session.activePromptPromise
  if (promptSettled) {
    try {
      await promptSettled
    } catch {
      endStatus = 'error'
    }
  }
  if (!session.goalRun) {
    if (!session.goalContinuationAfterTurn) return
    try {
      await settleDeferredGoalContinuation(session, { persisted: Boolean(persisted), status: endStatus })
    } catch (error) {
      logger.error(`Failed to settle deferred goal continuation for session ${session.sessionId}:`, error, { sessionId: session.sessionId })
    }
    return
  }
  if (!persisted) {
    await failGoalRunOnPersist(session)
    return
  }
  try {
    await finishGoalRun(session, { status: endStatus })
  } catch (error) {
    logger.error(`Failed to settle goal run for session ${session.sessionId}:`, error, { sessionId: session.sessionId })
  }
}

/** Bot 会话正常落库且 prompt 循环彻底退出后，按轮次阈值自动执行原地整理。 */
export async function afterBotTurnPersisted(session, persisted, endStatus) {
  if (!persisted || endStatus !== 'idle') return
  if (!isBotOwnedSessionId(session?.sessionId)) return
  if (session.goalRun) return
  const promptSettled = session.activePromptPromise
  if (promptSettled) {
    try {
      await promptSettled
    } catch {
      return
    }
  }
  if (activeGoalStatus(session)) return
  if (agentSessions.get(session.sessionId) !== session) return
  try {
    const result = await maybeAutoCompactBotSessionByTurns({
      session,
      emitSessionEvent,
      persistSession,
      logger,
      isSessionActive: (candidate) => agentSessions.get(candidate.sessionId) === candidate,
    })
    if (result?.compacted) resetIdleTimer(session)
  } catch (error) {
    logger.warn(`Failed to auto compact bot session ${session.sessionId}:`, error?.message || error, {
      sessionId: session.sessionId,
    })
  }
}

function hasAssistantOutput(message) {
  if (message.role !== 'assistant') return false
  const { content } = message
  if (typeof content === 'string') return Boolean(content.trim())
  return Array.isArray(content) && content.some(part =>
    part?.type === 'toolCall' || part?.text?.trim() || part?.thinking?.trim())
}

export function canApplyGeneratedTitle(session, generationId, expectedTitle) {
  return session.titleGenerationId === generationId
    && session.titleSource === 'fallback'
    && session.title === expectedTitle
}

export function scheduleSessionTitleGeneration(session, userMessage) {
  if (session.titleSource !== 'fallback') return
  if (session.titleGenerationPromise && session.titleGenerationPromiseId === session.titleGenerationId) return
  const generationId = ++session.titleGenerationId
  const expectedTitle = session.title
  const promise = generateAiTitle([userMessage], session.model, session.thinkingLevel, session.getApiKey)
    .then(async (aiTitle) => {
      if (!aiTitle || aiTitle === 'New chat') return
      if (!canApplyGeneratedTitle(session, generationId, expectedTitle)) return
      session.title = aiTitle
      session.titleSource = 'ai'
      const persisted = await persistSession(session)
      if (persisted === null) {
        if (session.titleGenerationId === generationId
          && session.title === aiTitle
          && session.titleSource === 'ai') {
          session.title = expectedTitle
          session.titleSource = 'fallback'
        }
        logger.warn(`Failed to persist generated title for session ${session.sessionId}`, { sessionId: session.sessionId })
        return
      }
      emitSessionEvent(session, { type: 'title_updated', title: aiTitle, titleSource: 'ai' })
    })
    .catch((err) => {
      logger.warn(`Title generation failed for session ${session.sessionId}:`, err.message || err, { sessionId: session.sessionId })
    })
    .finally(() => {
      if (session.titleGenerationPromise === promise) {
        session.titleGenerationPromise = null
        session.titleGenerationPromiseId = null
      }
    })
  session.titleGenerationPromise = promise
  session.titleGenerationPromiseId = generationId
}

/**
 * Subscribe to the session agent's lifecycle events and forward them to the
 * session event bus, tracking run status and triggering persistence.
 * Extracted verbatim from createAgent's agent.subscribe wiring; the session's
 * own agent/sessionId are used so the behavior matches the original closure.
 */
export function subscribeAgentSessionEvents(session) {
  const agent = session.agent
  const sessionId = session.sessionId
  agent.subscribe(async (event) => {
    const timedEvent = addToolTimingToEvent(session, event)
    updateRuntimeToolExecution(session, timedEvent)
    if (timedEvent.type === 'tool_execution_end') recordGoalToolExecution(session, timedEvent)
    const eventEndStatus = event.type === 'agent_end'
      ? session.agent.signal?.aborted
        ? 'aborted'
        : session.agent.state.errorMessage
          ? 'error'
          : 'idle'
      : undefined
    let nextIntentsResult = null
    if (timedEvent.type === 'agent_start') {
      cancelPendingNextIntents(session)
    }
    if (timedEvent.type === 'agent_end') {
      const heartbeat = session.activeHeartbeat
      session.activeHeartbeat = null
      if (heartbeat && !event.messages?.some(hasAssistantOutput)) {
        logger.warn('bot heartbeat empty completion', { botId: heartbeat.botId, sessionId, wakeAt: heartbeat.wakeAt })
      } else if (heartbeat && !session.agent.signal?.aborted) {
        const lastAssistant = event.messages.findLast(message => message.role === 'assistant')
        if (lastAssistant && !hasAssistantOutput(lastAssistant)) {
          logger.warn('bot heartbeat tail empty completion', { botId: heartbeat.botId, sessionId, wakeAt: heartbeat.wakeAt })
        }
      }
      markLatestAssistantProcessFinished(agent.state.messages)
      if (session.agent.signal?.aborted) session.agent.state.errorMessage = undefined
      const runError = session.agent.state.errorMessage
      if (runError) {
        agent.state.messages = appendAssistantErrorMessageOnce(agent.state.messages, runError, session.model)
      }
      try {
        nextIntentsResult = finalizeNextIntentsBeforePersistSync(session, { endStatus: eventEndStatus })
      } catch (err) {
        logger.warn(`Failed to finalize next intents for session ${sessionId}:`, err?.message || err, { sessionId })
      }
    }
    const forwardEvent = timedEvent.type === 'agent_end'
      ? {
          ...timedEvent,
          ...(timedEvent.messages ? { messages: agent.state.messages } : {}),
          status: eventEndStatus,
          ...(session.agent.state.errorMessage && timedEvent.errorMessage === undefined ? { errorMessage: session.agent.state.errorMessage } : {}),
        }
      : timedEvent

    const shouldForwardEvent = !(timedEvent.type === 'agent_end' && session.abortEndEmitted)
    if (shouldForwardEvent) {
      emitSessionEvent(session, forwardEvent)
      if (timedEvent.type === 'agent_end' && nextIntentsResult?.signature) {
        emitSessionEvent(session, {
          type: 'next_intents_updated',
          sessionId,
          signature: nextIntentsResult.signature,
          items: nextIntentsResult.items,
          prediction: nextIntentsResult.prediction ?? null,
        })
      }
    }

    if (event.type === 'agent_start') {
      session.abortEndEmitted = false
      session.status = 'running'
      session.startedAt = session.startedAt ?? new Date().toISOString()
      session.finishedAt = null
      if (session.agent.state.messages.length > 0) {
        persistSession(session).catch((err) =>
          logger.error(`Failed to persist session on start ${sessionId}:`, err, { sessionId }),
        )
      }
    }

    if (event.type === 'agent_end') {
      clearSessionTurn(sessionId)
      session.abortPending = false
      session.abortEndEmitted = false
      session.status = eventEndStatus || (session.agent.state.errorMessage ? 'error' : 'idle')
      session.finishedAt = new Date().toISOString()
      session.toolTimings?.clear()
      resetIdleTimer(session)

      flushSessionPersist(session)
        .then((metadata) => {
          const allMessages = session.agent.state.messages || []
          for (let index = allMessages.length - 1; index >= 0; index -= 1) {
            const msg = allMessages[index]
            if (msg?.role === 'user' || msg?.role === 'user-with-attachments') break
            if (msg?.role === 'assistant') {
              syncPotentialInlineCards(session, msg, index).catch((err) => {
                logger.warn(`Failed to sync inline cards on agent_end for session ${sessionId}:`, err?.message || err, { sessionId })
              })
            }
          }
          if (nextIntentsResult?.shouldScheduleSidecar) {
            scheduleSidecarNextIntents(session, {
              signature: nextIntentsResult.signature,
              turnMessages: nextIntentsResult.turnMessages,
              allMessages: nextIntentsResult.allMessages,
              ruleItems: nextIntentsResult.items,
              settings: nextIntentsResult.settings,
              emitSessionEvent,
              scheduleSessionPersist,
            })
          }
          void afterGoalRunPersisted(session, metadata, eventEndStatus)
          void afterBotTurnPersisted(session, metadata, eventEndStatus)
        })
        .catch((err) => {
          logger.error(`Failed to persist session ${sessionId}:`, err, { sessionId })
          void afterGoalRunPersisted(session, null, eventEndStatus)
        })
    }

    if (event.type === 'message_end') {
      const isUserMessage = event.message?.role === 'user' || event.message?.role === 'user-with-attachments'
      const isInitialUserMessage = isUserMessage && (event.isInitialUserMessage === true || session.agent.state.messages.length === 1)
      if (isInitialUserMessage) {
        try {
          const metadata = await flushSessionPersist(session)
          if (metadata && isInitialUserMessage) {
            if (!session.sessionCreatedEmitted) {
              session.sessionCreatedEmitted = true
              emitSessionEvent(session, { type: 'session_created', metadata })
            }
            scheduleSessionTitleGeneration(session, event.message)
          }
        } catch (err) {
          logger.error(`Failed to persist user message for session ${sessionId}:`, err, { sessionId })
        }
      } else {
        scheduleSessionPersist(session)
        if (event.message?.role === 'assistant') {
          const messages = session.agent.state.messages || []
          const messageIndex = messages.lastIndexOf(event.message)
          if (messageIndex >= 0) {
            syncPotentialInlineCards(session, event.message, messageIndex).catch((err) => {
              logger.warn(`Failed to sync inline cards on message_end for session ${sessionId}:`, err?.message || err, { sessionId })
            })
          }
        }
      }
    }
  })
}
