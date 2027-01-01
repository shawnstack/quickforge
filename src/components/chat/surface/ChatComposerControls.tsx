import { memo, useCallback, useMemo, type MutableRefObject, type ReactNode, type RefObject } from 'react'
import { modelDisplayLabel } from '@/lib/model-display-label'
import { thinkingLevelLabel, toThinkingLevel } from '@/lib/thinking-levels'
import type { AgentAccessMode } from '@/lib/types'
import { PluginSlot } from '@/components/plugins/PluginSlot'
import { MessageEditor } from './MessageEditor'
import { ComposerPlusPopover, ComposerPlusTrigger, type useComposerPlusMenu } from './ComposerPlusMenu'
import { AgentAccessMenu, AgentAccessTrigger, PlanModeTrigger } from './ComposerAccessControls'
import { SessionLeaseStrip } from './ConnectionNotices'
import { useComposerHasText, type ComposerStore } from './composer-store'
import type { AgentSurfaceSnapshot } from './chat-surface-agent'
import type { WindowedChatSurfaceProps } from './chat-surface-types'
import type { Agent, Attachment, SurfaceEditorBridgeElement } from './ChatTypes'
import type { InlineComposerPrediction } from './use-next-intents-surface'
import type { AgentAccessMenuAnchor } from './use-chat-surface-controls'

type PlusMenuController = ReturnType<typeof useComposerPlusMenu>

type ChatSessionLeaseBannerProps = {
  visible: boolean
  holder: string | null
  surfaceProps: WindowedChatSurfaceProps
  onTakeOver: () => void
  takingOver: boolean
  onRetry: () => void
  retrying: boolean
}

/** Renders the session write-lease notice strip when observer or degraded mode is active. */
export function ChatSessionLeaseBanner({
  visible,
  holder,
  surfaceProps,
  onTakeOver,
  takingOver,
  onRetry,
  retrying,
}: ChatSessionLeaseBannerProps) {
  if (!visible) return null
  return (
    <SessionLeaseStrip
      holder={holder}
      degraded={surfaceProps.leaseDegraded ?? false}
      failure={surfaceProps.leaseFailure}
      failureStatus={surfaceProps.leaseFailureStatus}
      onTakeOver={onTakeOver}
      takingOver={takingOver}
      onRetry={onRetry}
      retrying={retrying}
    />
  )
}

type ChatComposerPlusSlotProps = {
  controller: PlusMenuController | null
  surfaceProps: WindowedChatSurfaceProps
  onPickAttachment: () => void
  currentModel?: AgentSurfaceSnapshot['model']
  thinkingLevel?: AgentSurfaceSnapshot['thinkingLevel']
  composerControlsDisabled?: boolean
  showAgentAccessControl?: boolean
  agentAccessMode?: AgentAccessMode
  onOpenAccessMenu?: () => void
}

/** Renders the "+" menu popover above the composer card when enabled. */
export function ChatComposerPlusSlot({
  controller,
  surfaceProps,
  onPickAttachment,
  currentModel,
  thinkingLevel,
  composerControlsDisabled = false,
  showAgentAccessControl = false,
  agentAccessMode = 'default',
  onOpenAccessMenu,
}: ChatComposerPlusSlotProps) {
  if (!controller) return null
  const thinkingLabel = currentModel?.reasoning === true && thinkingLevel
    ? thinkingLevelLabel(toThinkingLevel(thinkingLevel))
    : null
  const mobileModelLabel = currentModel
    ? `${modelDisplayLabel(currentModel)}${thinkingLabel ? ` · ${thinkingLabel}` : ''}`
    : undefined
  const canSelectModel = (surfaceProps.enableModelSelector ?? true) && !composerControlsDisabled && Boolean(surfaceProps.onModelSelect)
  return (
    <ComposerPlusPopover
      controller={controller}
      attachmentsEnabled={surfaceProps.enableAttachments ?? true}
      pluginsEnabled={Boolean(surfaceProps.availablePluginRows)}
      availablePluginRows={surfaceProps.availablePluginRows ?? (() => [])}
      selectPluginCapability={surfaceProps.selectPluginCapability ?? (() => undefined)}
      onPickAttachment={onPickAttachment}
      mobileModelLabel={mobileModelLabel}
      onOpenModelSelector={canSelectModel ? surfaceProps.onModelSelect : undefined}
      showAccessControl={showAgentAccessControl && !composerControlsDisabled}
      agentAccessMode={agentAccessMode}
      onOpenAccessMenu={onOpenAccessMenu}
    />
  )
}

