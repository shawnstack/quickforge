import type React from 'react'
import type {
  FileContextReference,
  ServerAgent,
  ServerAgentAskAnswer,
  ServerAgentContextCompaction,
  ServerAgentContextUsage,
  ServerAgentPendingToolApproval,
} from '@/lib/server-agent'
import type { GoalAction, GoalActionOptions, GoalState } from '@/lib/goal'
import type { SharedServerAgent } from '@/lib/shared-server-agent'
import type { DeferredSessionAgent } from '@/lib/deferred-session-agent'
import type { SideChatAgent } from '@/components/workspace/side-chat-agent'
import type { CapabilitySuggestion } from '../capability-suggestions'
import type { ContextUsageDisplayInfo } from '../context-usage'
import type { AiTurnArtifact } from '@/lib/tool-artifacts'
import type { WorkspaceExternalOpenTarget } from '../../workspace/workspace-api'
import type { RetryActionResult } from '../panel-decoration/turn-error-state'
import type { ChatCapabilities } from '@/lib/chat-capabilities'
import type { BotProcessOpenRequest } from '@/lib/bot-process-turn'
import type { AgentAccessMode, ChatScope, ProjectInfo, RestoredDraft } from '@/lib/types'
import type { ProcessDisplayMode } from '../surface/process-turn-model'

export type AgentLike = ServerAgent | SharedServerAgent | DeferredSessionAgent | SideChatAgent

export type AgentWithContextCompaction = AgentLike & {
  state: AgentLike['state'] & {
    contextCompaction?: ServerAgentContextCompaction | null
    contextUsage?: ServerAgentContextUsage | null
    pendingToolApproval?: ServerAgentPendingToolApproval | null
  }
}

export type AgentWithCapabilityPrompt = AgentLike & {
  setNextPromptCapabilities?: (capabilities: unknown[]) => void
  setNextPromptContextReferences?: (references: FileContextReference[], onConsumed?: () => void) => void
  setPlanMode?: (mode: boolean, onConsumed?: () => void) => void
}

export type AgentWithGoal = AgentLike & {
  state: AgentLike['state'] & { goal?: GoalState | null }
  updateGoal?: (action: GoalAction, objective?: string, options?: GoalActionOptions) => Promise<GoalState | null>
  sessionSource?: string
}

export type AgentWithCompaction = AgentLike & {
  sessionSource?: string
}

export type SideChatComposerDraftMemory = {
  get: () => string
  set: (text: string) => void
}

export type ChatPanelHostSessionProps = {
  mode?: 'main' | 'side-chat'
  agent: AgentLike | null
  sessionTitle?: string
  sideChatInputMemory?: SideChatComposerDraftMemory
  revision: number
  agentAccessMode: AgentAccessMode
  agentRuntimeScopeId?: string
  workspaceToolsEnabled: boolean
  project?: ProjectInfo
  projectId?: string
  chatScope?: ChatScope
  capabilities?: ChatCapabilities
}

export type ChatPanelHostMessageActionProps = {
  onRollbackFromMessage: (messageIndex: number) => Promise<void> | void
  onRollbackForResend?: (messageIndex: number) => Promise<boolean>
  onRetryFromMessage: (messageIndex: number) => RetryActionResult
  onCopyAnswer: (text: string) => Promise<void> | void
  onForkFromMessage: (messageIndex: number) => void
  disableFork?: boolean
  rollbackConfirmTitle?: string
  rollbackConfirmDescription?: string
}

export type ChatPanelHostApprovalProps = {
  onApproveToolCall: (toolCallId: string) => Promise<void> | void
  onRejectToolCall: (toolCallId: string) => Promise<void> | void
  onAnswerAsk?: (askId: string, answers: ServerAgentAskAnswer[], skipped: boolean, remark?: string) => Promise<void> | void
}

export type ChatPanelHostArtifactProps = {
  onOpenWorkspaceGitChanges?: () => void
  onOpenLocalFilePath?: (path: string, line?: number) => void
  onOpenFilePreview?: (relativePath: string) => void
  onRollbackTurn?: (turnIds: string[]) => void
  rolledBackTurns?: ReadonlySet<string>
  onReviewFileChanges?: (relativePath: string) => void
  onRevealFile?: (relativePath: string, target?: WorkspaceExternalOpenTarget) => void
  onOpenBotProcess?: (request: BotProcessOpenRequest) => void
  onArtifactsChange?: (artifacts: AiTurnArtifact[]) => void
  onLivePresentArtifacts?: (sessionId: string, artifacts: AiTurnArtifact[]) => void
}

