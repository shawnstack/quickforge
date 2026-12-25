import type { AgentEvent, AgentMessage, ThinkingLevel } from '@earendil-works/pi-agent-core'
import type { Api, Model } from '@earendil-works/pi-ai'
import type { AgentAccessMode } from '@/lib/agent-access-mode'
import type { GoalState } from '@/lib/goal'
import type { SelectedCapability } from '@/lib/selected-capabilities'
import type { SessionLeaseSnapshot } from '@/lib/session-lease-client'
import type { SessionWorktree } from '@/lib/worktree-types'
import type { SshExecutionTarget, SshRemoteInfo } from '@/lib/ssh-types'

export type ServerAgentLocalEvent =
  | AgentEvent
  | { type: 'error'; error: string }
  | { type: 'goal_updated'; goal: GoalState | null }
  | { type: 'worktree_updated'; worktree: SessionWorktree | null }
  | {
      type: 'execution_target_updated'
      executionTarget: SshExecutionTarget | null
      remote: SshRemoteInfo | null
      accessMode: AgentAccessMode
      yoloMode: boolean
    }
  | { type: 'message_metadata_updated' }
  | { type: 'session_lease'; lease: SessionLeaseSnapshot }
  | { type: 'title_updated'; title: string; titleSource?: string }
  | { type: 'message_start' | 'message_end'; message?: never }
  | { type: 'message_update'; message: AgentMessage; assistantMessageEvent?: never }
  | { type: 'agent_end'; messages: AgentMessage[]; errorMessage: string; status: 'error' }

export type ServerAgentWireEvent = { readonly type?: unknown }

export type ServerAgentEvent = ServerAgentLocalEvent | ServerAgentWireEvent

export type SseConnectionStatus =
  | { status: 'reconnecting'; attempt: number; maxAttempts: number; nextRetryAt: number; unreachable?: boolean; unreachableSince?: number }
  | { status: 'connected'; recovered: boolean; restarted?: boolean }
  | { status: 'failed'; maxAttempts: number }

export type ActiveAgentStatus = {
  sessionId: string
  status: string
  title?: string
  scope?: string
}

export type ServerAgentContextCompactionEntry = {
  compactedAt?: string
  occurredAtIndex?: number
  boundaryIndex?: number
  summaryMessage?: AgentMessage
  sourceMessageCount?: number
  usageBefore?: unknown
  thresholdPercent?: number
}

export type ServerAgentContextCompaction = {
  summaryMessage?: AgentMessage
  compactedUpToIndex?: number
  compactedAt?: string
  usageBefore?: unknown
  thresholdPercent?: number
  history?: ServerAgentContextCompactionEntry[]
}

export type ServerAgentContextUsageBreakdown = {
  systemPromptTokens?: number
  messagesTokens?: number
  toolsTokens?: number
  skillsTokens?: number
  mcpTokens?: number
  providerUsageTokens?: number
  trailingTokens?: number
}

export type ServerAgentContextUsage = {
  contextWindow: number
  inputTokens: number
  inputTokenSource?: 'provider' | 'estimated' | 'unavailable'
  percent: number
  isCompacted?: boolean
  compactedUpToIndex?: number
  originalMessageCount?: number
  effectiveMessageCount?: number
  breakdown?: ServerAgentContextUsageBreakdown
}

export type ServerAgentPendingToolApproval = {
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
  source?: {
    type?: string
    subagent?: string
    label?: string
    sessionId?: string
  }
  remoteTarget?: {
    hostId: string
    hostName: string
    host: string
    port: number
    username: string
    remotePath: string
  }
  requestedAt?: number
  expiresAt?: number
  sessionId?: string
}

export type ServerAgentCompactionNotice = {
  phase: 'summarizing'
  source?: 'summary'
  usage?: { percent?: number; inputTokens?: number; contextWindow?: number }
  thresholdPercent?: number
  requestedAt?: string
}

export type ServerAgentPendingAsk = {
  askId: string
  toolCallId?: string
  questions: Array<{
    question: string
    multiSelect?: boolean
    allowCustom?: boolean
    options?: Array<{ label: string; description?: string }>
  }>
  requestedAt?: number
  expiresAt?: number
  sessionId?: string
}

export type ServerAgentAskAnswer = {
  choices?: string[]
  custom?: string
}

