import { agentSessions } from './agent-session-store.mjs'
import { restoreAgent } from './agent-session-lifecycle.mjs'
import { activeGoalStatus } from './goal/engine.mjs'
import { readProjectConfig } from './project-config.mjs'
import {
  updateSessionMessages,
  emitSessionEvent,
  getSessionContextUsage,
} from './agent-session-events.mjs'
import { lastCompactionMessageIndex, syncCompactionIndex } from './auto-compaction.mjs'
import { resetSessionCompaction } from './agent-compaction.mjs'
import { persistSession } from './agent-persistence.mjs'
import { getSessionState } from './agent-manager.mjs'
import { ensureFullyMaterialized } from './agent-session-lifecycle.mjs'
import { inlineCardItemId, sessionScopeTarget } from './inline-cards/parser.mjs'
import { deleteInlineCardsByItemIds } from './inline-cards/repository.mjs'
import { withSessionOperation } from './session-operation-lock.mjs'
import { logger } from './utils/logger.mjs'

function collectAssistantInlineCardItemIds(messages, startIndex) {
  const itemIds = []
  for (let index = startIndex; index < messages.length; index += 1) {
    const message = messages[index]
    if (message?.role !== 'assistant') continue
    itemIds.push(inlineCardItemId(message, index))
  }
  return itemIds
}

/**
 * 回滚起点：删除该索引处的消息及其之后的所有消息。
 *
 * 回滚永远可用，不做「找不到锚点就拒绝」的限制：
 * - 点击 user 消息 → 以它自身为锚点；
 * - 点击其他角色（assistant / toolResult / 孤立轮）→ 回退到本轮开头的 user，
 *   找不到（例如报错产生的孤立轮）就以该消息自身为截断点。
 * 索引会 clamp 到有效范围（UI 窗口数组与权威消息数组可能瞬时错位），
 * 仅当会话没有任何消息或输入不是有限数时返回 -1（无操作）。
 * 与前端 src/lib/message-utils.ts 保持同构。
 */
export function rollbackStartIndexFromMessage(messages, messageIndex) {
  if (!Array.isArray(messages) || messages.length === 0) return -1

  const requested = Number(messageIndex)
  if (!Number.isFinite(requested)) return -1

  const rollbackIndex = Math.max(0, Math.min(Math.trunc(requested), messages.length - 1))
  const message = messages[rollbackIndex]
  if (!message) return -1

  if (message.role === 'user' || message.role === 'user-with-attachments') {
    return rollbackIndex
  }

  for (let index = rollbackIndex - 1; index >= 0; index--) {
    if (messages[index].role === 'user' || messages[index].role === 'user-with-attachments') {
      return index
    }
  }
  return rollbackIndex
}

export async function rollbackSessionMessages(sessionId, rollbackMessageIndex) {
  return withSessionOperation(sessionId, 'rollback', () => rollbackSessionMessagesLocked(sessionId, rollbackMessageIndex))
}

async function rollbackSessionMessagesLocked(sessionId, rollbackMessageIndex) {
  let session = agentSessions.get(sessionId)
  if (!session) session = await restoreAgent(sessionId)
  if (!session) {
    throw Object.assign(new Error('Session not found'), { statusCode: 404 })
  }
  if (session.agent.state.isStreaming || session.abortPending || session.goalRunSettling) {
    throw Object.assign(new Error('Generation is still running. Stop it or wait until it finishes before rolling back.'), {
      statusCode: 409,
      errorCode: 'GENERATION_STILL_RUNNING_BEFORE_ROLLBACK',
    })
  }
  if (activeGoalStatus(session)) {
    throw Object.assign(new Error('This chat has an active goal. Pause or cancel it before rolling back messages.'), {
      statusCode: 409,
      errorCode: 'GOAL_ACTIVE',
    })
  }
  if (session.projectId) {
    const sessionProject = (await readProjectConfig()).projects
      .find((item) => item.id === session.projectId)
    if (sessionProject?.kind === 'bot') {
      throw Object.assign(new Error('bot 的会话是它的长期记忆，不能回滚。'), {
        statusCode: 403,
        errorCode: 'BOT_SESSION_IMMUTABLE',
      })
    }
  }

  await ensureFullyMaterialized(session)
  const messages = Array.isArray(session.agent.state.messages) ? session.agent.state.messages : []
  const rollbackIndex = Math.max(0, rollbackStartIndexFromMessage(messages, rollbackMessageIndex))
  const removedItemIds = collectAssistantInlineCardItemIds(messages, rollbackIndex)

  const nextMessages = messages.slice(0, rollbackIndex)
  updateSessionMessages(session, nextMessages)
  if (removedItemIds.length > 0) {
    session.pendingInlineCardIssues = null
    try {
      deleteInlineCardsByItemIds(sessionScopeTarget(session), removedItemIds)
    } catch (error) {
      logger.warn(`Failed to delete rolled-back inline cards for session ${sessionId}:`, error?.message || error, { sessionId })
    }
  }
  const compactionIndex = lastCompactionMessageIndex(nextMessages)
  const legacyCut = Number(session.contextCompaction?.compactedUpToIndex) || 0
  if (compactionIndex >= 0) {
    syncCompactionIndex(session, compactionIndex, nextMessages.length, nextMessages[compactionIndex])
    session.lastTransformedContextMessages = null
  } else if (session.contextCompaction && legacyCut > 0 && rollbackIndex >= legacyCut) {
    session.lastTransformedContextMessages = null
  } else if (session.contextCompaction) {
    resetSessionCompaction(session)
  }
  session.status = 'idle'
  session.finishedAt = new Date().toISOString()
  await persistSession(session)

  const replacedEvent = {
    type: 'messages_replaced',
    reason: 'rollback',
    rollbackIndex,
    messages: session.agent.state.messages,
    contextCompaction: session.contextCompaction,
    contextUsage: getSessionContextUsage(session),
  }
  emitSessionEvent(session, replacedEvent)

  return { session: getSessionState(sessionId), rollbackIndex }
}