export type ChatPanelHostViewProps = {
  composerMascot?: React.ReactNode
  onComposerSend?: (text: string) => void
  onModelSelect?: (anchor?: HTMLElement) => void
  onAccessModeChange: (mode: AgentAccessMode) => void
  onContextUsageDisplayChange?: (sessionId: string, info: ContextUsageDisplayInfo) => void
  onInitialRenderReady?: (sessionId: string) => void
  onInitialRenderError?: (sessionId: string, error: unknown) => void
  restoredDraft?: RestoredDraft
  onRestoredDraftConsumed?: (id: number) => void
  readOnly?: boolean
  approvalReadOnly?: boolean
  approvalReadOnlyMessage?: string
  bypassClientApiKeyCheck?: boolean
  allowModelControls?: boolean
  newChatEmptyState?: boolean
  taskLauncherEnabled?: boolean
  anchorSentUserMessage?: boolean
  taskLauncherVisible?: boolean
  onTaskLauncherDismiss?: () => void
  showTurnNavigation?: boolean
  hideTurnNavigation?: boolean
  processDisplayMode?: ProcessDisplayMode
}

export type ChatPanelHostBaseProps = ChatPanelHostSessionProps &
  ChatPanelHostMessageActionProps &
  ChatPanelHostApprovalProps &
  ChatPanelHostArtifactProps &
  ChatPanelHostViewProps

export type PropsRef = {
  onCopyAnswer: (text: string) => Promise<void> | void
  onRollbackFromMessage: (messageIndex: number) => Promise<void> | void
  onRollbackForResend?: (messageIndex: number) => Promise<boolean>
  onRetryFromMessage: (messageIndex: number) => RetryActionResult
  onForkFromMessage: (messageIndex: number) => void
  onAccessModeChange: (mode: AgentAccessMode) => void
  onTogglePlanMode: () => void
  onApproveToolCall: (toolCallId: string) => Promise<void> | void
  onRejectToolCall: (toolCallId: string) => Promise<void> | void
  onAnswerAsk?: (askId: string, answers: ServerAgentAskAnswer[], skipped: boolean, remark?: string) => Promise<void> | void
  onOpenWorkspaceGitChanges?: () => void
  onOpenLocalFilePath?: (path: string, line?: number) => void
  onOpenFilePreview?: (relativePath: string) => void
  onRollbackTurn?: (turnIds: string[]) => void
  rolledBackTurns?: ReadonlySet<string>
  onReviewFileChanges?: (relativePath: string) => void
  onRevealFile?: (relativePath: string, target?: WorkspaceExternalOpenTarget) => void
  onOpenBotProcess?: (request: BotProcessOpenRequest) => void
  onArtifactsChange?: (artifacts: AiTurnArtifact[]) => void
  onLivePresentArtifacts?: (sessionId: string, artifacts: AiTurnArtifact[]) => void
  onContextUsageDisplayChange?: (sessionId: string, info: ContextUsageDisplayInfo) => void
  onInitialRenderReady?: (sessionId: string) => void
  onInitialRenderError?: (sessionId: string, error: unknown) => void
  onModelSelect?: (anchor?: HTMLElement) => void
  agentAccessMode: AgentAccessMode
  planMode: boolean
  workspaceToolsEnabled: boolean
  disableFork: boolean
  readOnly: boolean
  approvalReadOnly: boolean
  approvalReadOnlyMessage?: string
  allowModelControls: boolean
  newChatEmptyState: boolean
  bypassClientApiKeyCheck: boolean
  rollbackConfirmTitle?: string
  rollbackConfirmDescription?: string
  capabilities: ChatCapabilities
  gitBranch?: string
  project?: ProjectInfo
}

export type SurfaceSendHooks = {
  onBeforeSend?: () => void | Promise<void>
  persistRestoredSendDraft?: () => void
  dismissSuggestions?: () => void
  availablePluginRows?: () => CapabilitySuggestion[]
  selectPluginCapability?: (pluginName: string) => void
}

