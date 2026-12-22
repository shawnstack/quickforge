import type { ReactNode, RefObject } from 'react'
import type { SseConnectionStatus, ServerAgentCompactionNotice } from '@/lib/server-agent'
import type { SessionLeaseFailure } from '@/lib/session-lease-client'
import type { GoalAction } from '@/lib/goal'
import type { AgentAccessMode } from '@/lib/types'
import type { CapabilitySuggestion } from '../capability-suggestions'
import type { TurnSummaryHandoffSnapshot } from '../panel-wiring/turn-summary-handoff'
import type {
  AgentMessage,
  AgentTool,
  AssistantMessage as AssistantMessageType,
  ChatSurfaceHandle,
  ChatSurfaceProps,
} from './ChatTypes'
import type { ModelRetryInfo } from './ConnectionNotices'
import type { ContextCompactionState } from './ContextCompactionNotice'
import type { MessageActionsConfig } from './message-actions-context'
import type { ProcessDisplayMode } from './process-turn-model'

export type WindowedChatSurfaceHandle = ChatSurfaceHandle & {
  getWindowMessages: () => AgentMessage[]
  getWindowStart: () => number
  getMessageAt: (fullIndex: number) => AgentMessage | undefined
  isFollowing: () => boolean
  coversTail: () => boolean
  returnToTail: () => void
  loadMoreMessages: () => Promise<void>
  loadNewerMessages: () => Promise<void>
  showMessageIndex: (index: number) => Promise<void>
  captureScrollAnchor: () => () => void
}

export type WindowedChatSurfaceProps = ChatSurfaceProps & {
  onWindowChanged?: () => void
  onProcessGroupsReleased?: () => void
  enableConnectionNotices?: boolean
  modelRetryInfo?: ModelRetryInfo | null
  enableComposerPlusMenu?: boolean
  availablePluginRows?: () => CapabilitySuggestion[]
  selectPluginCapability?: (pluginName: string) => void
  onDismissComposerSuggestions?: () => void
  composerControlsDisabled?: boolean
  composerMascot?: ReactNode
  showPlanModeControl?: boolean
  planMode?: boolean
  onTogglePlanMode?: () => void
  showAgentAccessControl?: boolean
  agentAccessMode?: AgentAccessMode
  isRemoteExecution?: boolean
  onAccessModeChange?: (mode: AgentAccessMode) => void
  onOpenLocalFilePath?: (path: string, line?: number) => void
  sessionId?: string
  enableGoalStrip?: boolean
  onGoalAction?: (action: GoalAction, objective?: string) => Promise<void>
  leaseObserver?: boolean
  leaseDegraded?: boolean
  leaseFailure?: SessionLeaseFailure
  leaseFailureStatus?: number
  onTakeOverLease?: () => Promise<boolean> | boolean
  onRetryLease?: () => Promise<boolean> | boolean
  turnSummaryHandoff?: TurnSummaryHandoffSnapshot | null
  onConfirmTurnSummaryHandoff?: () => void
  onSnoozeTurnSummaryHandoff?: () => void
  messageActions?: MessageActionsConfig | null
  rolledBackTurns?: ReadonlySet<string>
  processDisplayMode?: ProcessDisplayMode
}

export type WindowSnapshot = {
  messages: AgentMessage[]
  start: number
  atTail: boolean
}

export type MessageAreaProps = {
  contentRef: RefObject<HTMLDivElement | null>
  processScopeKey?: string
  messages: AgentMessage[]
  fullMessages?: AgentMessage[]
  messageIndexOffset: number
  hasEarlierMessages?: boolean
  atTail: boolean
  tools: AgentTool[]
  pendingToolCalls: ReadonlySet<string>
  isStreaming: boolean
  streamingAssistant?: AssistantMessageType
  onCostClick?: () => void
  persistDegraded: boolean
  contextCompaction?: ContextCompactionState | null
  compactionNotice?: ServerAgentCompactionNotice | null
  assistantWaiting?: boolean
  connectionStatus?: SseConnectionStatus | null
  modelRetryInfo?: ModelRetryInfo | null
  rolledBackTurns?: ReadonlySet<string>
  processDisplayMode?: ProcessDisplayMode
}
