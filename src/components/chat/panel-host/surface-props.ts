import { useCallback, useMemo } from 'react'
import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { promptApiKey } from '../surface'
import type { WindowedChatSurfaceProps } from '../surface/chat-surface-types'
import type { MessageActionsConfig } from '../surface/message-actions-context'
import type { BotProcessOpenRequest } from '@/lib/bot-process-turn'
import type { ChatCapabilities } from '@/lib/chat-capabilities'
import type { ServerAgent } from '@/lib/server-agent'
import type { AgentAccessMode } from '@/lib/types'
import { requestOpenGoalSummary } from '@/lib/goal-ui'
import type { WorkspaceExternalOpenTarget } from '../../workspace/workspace-api'
import type { MessageWithUsage } from '../chat-utils'
import type { RetryActionResult, TurnErrorTracker } from '../panel-decoration/turn-error-state'
import type { TurnSummaryHandoffSnapshot } from '../panel-wiring/turn-summary-handoff'
import { editMessageAndResend } from './helpers'
import type { HostRuntimeRefs } from './use-host-refs'
import type { AgentLike, normalizeHostProps, PropsRef } from './types'

type NormalizedHostProps = ReturnType<typeof normalizeHostProps>

/**
 * 组装 ChatSurface 除顶层契约属性之外的透传配置，保持回调引用安全通过 React Compiler 检查。
 */
