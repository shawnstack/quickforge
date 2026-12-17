import type { ThinkingLevel } from '@earendil-works/pi-agent-core'
import { agentAccessModeFromYoloMode, agentAccessModeToYoloMode, normalizeAgentAccessMode } from '@/lib/agent-access-mode'
import { normalizeGoalState } from '@/lib/goal'
import { clearSessionLiveToolResults } from '@/lib/live-tool-results-store'
import type { ServerAgentStateSnapshot } from '../server-agent-types'
import type { ServerAgentCore } from './core'

/** 零字符串分配的 JSON 等价比较：按数组从尾到头短路，避开整表 JSON.stringify。 */
export function jsonValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false
    for (let i = a.length - 1; i >= 0; i -= 1) {
      if (!jsonValuesEqual(a[i], b[i])) return false
    }
    return true
  }
  if (Array.isArray(b)) return false
  const recA = a as Record<string, unknown>
  const recB = b as Record<string, unknown>
  const keysA = Object.keys(recA)
  const keysB = Object.keys(recB)
  let definedA = 0
  for (let i = 0; i < keysA.length; i += 1) {
    const key = keysA[i]
    const valA = recA[key]
    if (valA === undefined) continue
    definedA += 1
    if (!jsonValuesEqual(valA, recB[key])) return false
  }
  let definedB = 0
  for (let i = 0; i < keysB.length; i += 1) {
    if (recB[keysB[i]] !== undefined) definedB += 1
  }
  return definedA === definedB
}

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
      || !jsonValuesEqual(core.state.messages, s.messages)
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
  const previousAccessMode = core.state.accessMode
  const previousExecutionTarget = core.state.executionTarget ?? null
  const previousRemote = core.state.remote ?? null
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
  const contextUsageChanged = !jsonValuesEqual(previousContextUsage, core.state.contextUsage ?? null)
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
  if (s.executionTarget !== undefined) {
    core.state.executionTarget = s.executionTarget ?? null
  }
  if (s.remote !== undefined) {
    core.state.remote = s.remote ?? null
  }
  const executionTargetChanged = !jsonValuesEqual(previousExecutionTarget, core.state.executionTarget ?? null)
  const remoteChanged = !jsonValuesEqual(previousRemote, core.state.remote ?? null)
  const accessModeChanged = core.state.accessMode !== previousAccessMode
  if (executionTargetChanged || remoteChanged || accessModeChanged) {
    core.emitToListeners({
      type: 'execution_target_updated',
      executionTarget: core.state.executionTarget ?? null,
      remote: core.state.remote ?? null,
      accessMode: core.state.accessMode,
      yoloMode: core.state.yoloMode,
    })
  }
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
    clearSessionLiveToolResults(core.sessionId)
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
