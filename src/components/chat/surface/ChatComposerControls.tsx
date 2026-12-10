import type { MutableRefObject, RefObject } from 'react'
import type { AgentAccessMode } from '@/lib/types'
import { PluginSlot } from '@/components/plugins/PluginSlot'
import { MessageEditor } from './MessageEditor'
import { ComposerPlusPopover, ComposerPlusTrigger, type useComposerPlusMenu } from './ComposerPlusMenu'
import { AgentAccessMenu, AgentAccessTrigger, PlanModeTrigger } from './ComposerAccessControls'
import { SessionLeaseStrip } from './ConnectionNotices'
import type { ComposerStore } from './composer-store'
import type { AgentSurfaceSnapshot } from './chat-surface-agent'
import type { WindowedChatSurfaceProps } from './chat-surface-types'
import type { Agent, Attachment, SurfaceEditorBridgeElement } from './ChatTypes'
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
}

/** Renders the "+" menu popover above the composer card when enabled. */
export function ChatComposerPlusSlot({
  controller,
  surfaceProps,
  onPickAttachment,
}: ChatComposerPlusSlotProps) {
  if (!controller) return null
  return (
    <ComposerPlusPopover
      controller={controller}
      attachmentsEnabled={surfaceProps.enableAttachments ?? true}
      pluginsEnabled={Boolean(surfaceProps.availablePluginRows)}
      availablePluginRows={surfaceProps.availablePluginRows ?? (() => [])}
      selectPluginCapability={surfaceProps.selectPluginCapability ?? (() => undefined)}
      onPickAttachment={onPickAttachment}
    />
  )
}

type ChatComposerEditorProps = {
  agent: Agent
  snapshot: AgentSurfaceSnapshot
  surfaceProps: WindowedChatSurfaceProps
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
export function ChatComposerEditor({
  agent,
  snapshot,
  surfaceProps,
  composerStore,
  editorBridgeRef,
  activePlusMenu,
  accessTriggerRef,
  accessMenuOpen,
  onToggleAccessMenu,
  onSendMessage,
  pickAttachment,
}: ChatComposerEditorProps) {
  const enableAttachments = surfaceProps.enableAttachments ?? true
  const enableModelSelector = surfaceProps.enableModelSelector ?? true
  const composerControlsDisabled = surfaceProps.composerControlsDisabled ?? false
  const leaseObserver = surfaceProps.leaseObserver ?? false
  const showPlanModeControl = surfaceProps.showPlanModeControl ?? false
  const planMode = surfaceProps.planMode ?? false
  const showAgentAccessControl = surfaceProps.showAgentAccessControl ?? false
  const agentAccessMode: AgentAccessMode = surfaceProps.agentAccessMode ?? 'default'

  return (
    <MessageEditor
      store={composerStore}
      isStreaming={snapshot.isStreaming}
      isWaiting={surfaceProps.isReplyWaiting ?? false}
      currentModel={snapshot.model}
      thinkingLevel={snapshot.thinkingLevel}
      allowWebPathPaste={enableAttachments && !composerControlsDisabled && !('shareId' in agent)}
      showAttachmentButton={enableAttachments && !activePlusMenu}
      showModelSelector={enableModelSelector}
      onInput={(value) => editorBridgeRef.current?.onInput?.(value)}
      onSend={(input, attachments) => {
        const bridge = editorBridgeRef.current
        if (typeof bridge?.onSend === 'function') {
          bridge.onSend(input, attachments)
          return
        }
        void onSendMessage(input, attachments)
      }}
      onAbort={() => agent.abort()}
      onBeforeAbort={surfaceProps.onBeforeAbort}
      onModelSelect={surfaceProps.onModelSelect}
      onFilesChange={(files) => editorBridgeRef.current?.onFilesChange?.(files)}
      pickAttachment={pickAttachment}
      composerControlsDisabled={composerControlsDisabled || leaseObserver}
      composerReadOnly={leaseObserver}
      leadingControls={(
        <>
          {activePlusMenu ? <ComposerPlusTrigger controller={activePlusMenu} disabled={composerControlsDisabled} /> : null}
          <PluginSlot
            slot="composer.actions"
            props={{ sessionId: surfaceProps.sessionId, isStreaming: snapshot.isStreaming }}
          />
          {showPlanModeControl && planMode ? (
            <PlanModeTrigger planMode={planMode} onToggle={() => surfaceProps.onTogglePlanMode?.()} />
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
      )}
    />
  )
}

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
      onSelect={(mode) => {
        onCloseAccessMenu()
        if (mode !== agentAccessMode) onAccessModeChange?.(mode)
      }}
    />
  )
}