export function useChatSurfaceExtraProps(params: {
  agent: AgentLike | null
  hostRef: { current: HTMLDivElement | null }
  turnErrorTracker: TurnErrorTracker
  hasRollbackForResend: boolean
  hasOpenFilePreview: boolean
  hasRollbackTurn: boolean
  hasReviewFileChanges: boolean
  hasRevealFile: boolean
  hasOpenBotProcess: boolean
  rolledBackTurns?: ReadonlySet<string>
  rollbackConfirmTitle?: string
  rollbackConfirmDescription?: string
  hostProps: NormalizedHostProps
  sideChatMode: boolean
  effectiveCapabilities: ChatCapabilities
  replyWaiting: boolean
  planMode: boolean
  leaseObserver: boolean
  leaseDegraded: boolean
  takeOverLease: () => Promise<boolean>
  turnSummaryHandoff: TurnSummaryHandoffSnapshot | null
  runtimeRefs: HostRuntimeRefs
  propsRef: { current: PropsRef }
}): Partial<WindowedChatSurfaceProps> {
  const {
    agent,
    hostRef,
    turnErrorTracker,
    hasRollbackForResend,
    hasOpenFilePreview,
    hasRollbackTurn,
    hasReviewFileChanges,
    hasRevealFile,
    hasOpenBotProcess,
    rolledBackTurns,
    rollbackConfirmTitle,
    rollbackConfirmDescription,
    hostProps,
    sideChatMode,
    effectiveCapabilities,
    replyWaiting,
    planMode,
    leaseObserver,
    leaseDegraded,
    takeOverLease,
    turnSummaryHandoff,
    runtimeRefs,
    propsRef,
  } = params
  const { surfaceSendHooksRef, confirmTurnSummary, snoozeTurnSummary } = runtimeRefs

  const onBeforeSend = useCallback(() => surfaceSendHooksRef.current?.onBeforeSend?.(), [surfaceSendHooksRef])
  const persistRestoredSendDraft = useCallback(
    () => surfaceSendHooksRef.current?.persistRestoredSendDraft?.(),
    [surfaceSendHooksRef],
  )
  const onBeforeAbort = useCallback(() => surfaceSendHooksRef.current?.dismissSuggestions?.(), [surfaceSendHooksRef])
  const availablePluginRows = useCallback(() => surfaceSendHooksRef.current?.availablePluginRows?.() ?? [], [surfaceSendHooksRef])
  const selectPluginCapability = useCallback(
    (pluginName: string) => surfaceSendHooksRef.current?.selectPluginCapability?.(pluginName),
    [surfaceSendHooksRef],
  )
  const onDismissComposerSuggestions = useCallback(
    () => surfaceSendHooksRef.current?.dismissSuggestions?.(),
    [surfaceSendHooksRef],
  )
  const onTogglePlanMode = useCallback(() => propsRef.current.onTogglePlanMode(), [propsRef])
  const onAccessModeChange = useCallback(
    (mode: AgentAccessMode) => propsRef.current.onAccessModeChange(mode),
    [propsRef],
  )

  const onCopyAnswer = useCallback((text: string) => propsRef.current.onCopyAnswer(text), [propsRef])
  const onRollbackFromMessage = useCallback((index: number) => propsRef.current.onRollbackFromMessage(index), [propsRef])
  const onRetryFromMessage = useCallback((index: number) => propsRef.current.onRetryFromMessage(index), [propsRef])
  const onForkFromMessage = useCallback((index: number) => propsRef.current.onForkFromMessage(index), [propsRef])
  const onSwitchModel = useCallback((anchor?: HTMLElement) => {
    if (!sideChatMode) propsRef.current.onModelSelect?.(anchor)
  }, [propsRef, sideChatMode])
  const onOpenGoal = useCallback(() => {
    const goal = (agent?.state as { goal?: { id?: string } } | undefined)?.goal
    if (!goal?.id || !agent?.sessionId) return
    requestOpenGoalSummary(agent.sessionId, goal.id, 'progress')
  }, [agent])
  const onEditMessageAndResend = useCallback(async (messageIndex: number, text: string) => {
    const rollback = propsRef.current.onRollbackForResend
    const panel = hostRef.current?.querySelector<HTMLElement>('.qf-chat-panel')
    if (!rollback || !panel) return false
    return editMessageAndResend({ panel, agent, messageIndex, text, rollback })
  }, [agent, hostRef, propsRef])
  const onRetryAfterError = useCallback(async (
    errorMessage: MessageWithUsage,
    fallbackRetry: () => RetryActionResult,
  ): Promise<boolean> => {
    const serverAgent = agent as ServerAgent | null
    if (serverAgent && typeof serverAgent.retryFailedPrompt === 'function') {
      const result = await serverAgent.retryFailedPrompt(errorMessage as AgentMessage)
      if (result === 'sent') return true
      if (result === 'failed') return false
    }
    const fallbackResult = await fallbackRetry()
    return fallbackResult !== false
  }, [agent])
  const onOpenFilePreview = useCallback((relativePath: string) => {
    propsRef.current.onOpenFilePreview?.(relativePath)
  }, [propsRef])
  const onRollbackTurn = useCallback((turnIds: string[]) => {
    propsRef.current.onRollbackTurn?.(turnIds)
  }, [propsRef])
  const onReviewFileChanges = useCallback((relativePath: string) => {
    propsRef.current.onReviewFileChanges?.(relativePath)
  }, [propsRef])
  const onRevealFile = useCallback((relativePath: string, target?: WorkspaceExternalOpenTarget) => {
    propsRef.current.onRevealFile?.(relativePath, target)
  }, [propsRef])
  const onOpenBotProcess = useCallback((request: BotProcessOpenRequest) => {
    propsRef.current.onOpenBotProcess?.(request)
  }, [propsRef])

  const messageActions = useMemo<MessageActionsConfig>(() => ({
    readOnly: hostProps.readOnly,
    historyActionsDisabled: sideChatMode,
    allowRollback: effectiveCapabilities.rollback,
    allowRetry: effectiveCapabilities.retry,
    disableFork: !effectiveCapabilities.forkFromMessage,
    fileChanges: effectiveCapabilities.fileChanges,
    sessionTitle: hostProps.sessionTitle,
    rollbackConfirmTitle,
    rollbackConfirmDescription,
    onCopyAnswer,
    onRollbackFromMessage,
    onEditMessageAndResend: hasRollbackForResend ? onEditMessageAndResend : undefined,
    onRetryFromMessage,
    onForkFromMessage,
    onRetryAfterError,
    onOpenGoal,
    onSwitchModel: sideChatMode ? undefined : onSwitchModel,
    turnErrorTracker,
    onOpenFilePreview: hasOpenFilePreview ? onOpenFilePreview : undefined,
    onRollbackTurn: !hostProps.readOnly && hasRollbackTurn ? onRollbackTurn : undefined,
    onReviewFileChanges: hasReviewFileChanges ? onReviewFileChanges : undefined,
    onRevealFile: !hostProps.readOnly && hasRevealFile ? onRevealFile : undefined,
    onOpenBotProcess: !hostProps.readOnly && hasOpenBotProcess ? onOpenBotProcess : undefined,
  }), [
    hostProps.readOnly,
    sideChatMode,
    effectiveCapabilities.rollback,
    effectiveCapabilities.retry,
    effectiveCapabilities.forkFromMessage,
    effectiveCapabilities.fileChanges,
    hostProps.sessionTitle,
    rollbackConfirmTitle,
    rollbackConfirmDescription,
    onCopyAnswer,
    onRollbackFromMessage,
    hasRollbackForResend,
    onEditMessageAndResend,
    onRetryFromMessage,
    onForkFromMessage,
    onRetryAfterError,
    onOpenGoal,
    onSwitchModel,
    turnErrorTracker,
    hasOpenFilePreview,
    onOpenFilePreview,
    hasRollbackTurn,
    onRollbackTurn,
    hasReviewFileChanges,
    onReviewFileChanges,
    hasRevealFile,
    onRevealFile,
    hasOpenBotProcess,
    onOpenBotProcess,
  ])

  return {
    enableAttachments: effectiveCapabilities.attachments,
    enableCompactionDivider: !sideChatMode && effectiveCapabilities.compaction,
    readOnly: hostProps.readOnly,
    onApiKeyRequired: sideChatMode || !effectiveCapabilities.clientApiKeyCheck || hostProps.bypassClientApiKeyCheck
      ? undefined
      : (provider: string) => promptApiKey(provider),
    onBeforeSend,
    persistRestoredSendDraft,
    isReplyWaiting: replyWaiting,
    onBeforeAbort,
    onOpenLocalFilePath: hostProps.readOnly ? undefined : hostProps.onOpenLocalFilePath,
    enableComposerPlusMenu: Boolean(
      !hostProps.readOnly
      && (effectiveCapabilities.attachments || effectiveCapabilities.capabilitySuggestions || sideChatMode),
    ),
    availablePluginRows,
    selectPluginCapability,
    onDismissComposerSuggestions,
    planMode,
    onTogglePlanMode,
    showPlanModeControl: effectiveCapabilities.planMode,
    agentAccessMode: hostProps.agentAccessMode,
    onAccessModeChange,
    showAgentAccessControl: sideChatMode || (effectiveCapabilities.accessMode && hostProps.workspaceToolsEnabled),
    isRemoteExecution: Boolean(hostProps.project?.remote),
    composerControlsDisabled: sideChatMode,
    composerMascot: hostProps.composerMascot,
    leaseObserver,
    leaseDegraded,
    onTakeOverLease: takeOverLease,
    turnSummaryHandoff,
    onConfirmTurnSummaryHandoff: confirmTurnSummary,
    onSnoozeTurnSummaryHandoff: snoozeTurnSummary,
    messageActions,
    rolledBackTurns,
    processDisplayMode: hostProps.processDisplayMode,
  }
}