export type ServerAgentConfig = {
  sessionId: string
  baseUrl?: string
  initialState?: {
    systemPrompt?: string
    model?: Model<Api>
    thinkingLevel?: ThinkingLevel
    messages?: AgentMessage[]
    tools?: unknown[]
    accessMode?: AgentAccessMode
    yoloMode?: boolean
    isStreaming?: boolean
    pendingToolCalls?: string[]
    backgroundCommands?: BackgroundCommandSnapshot[]
    errorMessage?: string
    contextCompaction?: ServerAgentContextCompaction | null
    contextUsage?: ServerAgentContextUsage | null
    compactionNotice?: ServerAgentCompactionNotice | null
    pendingToolApproval?: ServerAgentPendingToolApproval | null
    pendingAsk?: ServerAgentPendingAsk | null
    persistDegraded?: boolean
    lease?: { clientId?: string; acquiredAt?: string; renewedAt?: string; expiresAt?: string; fence?: number } | null
    sessionLease?: SessionLeaseSnapshot
    goal?: GoalState | null
    title?: string
    worktree?: SessionWorktree | null
    executionTarget?: SshExecutionTarget | null
    remote?: SshRemoteInfo | null
    stateVersion?: number
    source?: string
  }
}

export type ServerTurnRollbackPreview = {
  revision: string
  turnIds: string[]
  files: Array<{
    path: string
    safe: boolean
    reason: string | null
    action: 'restore' | 'delete'
    created?: boolean
    beforeBytes?: number | null
    afterBytes?: number | null
  }>
}

export type ServerTurnRollbackResult = {
  status: 'completed' | 'partial'
  rolledBack: Array<{ path: string; action: 'restore' | 'delete' }>
  conflicts: Array<{ path: string; reason: string | null }>
}

export type ServerRollbackResult = {
  ok: boolean
  rollbackIndex: number
  session: {
    messages?: AgentMessage[]
    messagesAfter?: number
    logVersion?: number
    stateVersion?: number
    systemPrompt?: string
    model?: Model<Api>
    thinkingLevel?: ThinkingLevel
    tools?: unknown[]
    accessMode?: AgentAccessMode
    yoloMode?: boolean
    isStreaming?: boolean
    errorMessage?: string
    contextCompaction?: ServerAgentContextCompaction | null
    contextUsage?: ServerAgentContextUsage | null
  }
}

export type FileContextReference = {
  type: 'file'
  projectId: string
  path: string
}

export type PromptCapabilitySelection = SelectedCapability

export type GoalIterationMarkerSnapshot = {
  index: number
  seq?: number
  role: string
  id?: string
  timestamp?: number
  quickforgeGoalIteration: Record<string, unknown>
}

export type BackgroundCommandSnapshot = {
  taskId: string
  toolCallId?: string | null
  sessionId?: string | null
  command: string
  description?: string
  outputFile?: string | null
  pid?: number | null
  startedAt?: number
  status: 'running'
}

export type ServerAgentStateSnapshot = {
  sessionId?: string
  scope?: 'global' | 'project'
  projectId?: string | null
  source?: 'acp'
  title?: string
  titleSource?: string
  createdAt?: string
  status?: string
  startedAt?: string | null
  finishedAt?: string | null
  stateVersion?: number
  messageStorage?: 'split'
  messages?: AgentMessage[]
  messagesAfter?: number
  messagesIncremental?: boolean
  messagesReplaced?: boolean
  logVersion?: number
  messagesSummary?: { count?: number; logVersion?: number }
  goalIterationMarkers?: GoalIterationMarkerSnapshot[]
  systemPrompt?: string
  model?: Model<Api>
  thinkingLevel?: ThinkingLevel
  accessMode?: AgentAccessMode
  yoloMode?: boolean
  tools?: unknown[]
  contextCompaction?: ServerAgentContextCompaction | null
  contextUsage?: ServerAgentContextUsage | null
  compactionNotice?: ServerAgentCompactionNotice | null
  pendingToolApproval?: ServerAgentPendingToolApproval | null
  pendingAsk?: ServerAgentPendingAsk | null
  pendingToolCalls?: string[]
  backgroundCommands?: BackgroundCommandSnapshot[]
  isStreaming?: boolean
  errorMessage?: string
  persistDegraded?: boolean
  lease?: { clientId?: string; acquiredAt?: string; renewedAt?: string; expiresAt?: string; fence?: number } | null
  goal?: GoalState | null
  /** Bound git worktree metadata; null/absent means main project workspace. */
  worktree?: SessionWorktree | null
  executionTarget?: SshExecutionTarget | null
  remote?: SshRemoteInfo | null
}
