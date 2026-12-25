import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { clearSessionLiveToolResults } from '@/lib/live-tool-results-store'
import { toolCallIdsWithoutToolResult, upsertMessage } from '@/lib/tool-execution-events'
import type { ServerAgentContextCompaction, ServerAgentContextUsage } from '../server-agent-types'
import type { ServerAgentCore } from './core'

/**
 * SSE `message_end`（原 `case 'message_end'`，逐字迁出）。
 *
 * 所有转发（含异步收尾路径里的转发）由本函数自行完成，返回 false 表示
 * 分发层不得再次转发。
 */
export function handleMessageEnd(core: ServerAgentCore, event: Record<string, unknown>): boolean {
  const msgEvent = event as { message?: AgentMessage; messages?: AgentMessage[]; messagesAfter?: number; messagesIncremental?: boolean; messagesSummary?: { count?: number; logVersion?: number }; logVersion?: number; contextUsage?: ServerAgentContextUsage | null }
  core.state.streamingMessage = undefined
  if (msgEvent.message) {
    const logVersion = msgEvent.logVersion ?? msgEvent.messagesSummary?.logVersion
    if (logVersion !== undefined) core.messageLogVersion = logVersion
    core.state.messages = upsertMessage(core.state.messages, msgEvent.message)
    const pendingIds = toolCallIdsWithoutToolResult(msgEvent.message, core.state.messages)
    if (pendingIds.length) {
      core.state.pendingToolCalls = new Set([...core.state.pendingToolCalls, ...pendingIds])
    }
    core.replayGoalIterationMarkers()
    core.state.contextUsage = msgEvent.contextUsage !== undefined ? msgEvent.contextUsage : null
    core.stateVersion++
    core.forwardWireEvent(event)
    return false
  }
  if (msgEvent.messagesIncremental) {
    core.applyLog({
      kind: 'append',
      after: typeof msgEvent.messagesAfter === 'number' ? msgEvent.messagesAfter : core.localMessageEndSeq(),
      messages: msgEvent.messages ?? [],
      logVersion: msgEvent.logVersion,
    })
    if (typeof msgEvent.messagesSummary?.count === 'number' && msgEvent.messagesSummary.count > core.localMessageEndSeq()) {
      void core.reconcileMessagesFromSummary(msgEvent.messagesSummary, undefined, true).finally(() => {
        core.forwardWireEvent(event)
      })
      return false
    }
    core.replayGoalIterationMarkers()
    core.state.contextUsage = msgEvent.contextUsage !== undefined ? msgEvent.contextUsage : null
    core.stateVersion++
    core.forwardWireEvent(event)
    return false
  }
  if (msgEvent.messages && msgEvent.messages.length >= core.state.messages.length) {
    core.applyLog({
      kind: 'snapshot',
      baseSeq: typeof msgEvent.messagesAfter === 'number' ? msgEvent.messagesAfter : 0,
      messages: msgEvent.messages,
      logVersion: msgEvent.logVersion,
    })
    core.replayGoalIterationMarkers()
    core.state.contextUsage = msgEvent.contextUsage !== undefined ? msgEvent.contextUsage : null
    core.stateVersion++
    core.forwardWireEvent(event)
    return false
  }
  if (msgEvent.messagesSummary) {
    void core.reconcileMessagesFromSummary(msgEvent.messagesSummary).finally(() => {
      core.forwardWireEvent(event)
    })
    return false
  }
  void core.refreshStateFromServer().finally(() => {
    core.forwardWireEvent(event)
  })
  return false
}

/**
 * SSE `turn_end`（原 `case 'turn_end'`，逐字迁出）。
 *
 * 所有转发（含异步收尾路径里的转发）由本函数自行完成，返回 false 表示
 * 分发层不得再次转发。
 */
export function handleTurnEnd(core: ServerAgentCore, event: Record<string, unknown>): boolean {
  const msgEvent = event as { messages?: AgentMessage[]; messagesAfter?: number; logVersion?: number; contextUsage?: ServerAgentContextUsage | null }
  core.state.streamingMessage = undefined
  if (msgEvent.messages && msgEvent.messages.length >= core.state.messages.length) {
    core.applyLog({
      kind: 'snapshot',
      baseSeq: typeof msgEvent.messagesAfter === 'number' ? msgEvent.messagesAfter : 0,
      messages: msgEvent.messages,
      logVersion: msgEvent.logVersion,
    })
    core.replayGoalIterationMarkers()
    core.state.contextUsage = msgEvent.contextUsage !== undefined ? msgEvent.contextUsage : null
    core.stateVersion++
    core.forwardWireEvent(event)
    return false
  }
  void core.refreshStateFromServer().finally(() => {
    core.forwardWireEvent(event)
  })
  return false
}

/** SSE `messages_replaced`（原 `case 'messages_replaced'`，逐字迁出）。返回是否继续转发。 */
export function handleMessagesReplaced(core: ServerAgentCore, event: Record<string, unknown>): boolean {
  clearSessionLiveToolResults(core.sessionId)
  const replacedEvent = event as { messages?: AgentMessage[]; messagesAfter?: number; messagesIncremental?: boolean; messagesReplaced?: boolean; messagesSummary?: { count?: number; logVersion?: number }; logVersion?: number; contextCompaction?: ServerAgentContextCompaction | null; contextUsage?: ServerAgentContextUsage | null }
  if (replacedEvent.messagesIncremental) {
    core.applyLog({
      kind: 'append',
      after: typeof replacedEvent.messagesAfter === 'number' ? replacedEvent.messagesAfter : core.localMessageEndSeq(),
      messages: replacedEvent.messages ?? [],
      logVersion: replacedEvent.logVersion,
    })
    core.state.streamingMessage = undefined
    core.stateVersion++
  } else if (replacedEvent.messagesSummary && !Array.isArray(replacedEvent.messages)) {
    void core.reconcileMessagesFromSummary(replacedEvent.messagesSummary)
  } else if (replacedEvent.messages) {
    core.applyLog({
      kind: 'replace',
      baseSeq: typeof replacedEvent.messagesAfter === 'number' ? replacedEvent.messagesAfter : 0,
      messages: replacedEvent.messages,
      logVersion: replacedEvent.logVersion,
    })
    core.state.streamingMessage = undefined
    core.stateVersion++
  }
  core.replayGoalIterationMarkers()
  if (replacedEvent.contextCompaction !== undefined) {
    core.state.contextCompaction = replacedEvent.contextCompaction
  }
  if (replacedEvent.contextUsage !== undefined) {
    core.state.contextUsage = replacedEvent.contextUsage
  } else if (replacedEvent.messages || replacedEvent.messagesIncremental) {
    core.state.contextUsage = null
  }
  return true
}

/**
 * SSE `resync`（原 `case 'resync'`，逐字迁出）。
 *
 * 事件环缺口（断线太久 / 服务端重启）：错过的增量已不可重放，重取一次
 * 权威快照。这是「双端最终一致」的兜底路径，不做节流——该帧本身稀少，
 * 而缺口期间本地可能已经落后很多条。
 */
export function handleResync(core: ServerAgentCore): boolean {
  void core.syncState()
  return false
}
