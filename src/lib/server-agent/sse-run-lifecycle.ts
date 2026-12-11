import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { clearSessionLiveToolResults } from '@/lib/live-tool-results-store'
import { logger } from '@/lib/logger'
import type { ServerAgentContextUsage } from '../server-agent-types'
import type { ServerAgentCore } from './core'

/** SSE `agent_start`（原 `case 'agent_start'`，逐字迁出）。返回是否继续转发。 */
export function handleAgentStart(core: ServerAgentCore): boolean {
  core.applyServerStreaming(true)
  core.state.errorMessage = undefined
  core.state.pendingToolApproval = null
  core.state.pendingAsk = null
  core.startStateWatchdog()
  return true
}

type AgentEndWireEvent = {
  messages?: AgentMessage[]
  messagesAfter?: number
  messagesIncremental?: boolean
  messagesSummary?: { count?: number; logVersion?: number }
  logVersion?: number
  messagesReplaced?: boolean
  errorMessage?: string
  contextUsage?: ServerAgentContextUsage | null
}

/**
 * 异步对账/重拉完成后收尾 `agent_end`：若等待期间代理已销毁、已进入新一轮
 * 或仍存在未确认的新 prompt，则放弃写状态与转发，防止旧回合晚到覆盖新回合。
 */
function finalizeAsyncAgentEnd(
  core: ServerAgentCore,
  event: Record<string, unknown>,
  endEvent: AgentEndWireEvent,
  endGeneration: number,
): void {
  if (core.disposed || core.runGeneration !== endGeneration || !core.applyServerStreaming(false)) {
    logger.info('Ignored a stale async agent_end: run state changed while reconciling', {
      sessionId: core.sessionId,
    })
    return
  }
  core.state.streamingMessage = undefined
  core.state.pendingToolApproval = null
  core.state.pendingAsk = null
  if (endEvent.errorMessage) core.state.errorMessage = endEvent.errorMessage
  core.forwardWireEvent(event)
}

/**
 * SSE `agent_end`（原 `case 'agent_end'`，逐字迁出）。
 *
 * 所有转发（含异步收尾路径里的转发）由本函数自行完成，返回 false 表示
 * 分发层不得再次转发。
 */
export function handleAgentEnd(core: ServerAgentCore, event: Record<string, unknown>): boolean {
  if (!core.applyServerStreaming(false)) {
    logger.info('Ignored a stale agent_end: a newer run has not been confirmed yet', {
      sessionId: core.sessionId,
    })
    return false
  }
  const endGeneration = ++core.runGeneration
  core.stopStateWatchdog()
  clearSessionLiveToolResults(core.sessionId)
  const endEvent = event as AgentEndWireEvent

  if (endEvent.messagesIncremental) {
    core.applyLog({
      kind: 'append',
      after: typeof endEvent.messagesAfter === 'number' ? endEvent.messagesAfter : core.localMessageEndSeq(),
      messages: endEvent.messages ?? [],
      logVersion: endEvent.logVersion,
    })
    const summary = endEvent.messagesSummary
    const summaryCount = summary?.count
    if (summary && typeof summaryCount === 'number' && summaryCount > core.localMessageEndSeq()) {
      void core.reconcileMessagesFromSummary(summary, undefined, true).finally(() => {
        finalizeAsyncAgentEnd(core, event, endEvent, endGeneration)
      })
      return false
    }
    core.replayGoalIterationMarkers()
    core.state.contextUsage = endEvent.contextUsage !== undefined ? endEvent.contextUsage : null
    core.state.streamingMessage = undefined
    core.state.pendingToolApproval = null
    core.state.pendingAsk = null
    if (endEvent.errorMessage) core.state.errorMessage = endEvent.errorMessage
    core.stateVersion++
    core.forwardWireEvent(event)
    return false
  }
  if (endEvent.messagesSummary && (
    !Array.isArray(endEvent.messages)
    || (typeof endEvent.messagesSummary.count === 'number' && endEvent.messagesSummary.count > core.localMessageEndSeq())
  )) {
    void core.reconcileMessagesFromSummary(endEvent.messagesSummary, undefined, true).finally(() => {
      finalizeAsyncAgentEnd(core, event, endEvent, endGeneration)
    })
    return false
  }
  if (endEvent.messages && endEvent.messages.length >= core.state.messages.length) {
    core.applyLog({
      kind: 'snapshot',
      baseSeq: typeof endEvent.messagesAfter === 'number' ? endEvent.messagesAfter : 0,
      messages: endEvent.messages,
      logVersion: endEvent.logVersion,
    })
    core.replayGoalIterationMarkers()
    core.state.contextUsage = endEvent.contextUsage !== undefined ? endEvent.contextUsage : null
    core.state.streamingMessage = undefined
    core.state.pendingToolApproval = null
    core.state.pendingAsk = null
    if (endEvent.errorMessage) core.state.errorMessage = endEvent.errorMessage
    core.stateVersion++
    core.forwardWireEvent(event)
    return false
  }

  void core.refreshStateFromServer({ forceMessages: true }).finally(() => {
    finalizeAsyncAgentEnd(core, event, endEvent, endGeneration)
  })
  return false
}

/** SSE `message_update`（原 `case 'message_update'`，逐字迁出）。返回是否继续转发。 */
export function handleMessageUpdate(core: ServerAgentCore, event: Record<string, unknown>): boolean {
  const updateEvent = event as { message?: AgentMessage }
  if (updateEvent.message) core.state.streamingMessage = updateEvent.message
  core.pendingPrompt = false
  return true
}
