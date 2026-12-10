import { useCallback } from 'react'
import { promptApiKey } from '../surface'
import type { WindowedChatSurfaceProps } from '../surface/chat-surface-types'
import type { ChatCapabilities } from '@/lib/chat-capabilities'
import type { AgentAccessMode } from '@/lib/types'
import type { TurnSummaryHandoffSnapshot } from '../panel-wiring/turn-summary-handoff'
import type { HostRuntimeRefs } from './use-host-refs'
import type { normalizeHostProps, PropsRef } from './types'

type NormalizedHostProps = ReturnType<typeof normalizeHostProps>

/**
 * 组装 ChatSurface 除顶层契约属性之外的透传配置，保持回调引用安全通过 React Compiler 检查。
 */
export function useChatSurfaceExtraProps(params: {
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

  return {
    enableAttachments: effectiveCapabilities.attachments,
    enableCompactionDivider: !sideChatMode && effectiveCapabilities.compaction,
    readOnly: hostProps.readOnly,
    onApiKeyRequired: sideChatMode || !effectiveCapabilities.clientApiKeyCheck || hostProps.bypassClientApiKeyCheck
      ? undefined
      : (provider: string) => promptApiKey(provider),
    onBeforeSend,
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
    composerControlsDisabled: sideChatMode,
    composerMascot: hostProps.composerMascot,
    leaseObserver,
    leaseDegraded,
    onTakeOverLease: takeOverLease,
    turnSummaryHandoff,
    onConfirmTurnSummaryHandoff: confirmTurnSummary,
    onSnoozeTurnSummaryHandoff: snoozeTurnSummary,
  }
}