type ChatComposerEditorProps = {
  agent: Agent
  isStreaming: boolean
  currentModel: AgentSurfaceSnapshot['model']
  thinkingLevel: AgentSurfaceSnapshot['thinkingLevel']
  isReplyWaiting: boolean
  sessionId?: string
  enableAttachments: boolean
  enableModelSelector: boolean
  composerControlsDisabled: boolean
  leaseObserver: boolean
  showPlanModeControl: boolean
  planMode: boolean
  showAgentAccessControl: boolean
  agentAccessMode: AgentAccessMode
  isRemoteSession: boolean
  inlinePrediction?: InlineComposerPrediction | null
  onAcceptInlinePrediction?: (signature: string) => void
  onDismissInlinePrediction?: (signature: string) => void
  onBeforeAbort?: () => void
  onModelSelect?: () => void
  onTogglePlanMode?: () => void
  composerStore: ComposerStore
  editorBridgeRef: MutableRefObject<SurfaceEditorBridgeElement | null>
  activePlusMenu: PlusMenuController | null
  accessTriggerRef: RefObject<HTMLButtonElement | null>
  accessMenuOpen: boolean
  onToggleAccessMenu: () => void
  onSendMessage: (input: string, attachments?: Attachment[]) => Promise<void>
  pickAttachment: (open: () => void) => void
}

/** Renders the message editor along with its left-side plugin, plan, and access triggers. */
export const ChatComposerEditor = memo(function ChatComposerEditor({
  agent,
  isStreaming,
  currentModel,
  thinkingLevel,
  isReplyWaiting,
  sessionId,
  enableAttachments,
  enableModelSelector,
  composerControlsDisabled,
  leaseObserver,
  showPlanModeControl,
  planMode,
  showAgentAccessControl,
  agentAccessMode,
  isRemoteSession,
  inlinePrediction,
  onAcceptInlinePrediction,
  onDismissInlinePrediction,
  onBeforeAbort,
  onModelSelect,
  onTogglePlanMode,
  composerStore,
  editorBridgeRef,
  activePlusMenu,
  accessTriggerRef,
  accessMenuOpen,
  onToggleAccessMenu,
  onSendMessage,
  pickAttachment,
}: ChatComposerEditorProps) {
  const handleInput = useCallback((value: string) => {
    editorBridgeRef.current?.onInput?.(value)
  }, [editorBridgeRef])

  const handleSend = useCallback((input: string, attachments?: Attachment[]) => {
    const bridge = editorBridgeRef.current
    if (typeof bridge?.onSend === 'function') {
      bridge.onSend(input, attachments ?? [])
      return
    }
    void onSendMessage(input, attachments)
  }, [editorBridgeRef, onSendMessage])

  const handleAbort = useCallback(() => {
    agent.abort()
  }, [agent])

  const handleFilesChange = useCallback((files: Attachment[]) => {
    editorBridgeRef.current?.onFilesChange?.(files)
  }, [editorBridgeRef])

  const handleTogglePlanMode = useCallback(() => {
    onTogglePlanMode?.()
  }, [onTogglePlanMode])

  const pluginSlotProps = useMemo(
    () => ({ sessionId, isStreaming }),
    [sessionId, isStreaming],
  )

  const leadingControls = useMemo(() => (
    <>
      {activePlusMenu ? (
        <ComposerPlusTrigger
          controller={activePlusMenu}
          disabled={composerControlsDisabled}
          showAccessWarning={showAgentAccessControl && agentAccessMode === 'full-access'}
        />
      ) : null}
      <PluginSlot
        slot="composer.actions"
        props={pluginSlotProps}
      />
      {showPlanModeControl && planMode ? (
        <PlanModeTrigger planMode={planMode} onToggle={handleTogglePlanMode} />
      ) : null}
      {showAgentAccessControl ? (
        <AgentAccessTrigger
          ref={accessTriggerRef}
          mode={agentAccessMode}
          expanded={accessMenuOpen}
          disabled={composerControlsDisabled}
          onToggle={onToggleAccessMenu}
        />
      ) : null}
    </>
  ), [
    accessMenuOpen,
    accessTriggerRef,
    activePlusMenu,
    agentAccessMode,
    composerControlsDisabled,
    handleTogglePlanMode,
    onToggleAccessMenu,
    planMode,
    pluginSlotProps,
    showAgentAccessControl,
    showPlanModeControl,
  ])

  return (
    <MessageEditor
      store={composerStore}
      isStreaming={isStreaming}
      isWaiting={isReplyWaiting}
      currentModel={currentModel}
      thinkingLevel={thinkingLevel}
      allowWebPathPaste={enableAttachments && !composerControlsDisabled && !('shareId' in agent) && !isRemoteSession}
      allowDesktopFilePaths={enableAttachments && !composerControlsDisabled && !('shareId' in agent) && !isRemoteSession}
      showAttachmentButton={enableAttachments && !activePlusMenu}
      showModelSelector={enableModelSelector}
      onInput={handleInput}
      onSend={handleSend}
      onAbort={handleAbort}
      onBeforeAbort={onBeforeAbort}
      onModelSelect={onModelSelect}
      onFilesChange={handleFilesChange}
      pickAttachment={pickAttachment}
      composerControlsDisabled={composerControlsDisabled || leaseObserver}
      composerReadOnly={leaseObserver}
      inlinePrediction={inlinePrediction}
      onAcceptInlinePrediction={onAcceptInlinePrediction}
      onDismissInlinePrediction={onDismissInlinePrediction}
      leadingControls={leadingControls}
    />
  )
})

