import type { ThinkingLevel } from '@earendil-works/pi-agent-core'
import { agentAccessModeFromYoloMode, agentAccessModeToYoloMode, normalizeAgentAccessMode } from '@/lib/agent-access-mode'
import { normalizeGoalState } from '@/lib/goal'
import type { ServerAgentStateSnapshot } from '../server-agent-types'
import type { ServerAgentCore } from './core'

/**
 * SSE `state` 帧：整份权威快照的采纳（原 `handleSseEvent` 的 `case 'state'`，
 * 逐字迁出）。返回是否继续把原始帧转发给订阅者（state 帧从不转发）。
 */
export function handleStateFrame(core: ServerAgentCore, event: Record<string, unknown>): boolean {
  const s = event as ServerAgentStateSnapshot
  if (s.source !== undefined) {
    core.sessionSource = s.source || undefined
  }
  if (typeof s.title === 'string' && s.title.trim() && s.title !== core.title) {
    core.title = s.title
    core.emitToListeners({ type: 'title_updated', title: s.title, titleSource: s.titleSource })
  }
  if (s.systemPrompt !== undefined) {
    core.state.systemPrompt = s.systemPrompt
  }
  let metadataNotified = false
  if (s.messages) {
    const snapshotBaseSeq = typeof s.messagesAfter === 'number' ? s.messagesAfter : 0
    const serverTotal = typeof s.messagesSummary?.count === 'number'
      ? s.messagesSummary.count
      : snapshotBaseSeq + s.messages.length
    const localEnd = core.localMessageEndSeq()
    const acceptSnapshot = serverTotal > localEnd
      || (!core.state.isStreaming && serverTotal === localEnd)
    const changed = snapshotBaseSeq !== core.messageBaseSeq
      || JSON.stringify(core.state.messages) !== JSON.stringify(s.messages)
    if (acceptSnapshot && changed) {
      core.applyLog({
        kind: 'snapshot',
        baseSeq: snapshotBaseSeq,
        messages: s.messages,
        logVersion: s.logVersion,
      })
      core.stateVersion++
      core.notifyMessageMetadataChanged()
      metadataNotified = true
    }
  }
  if (s.messages) core.acceptFullGoalIterationMarkerSnapshot(s.messages)
  if (s.model) {
    core.state.model = s.model
  }
  if (s.thinkingLevel) {
    core.syncingThinkingLevel = true
    core.state.thinkingLevel = s.thinkingLevel as ThinkingLevel
    core.syncingThinkingLevel = false
  }
  if (s.accessMode !== undefined || s.yoloMode !== undefined) {
    const nextAccessMode = normalizeAgentAccessMode(s.accessMode, agentAccessModeFromYoloMode(s.yoloMode))
    core.state.accessMode = nextAccessMode
    core.state.yoloMode = agentAccessModeToYoloMode(nextAccessMode)
  }
  if (s.tools) {
    core.state.tools = s.tools
  }
  if (s.contextCompaction !== undefined) {
    core.state.contextCompaction = s.contextCompaction
  }
  const previousContextUsage = core.state.contextUsage ?? null
  if (s.contextUsage !== undefined) {
    core.state.contextUsage = s.contextUsage
  } else if (s.messages) {
    core.state.contextUsage = null
  }
  const contextUsageChanged = JSON.stringify(previousContextUsage) !== JSON.stringify(core.state.contextUsage ?? null)
  core.state.compactionNotice = s.compactionNotice ?? null
  if (s.pendingToolApproval !== undefined) {
    core.state.pendingToolApproval = s.pendingToolApproval
  }
  if (s.pendingAsk !== undefined) {
    core.state.pendingAsk = s.pendingAsk
  }
  if (s.pendingToolCalls !== undefined) {
    core.state.pendingToolCalls = new Set(s.pendingToolCalls)
  }
  if (s.backgroundCommands !== undefined) {
    core.state.backgroundCommands = s.backgroundCommands
  }
  core.state.persistDegraded = s.persistDegraded === true ? true : undefined
  if (s.goal !== undefined) {
    const goalResult = core.goalStateController.adopt(normalizeGoalState(s.goal))
    if (goalResult.changed) core.notifyGoalChanged()
  }
  let wasStreaming = core.state.isStreaming
  if (s.isStreaming !== undefined) {
    const adopted = core.applyServerStreaming(s.isStreaming)
    if (adopted) {
      if (s.isStreaming) {
        core.startStateWatchdog()
      } else {
        core.stopStateWatchdog()
      }
    } else {
      wasStreaming = false
    }
  }
  if (s.isStreaming === true) {
    core.state.errorMessage = undefined
    core.emitToListeners({ type: 'agent_start' })
  } else if (wasStreaming) {
    core.state.streamingMessage = undefined
    core.state.pendingToolApproval = null
    core.state.pendingAsk = null
    core.stateVersion++
    core.emitToListeners({ type: 'agent_end', messages: core.state.messages })
  }
  if (contextUsageChanged && !metadataNotified) {
    core.notifyMessageMetadataChanged()
  }
  if (!s.messages && s.messagesSummary) {
    core.acceptGoalIterationMarkerSnapshot(s.goalIterationMarkers)
    void core.reconcileMessagesFromSummary(s.messagesSummary, s.goalIterationMarkers, false, 0, s.contextUsage !== undefined)
  }
  return false
}