export function normalizeHostProps(raw: ChatPanelHostBaseProps) {
  return {
    mode: raw.mode ?? 'main',
    agent: raw.agent,
    sessionTitle: raw.sessionTitle,
    sideChatInputMemory: raw.sideChatInputMemory,
    revision: raw.revision,
    agentAccessMode: raw.agentAccessMode,
    agentRuntimeScopeId: raw.agentRuntimeScopeId,
    workspaceToolsEnabled: raw.workspaceToolsEnabled,
    project: raw.project,
    projectId: raw.projectId,
    chatScope: raw.chatScope ?? 'global',
    onOpenLocalFilePath: raw.onOpenLocalFilePath,
    rolledBackTurns: raw.rolledBackTurns,
    restoredDraft: raw.restoredDraft,
    onRestoredDraftConsumed: raw.onRestoredDraftConsumed,
    disableFork: raw.disableFork ?? false,
    readOnly: raw.readOnly ?? false,
    approvalReadOnly: raw.approvalReadOnly ?? false,
    approvalReadOnlyMessage: raw.approvalReadOnlyMessage,
    bypassClientApiKeyCheck: raw.bypassClientApiKeyCheck ?? false,
    allowModelControls: raw.allowModelControls ?? true,
    newChatEmptyState: raw.newChatEmptyState ?? false,
    taskLauncherEnabled: raw.taskLauncherEnabled ?? false,
    anchorSentUserMessage: raw.anchorSentUserMessage ?? false,
    taskLauncherVisible: raw.taskLauncherVisible ?? false,
    onTaskLauncherDismiss: raw.onTaskLauncherDismiss,
    showTurnNavigation: raw.showTurnNavigation ?? true,
    hideTurnNavigation: raw.hideTurnNavigation ?? false,
    processDisplayMode: raw.processDisplayMode ?? 'standard',
    composerMascot: raw.composerMascot,
    onComposerSend: raw.onComposerSend,
  }
}

export function buildPropsRefSnapshot(
  props: ChatPanelHostBaseProps,
  derived: {
    onTogglePlanMode: () => void
    planMode: boolean
    capabilities: ChatCapabilities
    gitBranch?: string
  },
): PropsRef {
  return {
    onCopyAnswer: props.onCopyAnswer,
    onRollbackFromMessage: props.onRollbackFromMessage,
    onRollbackForResend: props.onRollbackForResend,
    onRetryFromMessage: props.onRetryFromMessage,
    onForkFromMessage: props.onForkFromMessage,
    onAccessModeChange: props.onAccessModeChange,
    onTogglePlanMode: derived.onTogglePlanMode,
    onApproveToolCall: props.onApproveToolCall,
    onRejectToolCall: props.onRejectToolCall,
    onAnswerAsk: props.onAnswerAsk,
    onOpenWorkspaceGitChanges: props.onOpenWorkspaceGitChanges,
    onOpenLocalFilePath: props.onOpenLocalFilePath,
    onOpenFilePreview: props.onOpenFilePreview,
    onRollbackTurn: props.onRollbackTurn,
    rolledBackTurns: props.rolledBackTurns,
    onReviewFileChanges: props.onReviewFileChanges,
    onRevealFile: props.onRevealFile,
    onOpenBotProcess: props.onOpenBotProcess,
    onArtifactsChange: props.onArtifactsChange,
    onLivePresentArtifacts: props.onLivePresentArtifacts,
    onContextUsageDisplayChange: props.onContextUsageDisplayChange,
    onInitialRenderReady: props.onInitialRenderReady,
    onInitialRenderError: props.onInitialRenderError,
    onModelSelect: props.onModelSelect,
    agentAccessMode: props.agentAccessMode,
    planMode: derived.planMode,
    workspaceToolsEnabled: props.workspaceToolsEnabled,
    disableFork: props.disableFork ?? false,
    readOnly: props.readOnly ?? false,
    approvalReadOnly: props.approvalReadOnly ?? false,
    approvalReadOnlyMessage: props.approvalReadOnlyMessage,
    allowModelControls: props.allowModelControls ?? true,
    newChatEmptyState: props.newChatEmptyState ?? false,
    bypassClientApiKeyCheck: props.bypassClientApiKeyCheck ?? false,
    rollbackConfirmTitle: props.rollbackConfirmTitle,
    rollbackConfirmDescription: props.rollbackConfirmDescription,
    capabilities: derived.capabilities,
    gitBranch: derived.gitBranch,
    project: props.project,
  }
}