/** Positions the composer mascot with isolated composer-has-text subscription when next-intent pills are candidates. */
const ComposerMascotWithNextIntentsSlot = memo(function ComposerMascotWithNextIntentsSlot({
  composerMascot,
  composerStore,
}: {
  composerMascot: ReactNode
  composerStore: ComposerStore
}) {
  const composerHasText = useComposerHasText(composerStore)
  return (
    <div
      className={[
        'pointer-events-none absolute right-4 z-10 -translate-y-[80%] transition-[top]',
        composerHasText ? 'top-0' : '-top-[2.375rem]',
      ].join(' ')}
    >
      {composerMascot}
    </div>
  )
})

/** Renders the composer mascot overlay without letting composer text transitions re-render ChatSurface. */
export const ComposerMascotSlot = memo(function ComposerMascotSlot({
  composerMascot,
  composerStore,
  goalStripOccupiesRow,
  hasCandidateNextIntents,
}: {
  composerMascot: ReactNode
  composerStore: ComposerStore
  goalStripOccupiesRow: boolean
  hasCandidateNextIntents: boolean
}) {
  if (!composerMascot) return null
  if (!goalStripOccupiesRow && hasCandidateNextIntents) {
    return (
      <ComposerMascotWithNextIntentsSlot
        composerMascot={composerMascot}
        composerStore={composerStore}
      />
    )
  }
  return (
    <div
      className={[
        'pointer-events-none absolute right-4 z-10 -translate-y-[80%] transition-[top]',
        goalStripOccupiesRow ? '-top-[2.375rem]' : 'top-0',
      ].join(' ')}
    >
      {composerMascot}
    </div>
  )
})

type ChatAgentAccessPortalProps = {
  showAgentAccessControl: boolean
  agentAccessMode: AgentAccessMode
  accessMenuOpen: boolean
  accessMenuAnchor: AgentAccessMenuAnchor | null
  accessMenuRef: RefObject<HTMLDivElement | null>
  onCloseAccessMenu: () => void
  onAccessModeChange?: (mode: AgentAccessMode) => void
}

/** Renders the floating agent access mode selector when open. */
export function ChatAgentAccessPortal({
  showAgentAccessControl,
  agentAccessMode,
  accessMenuOpen,
  accessMenuAnchor,
  accessMenuRef,
  onCloseAccessMenu,
  onAccessModeChange,
}: ChatAgentAccessPortalProps) {
  if (!accessMenuOpen || !showAgentAccessControl) return null
  return (
    <AgentAccessMenu
      mode={agentAccessMode}
      anchor={accessMenuAnchor}
      menuRef={accessMenuRef}
      onClose={onCloseAccessMenu}
      onSelect={(mode) => {
        onCloseAccessMenu()
        if (mode !== agentAccessMode) onAccessModeChange?.(mode)
      }}
    />
  )
}
