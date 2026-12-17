import type { AgentMessage, ThinkingLevel } from '@earendil-works/pi-agent-core'
import type { Api, Model } from '@earendil-works/pi-ai'
import { agentAccessModeFromYoloMode, agentAccessModeToYoloMode, normalizeAgentAccessMode } from '@/lib/agent-access-mode'
import { normalizeGoalState } from '@/lib/goal'
import { logger } from '@/lib/logger'
import {
  applyMessageLogOp,
  createMessageLogWindow,
  type MessageLogApplyResult,
  type MessageLogOp,
} from '../message-log'
import type { SessionLeaseSnapshot } from '../session-lease-client'
import type { ServerAgentConfig, ServerAgentStateSnapshot } from '../server-agent-types'
import type { ServerAgentState } from './core'

/** 构建带 `thinkingLevel` 变更代理的初始 agent 状态对象。 */
export function createInitialAgentState(
  init: NonNullable<ServerAgentConfig['initialState']>,
  isSyncingThinkingLevel: () => boolean,
  onThinkingLevelChange: (level: ThinkingLevel) => void,
): ServerAgentState {
  const accessMode = normalizeAgentAccessMode(init.accessMode, agentAccessModeFromYoloMode(init.yoloMode))
  const rawState: ServerAgentState = {
    systemPrompt: init.systemPrompt ?? '',
    model: init.model ?? null as unknown as Model<Api>,
    thinkingLevel: (init.thinkingLevel ?? 'off') as ThinkingLevel,
    messages: init.messages?.slice() ?? [],
    tools: init.tools ?? [],
    accessMode,
    yoloMode: agentAccessModeToYoloMode(accessMode),
    isStreaming: init.isStreaming ?? false,
    streamingMessage: undefined as AgentMessage | undefined,
    pendingToolCalls: new Set(init.pendingToolCalls ?? []),
    backgroundCommands: init.backgroundCommands ?? [],
    errorMessage: init.errorMessage as string | undefined,
    contextCompaction: init.contextCompaction ?? null,
    contextUsage: init.contextUsage ?? null,
    compactionNotice: init.compactionNotice ?? null,
    pendingToolApproval: init.pendingToolApproval ?? null,
    pendingAsk: init.pendingAsk ?? null,
    persistDegraded: init.persistDegraded === true ? true : undefined,
    goal: normalizeGoalState(init.goal),
    worktree: init.worktree ?? null,
    executionTarget: init.executionTarget ?? null,
    remote: init.remote ?? null,
  }

  return new Proxy(rawState, {
    set: (target, prop, value) => {
      const oldValue = target[prop as keyof typeof target]
      ;(target as unknown as Record<string | symbol, unknown>)[prop] = value
      if (prop === 'thinkingLevel' && !isSyncingThinkingLevel() && value !== oldValue) {
        onThinkingLevelChange(value as ThinkingLevel)
      }
      return true
    },
  })
}

/** 将会话运行态字段清空到初始空闲状态。 */
export function resetAgentState(state: ServerAgentState): void {
  state.messages = []
  state.errorMessage = undefined
  state.isStreaming = false
  state.streamingMessage = undefined
  state.pendingToolCalls = new Set()
  state.pendingToolApproval = null
  state.compactionNotice = null
  state.goal = null
}

/** 比较两份会话写租约快照是否完全等价，用于去重同值广播。 */
export function isSameSessionLeaseSnapshot(
  previous: SessionLeaseSnapshot | undefined,
  next: SessionLeaseSnapshot,
): boolean {
  return Boolean(
    previous
    && previous.status === next.status
    && previous.holder === next.holder
    && previous.isOwner === next.isOwner
    && previous.degraded === next.degraded
    && previous.expiresAt === next.expiresAt
    && previous.failure === next.failure
    && previous.failureStatus === next.failureStatus,
  )
}

/** 管理本地消息窗口坐标（`baseSeq` / `logVersion`）并与 `state.messages` 成对更新。 */
export class MessageWindowCoordinates {
  baseSeq = 0
  logVersion = 0

  applySnapshot(snapshot: ServerAgentStateSnapshot): void {
    const messageCount = Array.isArray(snapshot.messages) ? snapshot.messages.length : 0
    const summaryCount = typeof snapshot.messagesSummary?.count === 'number' ? snapshot.messagesSummary.count : undefined
    this.baseSeq = typeof snapshot.messagesAfter === 'number'
      ? snapshot.messagesAfter
      : (summaryCount !== undefined && summaryCount > messageCount ? summaryCount - messageCount : 0)
    this.logVersion = typeof snapshot.logVersion === 'number' ? snapshot.logVersion : 0
  }

  applyOp(
    state: ServerAgentState,
    op: MessageLogOp<AgentMessage>,
    sessionId: string,
    onGap: () => void,
  ): MessageLogApplyResult<AgentMessage> {
    const window = createMessageLogWindow(this.baseSeq, state.messages, this.logVersion)
    const result = applyMessageLogOp(window, op)
    if (result.outcome === 'gap') {
      logger.debug(`[message-log] gap at seq ${result.gapFrom ?? 0}; forcing reconcile`, { sessionId })
      onGap()
      return result
    }
    this.logVersion = result.window.logVersion
    if (result.outcome === 'applied') {
      this.baseSeq = result.window.baseSeq
      state.messages = result.window.messages
    }
    return result
  }

  endSeq(messages: AgentMessage[]): number {
    return this.baseSeq + messages.length
  }

  reset(): void {
    this.baseSeq = 0
    this.logVersion = 0
  }
}
