import type { ThinkingLevel } from '@earendil-works/pi-agent-core'
import { agentAccessModeFromYoloMode, agentAccessModeToYoloMode, normalizeAgentAccessMode } from '@/lib/agent-access-mode'
import { normalizeGoalState } from '@/lib/goal'
import { fetchJsonWithTimeout } from '../server-agent-http'
import type { ServerAgentStateSnapshot } from '../server-agent-types'
import type { ServerAgentCore } from './core'
import { STATE_REQUEST_TIMEOUT_MS } from './core'
import { jsonValuesEqual } from './sse-state-frame'

const STATUS_REQUEST_TIMEOUT_MS = 10000

/**
 * `/status` 轻量探测的执行体（原 `ServerAgent._doRefreshStatusFromServer`，
 * 逐字迁出；并发去重由类上的包装方法负责）。
 */
export async function doRefreshStatusFromServer(core: ServerAgentCore) {
  const url = `${core.baseUrl}/api/agents/${encodeURIComponent(core.sessionId)}/status`
  try {
    const { response: res, body: status } = await fetchJsonWithTimeout<{
      stateVersion?: number
      isStreaming?: boolean
      status?: string
      errorMessage?: string
      persistDegraded?: boolean
    }>(url, STATUS_REQUEST_TIMEOUT_MS)
    if (!res.ok) {
      if (res.status === 404 && core.state.isStreaming) {
        core.pendingPrompt = false
        core.applyServerStreaming(false)
        core.stopStateWatchdog()
        core.emitToListeners({ type: 'agent_end', messages: core.state.messages })
      }
      return
    }

    const typedStatus = status ?? {}
    core.lastSseEventAt = Date.now()
    if (typedStatus.persistDegraded !== undefined) {
      core.state.persistDegraded = typedStatus.persistDegraded === true ? true : undefined
    }

    const serverStateVersion = typeof typedStatus.stateVersion === 'number' && Number.isFinite(typedStatus.stateVersion)
      ? typedStatus.stateVersion
      : core.lastServerStateVersion

    if (typedStatus.isStreaming === false) {
      const wasStreaming = core.state.isStreaming
      core.stopStateWatchdog()
      core.pendingPrompt = false
      await core.refreshStateFromServer({ notify: true, forceMessages: true })
      if (wasStreaming && core.state.isStreaming) {
        core.applyServerStreaming(false)
        core.state.streamingMessage = undefined
        core.state.pendingToolApproval = null
        core.state.pendingAsk = null
        core.emitToListeners({ type: 'agent_end', messages: core.state.messages })
      }
      return
    }

    if (typedStatus.isStreaming === true) {
      core.applyServerStreaming(true)
      core.state.errorMessage = typedStatus.errorMessage
    }

    if (serverStateVersion > core.lastServerStateVersion) {
      await core.refreshStateFromServer({ notify: true, forceMessages: true })
    }
  } catch {
    // Keep the watchdog alive; EventSource may recover on its own.
  }
}

/**
 * `/state` 全量快照刷新的执行体（原 `ServerAgent._doRefreshStateFromServer`，
 * 逐字迁出；并发去重由类上的包装方法负责）。
 */
