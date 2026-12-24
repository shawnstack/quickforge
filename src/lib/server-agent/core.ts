import type { AgentMessage, ThinkingLevel } from '@earendil-works/pi-agent-core'
import type { Api, Model } from '@earendil-works/pi-ai'
import type { AgentAccessMode } from '@/lib/agent-access-mode'
import type { GoalState } from '@/lib/goal'
import type { SessionWorktree } from '@/lib/worktree-types'
import type { SshExecutionTarget, SshRemoteInfo } from '@/lib/ssh-types'
import type { GoalStateController } from '../goal-state-controller'
import type { MessageLogApplyResult, MessageLogOp } from '../message-log'
import type { SessionLeaseController } from '../session-lease-controller'
import type { SessionLeaseSnapshot } from '../session-lease-client'
import type { SubagentRunEventPublisher } from '../subagent-run-detail'
import type { WorkflowAgentRunEventPublisher } from '../workflow-agent-run-events'
import type {
  BackgroundCommandSnapshot,
  FileContextReference,
  GoalIterationMarkerSnapshot,
  PromptCapabilitySelection,
  ServerAgentCompactionNotice,
  ServerAgentContextCompaction,
  ServerAgentContextUsage,
  ServerAgentLocalEvent,
  ServerAgentPendingAsk,
  ServerAgentPendingToolApproval,
  ServerAgentWireEvent,
} from '../server-agent-types'

export const STATE_REQUEST_TIMEOUT_MS = 30000

export interface ServerAgentState {
  systemPrompt: string
  model: Model<Api>
  thinkingLevel: ThinkingLevel
  messages: AgentMessage[]
  tools: unknown[]
  accessMode: AgentAccessMode
  yoloMode: boolean
  isStreaming: boolean
  streamingMessage?: AgentMessage
  pendingToolCalls: Set<string>
  backgroundCommands: BackgroundCommandSnapshot[]
  errorMessage?: string
  contextCompaction?: ServerAgentContextCompaction | null
  contextUsage?: ServerAgentContextUsage | null
  compactionNotice?: ServerAgentCompactionNotice | null
  pendingToolApproval?: ServerAgentPendingToolApproval | null
  pendingAsk?: ServerAgentPendingAsk | null
  persistDegraded?: boolean
  sessionLease?: SessionLeaseSnapshot
  goal?: GoalState | null
  worktree?: SessionWorktree | null
  executionTarget?: SshExecutionTarget | null
  remote?: SshRemoteInfo | null
}

export interface ServerAgentCore {
  readonly sessionId: string
  readonly baseUrl: string
  readonly state: ServerAgentState
  sessionSource: string | undefined
  title: string | undefined
  readonly disposed: boolean
  pendingPrompt: boolean
  runGeneration: number
  readonly messageBaseSeq: number
  messageLogVersion: number
  historyRevision: number
  stateVersion: number
  lastServerStateVersion: number
  lastSseEventAt: number
  syncingThinkingLevel: boolean
  messageReconcileRetryTimer: ReturnType<typeof setTimeout> | null
  historyHydrateWaiter: { timer: ReturnType<typeof setTimeout>; resolve: () => void } | null
  latestGoalIterationMarkers: GoalIterationMarkerSnapshot[] | undefined

  readonly goalStateController: GoalStateController
  readonly sessionLeaseController: SessionLeaseController
  readonly subagentRunPublisher: SubagentRunEventPublisher
  readonly workflowAgentRunPublisher: WorkflowAgentRunEventPublisher

  // --- 类提供的单一实现（模块经此调用，不复制逻辑） ---
  canWrite(): boolean
  writeHeaders(): Record<string, string>
  /** `state.isStreaming` 唯一的服务端写入口（含未确认回合规则）。 */
  applyServerStreaming(next: boolean): boolean
  applyLog(op: MessageLogOp<AgentMessage>): MessageLogApplyResult<AgentMessage>
  localMessageEndSeq(): number
  emitToListeners(event: ServerAgentLocalEvent): void
  forwardWireEvent(event: ServerAgentWireEvent): void
  notifyMessageMetadataChanged(): void
  notifyGoalChanged(): void
  noteSseEvent(event: Record<string, unknown>): boolean
  startStateWatchdog(): void
  stopStateWatchdog(): void
  refreshStateFromServer(options?: { notify?: boolean; forceMessages?: boolean }): Promise<void>
  reconcileMessagesFromSummary(summary: { count?: number }, markers?: GoalIterationMarkerSnapshot[], forceMessages?: boolean, retryAttempt?: number, preserveContextUsage?: boolean): Promise<void>
  syncState(): Promise<void>
  acceptGoalIterationMarkerSnapshot(markers?: GoalIterationMarkerSnapshot[]): void
  acceptFullGoalIterationMarkerSnapshot(messages: AgentMessage[], baseSeq?: number): void
  replayGoalIterationMarkers(): void
  prompt(input: string | AgentMessage | AgentMessage[], options?: { messageAlreadyInState?: boolean }): Promise<boolean>
  setNextPromptCapabilities(capabilities: PromptCapabilitySelection[]): void
  setNextPromptContextReferences(references: FileContextReference[], onConsumed?: () => void): void
  /** 原子取出并消费 nextPrompt* / planMode 暂存（含 consumed 回调触发）。 */
  consumePromptStash(): {
    selectedCapabilities: PromptCapabilitySelection[]
    contextReferences: FileContextReference[]
    selectedCommand: { type: 'plan' } | undefined
  }
}