export async function doRefreshStateFromServer(core: ServerAgentCore, options?: { notify?: boolean; forceMessages?: boolean }) {
  const url = `${core.baseUrl}/api/agents/${encodeURIComponent(core.sessionId)}/state`
  try {
    const versionBeforeFetch = core.stateVersion
    const goalSeqBeforeFetch = core.goalStateController.capture()
    const { response: res, body } = await fetchJsonWithTimeout<ServerAgentStateSnapshot>(url, STATE_REQUEST_TIMEOUT_MS)
    if (!res.ok) {
      if (res.status === 404 && core.state.isStreaming) {
        core.pendingPrompt = false
        core.applyServerStreaming(false)
        core.stopStateWatchdog()
        core.emitToListeners({ type: 'agent_end', messages: core.state.messages })
      }
      return
    }
    const state = body ?? {}
    const serverStateVersion = typeof state.stateVersion === 'number' && Number.isFinite(state.stateVersion)
      ? state.stateVersion
      : undefined
    if (serverStateVersion !== undefined && serverStateVersion < core.lastServerStateVersion) {
      core.goalStateController.adoptNewerRevision(state.goal, goalSeqBeforeFetch)
      return
    }

    if (versionBeforeFetch !== core.stateVersion) {
      core.goalStateController.adoptNewerRevision(state.goal, goalSeqBeforeFetch)
      return
    }
    const versionMatchesLocal = serverStateVersion !== undefined && serverStateVersion === core.lastServerStateVersion
    if (serverStateVersion !== undefined) {
      core.lastServerStateVersion = serverStateVersion
    }

    const snapshotBaseSeq = typeof state.messagesAfter === 'number' ? state.messagesAfter : 0
    const serverTotal = typeof state.messagesSummary?.count === 'number'
      ? state.messagesSummary.count
      : snapshotBaseSeq + (state.messages?.length ?? 0)
    const localEnd = core.localMessageEndSeq()
    const shouldReplaceMessages = Boolean(
      state.messages
        && (
          options?.forceMessages
          || serverTotal > localEnd
          || (!core.state.isStreaming && serverTotal === localEnd)
        ),
    )
    if (shouldReplaceMessages && state.messages) {
      const changed = snapshotBaseSeq !== core.messageBaseSeq
        || JSON.stringify(core.state.messages) !== JSON.stringify(state.messages)
      if (changed) {
        core.applyLog({
          kind: 'snapshot',
          baseSeq: snapshotBaseSeq,
          messages: state.messages,
          logVersion: state.logVersion,
        })
        core.stateVersion++
        core.notifyMessageMetadataChanged()
      }
      core.state.contextUsage = state.contextUsage !== undefined ? state.contextUsage : null
    } else if (!state.messages && state.messagesSummary) {
      core.acceptGoalIterationMarkerSnapshot(state.goalIterationMarkers)
      const summaryCount = state.messagesSummary.count
      if (!options?.forceMessages && versionMatchesLocal
        && typeof summaryCount === 'number' && summaryCount === core.localMessageEndSeq()) {
        // Unchanged server version + matching summary count: the local
        // message list (e.g. hydrated from the snapshot cache) is already
        // in sync — skip the /messages fetch. forceMessages keeps the
        // explicit syncState behaviour unchanged.
      } else {
        await core.reconcileMessagesFromSummary(state.messagesSummary, state.goalIterationMarkers, options?.forceMessages)
      }
    }
    if (state.messages) core.acceptFullGoalIterationMarkerSnapshot(state.messages)
    if (state.systemPrompt !== undefined) {
      core.state.systemPrompt = state.systemPrompt
    }
    if (state.model) {
      core.state.model = state.model
    }
    if (state.thinkingLevel) {
      core.syncingThinkingLevel = true
      core.state.thinkingLevel = state.thinkingLevel as ThinkingLevel
      core.syncingThinkingLevel = false
    }
    const previousAccessMode = core.state.accessMode
    const previousExecutionTarget = core.state.executionTarget ?? null
    const previousRemote = core.state.remote ?? null
    if (state.accessMode !== undefined || state.yoloMode !== undefined) {
      const nextAccessMode = normalizeAgentAccessMode(state.accessMode, agentAccessModeFromYoloMode(state.yoloMode))
      core.state.accessMode = nextAccessMode
      core.state.yoloMode = agentAccessModeToYoloMode(nextAccessMode)
    }
    if (state.tools) {
      core.state.tools = state.tools
    }
    if (state.contextCompaction !== undefined) {
      core.state.contextCompaction = state.contextCompaction
    }
    if (state.contextUsage !== undefined) {
      core.state.contextUsage = state.contextUsage
    }
    core.state.compactionNotice = state.compactionNotice ?? null
    if (state.pendingToolApproval !== undefined) {
      core.state.pendingToolApproval = state.pendingToolApproval
    }
    if (state.pendingAsk !== undefined) {
      core.state.pendingAsk = state.pendingAsk
    }
    if (state.pendingToolCalls !== undefined) {
      core.state.pendingToolCalls = new Set(state.pendingToolCalls)
    }
    core.state.persistDegraded = state.persistDegraded === true ? true : undefined
    if (state.source !== undefined) {
      core.sessionSource = state.source || undefined
    }
    if (typeof state.title === 'string' && state.title.trim() && state.title !== core.title) {
      core.title = state.title
      core.emitToListeners({ type: 'title_updated', title: state.title, titleSource: state.titleSource })
    }
    if (state.worktree !== undefined) {
      core.state.worktree = state.worktree ?? null
    }
    if (state.executionTarget !== undefined) {
      core.state.executionTarget = state.executionTarget ?? null
    }
    if (state.remote !== undefined) {
      core.state.remote = state.remote ?? null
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
    if (state.goal !== undefined) {
      const goalResult = core.goalStateController.adopt(normalizeGoalState(state.goal), goalSeqBeforeFetch)
      if (goalResult.changed) core.notifyGoalChanged()
    }
    if (state.isStreaming !== undefined) {
      const wasStreaming = core.state.isStreaming
      const adopted = core.applyServerStreaming(Boolean(state.isStreaming))
      if (adopted && state.isStreaming) {
        core.state.errorMessage = undefined
        if (!wasStreaming) {
          core.emitToListeners({ type: 'agent_start' })
        }
      } else if (adopted) {
        core.stopStateWatchdog()
        core.state.pendingToolApproval = null
        core.state.pendingAsk = null
      }
      if (adopted && options?.notify && wasStreaming && !state.isStreaming) {
        core.stateVersion++
        core.emitToListeners({ type: 'agent_end', messages: core.state.messages })
        return
      }
    }
    if (options?.notify) {
      if (state.isStreaming && shouldReplaceMessages) {
        const message = core.state.messages[core.state.messages.length - 1]
        if (message) {
          core.emitToListeners({ type: 'message_update', message })
        }
      } else if (!state.isStreaming) {
        core.emitToListeners({ type: 'message_end' })
      }
    }
  } catch {
    // ignore
  }
}
