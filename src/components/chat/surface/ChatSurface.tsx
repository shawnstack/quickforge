/* eslint-disable react-refresh/only-export-components -- exports the ChatSurface component plus the pure send flow, agent snapshot and release-gate helpers covered by tests. */
import { Component, forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createMessageWindow } from '../windowed-messages'
import { createScrollOwner, type ScrollOwner } from '../scroll-owner'
import type { ScrollAnchor } from '../scroll-anchor'
import { isInsideHiddenView, subscribeSessionViewActivity } from '@/lib/session-view-activity'
import { releaseProcessGroups } from '../panel-decoration/process-folding'
import type { GoalState } from '@/lib/goal'
import { t } from '@/lib/i18n'
import type { AgentEvent, Attachment, SurfaceEditorBridgeElement } from './ChatTypes'
import { MessageList } from './MessageList'
import { useShowActivityWindow, type ShowActivityWindow } from './bot-summary-navigation'
import { TodoWriteSummary } from './TodoWriteSummary'
import { GoalControlStrip } from './GoalControlStrip'
import { TurnSummaryHandoffStrip } from './TurnSummaryHandoffStrip'
import { ComposerNextIntentsSlot, useChatSurfaceNextIntents } from './use-next-intents-surface'
import { ModelRetryNotice, ReconnectNotice, UnreachableStrip, useSseConnectionStatus } from './ConnectionNotices'
import { resolveAssistantWaitingRow } from './AssistantWaitingBubble'
import { isRenderableMessage } from './content-parts'
import { CommandActionsEnabledContext, InlineCardsSurfaceContext, LocalFilePathHandlerContext } from './surface-context'
import { useInlineCardsSurfaceState } from '../inline-cards/use-inline-cards-surface'
import { MessageActionsContext } from './message-actions-context'
import { buildGoalControlStripView } from '../panel-decoration/goal-control-strip'
import { isSnapshotRefreshEvent, isStreamingDeltaEvent, readAgentSnapshot, runSendMessage, type AgentSurfaceSnapshot, type SendMessageContext } from './chat-surface-agent'
import { shouldReleaseProcessGroups, type ProcessGroupReleaseGate } from './process-group-release-gate'
import type { MessageAreaProps, WindowedChatSurfaceHandle, WindowedChatSurfaceProps } from './chat-surface-types'
import { executeWindowTransaction, measureMessageViewport, publishNextWindow, readWindow, syncHistoryWindow, useAutoFillMessageWindow } from './chat-surface-window'
import { useAgentAccessMenu, useComposerStoreControls, useSessionLeaseActions, useSurfaceEditorBridge, useSurfaceSendMessage } from './use-chat-surface-controls'
import { usePinnedSummaryContentInset } from './usePinnedSummaryContentInset'
import { ChatAgentAccessPortal, ChatComposerEditor, ChatComposerPlusSlot, ChatSessionLeaseBanner, ComposerMascotSlot } from './ChatComposerControls'

export {
  isSnapshotRefreshEvent,
  readAgentSnapshot,
  runSendMessage,
  shouldReleaseProcessGroups,
  type AgentSurfaceSnapshot,
  type ProcessGroupReleaseGate,
  type SendMessageContext,
  type WindowedChatSurfaceHandle,
}

type ProcessGroupReleaseBoundaryProps = ProcessGroupReleaseGate & {
  children?: ReactNode
  getReleaseRoot: () => HTMLElement | null
  onReleased?: () => void
}

/**
 * Coordinates folded process-group release before React mutates the message
 * list and triggers synchronous re-folding in the matching commit.
 */
export class ProcessGroupReleaseBoundary extends Component<ProcessGroupReleaseBoundaryProps> {
  getSnapshotBeforeUpdate(prevProps?: Readonly<ProcessGroupReleaseBoundaryProps>) {
    if (!shouldReleaseProcessGroups(prevProps, this.props)) return false
    return this.release()
  }

  componentDidUpdate(_prevProps?: Readonly<ProcessGroupReleaseBoundaryProps>, _prevState?: unknown, released = false) {
    if (released) this.props.onReleased?.()
  }

  componentWillUnmount() {
    this.release()
  }

  private release() {
    const root = this.props.getReleaseRoot()
    if (!root) return false
    return releaseProcessGroups(root).groups > 0
  }

  render() {
    return this.props.children
  }
}

/**
 * Memoized message stream region isolated from composer keystroke renders so
 * typing cannot trigger process-group release/refold cycles.
 */
const MessageArea = memo(function MessageArea(props: MessageAreaProps & { showActivityWindow: ShowActivityWindow }) {
  const {
    contentRef, processScopeKey, messages, fullMessages, messageIndexOffset, atTail,
    tools, pendingToolCalls, isStreaming, streamingAssistant, onCostClick, persistDegraded,
    compactionNotice = null, assistantWaiting = false, connectionStatus = null, modelRetryInfo = null,
    rolledBackTurns, processDisplayMode = 'standard',
  } = props
  const rendersStreamingRow = isStreaming && atTail && Boolean(streamingAssistant)
  const assistantWaitingRow = useMemo(
    () => resolveAssistantWaitingRow({
      messages,
      waiting: assistantWaiting && !compactionNotice,
      streaming: isStreaming,
      isRenderable: isRenderableMessage,
    }),
    [assistantWaiting, isStreaming, messages, compactionNotice],
  )
  return (
    <div className="mx-auto max-w-3xl p-4 pb-4" ref={contentRef}>
      <div className="flex flex-col gap-3">
        <MessageList
          messages={messages} fullMessages={fullMessages}
          messageIndexOffset={messageIndexOffset} hasEarlierMessages={props.hasEarlierMessages}
          showActivityWindow={props.showActivityWindow}
          tools={tools} pendingToolCalls={pendingToolCalls}
          streamingAssistant={rendersStreamingRow ? streamingAssistant : undefined}
          onCostClick={onCostClick}
          persistDegraded={persistDegraded}
          assistantWaitingRow={assistantWaitingRow}
          compactionNotice={compactionNotice}
          enableNativeProcessFolding
          processDisplayMode={processDisplayMode}
          isStreaming={isStreaming && atTail}
          actionsStreaming={isStreaming}
          processScopeKey={processScopeKey}
          rolledBackTurns={rolledBackTurns}
        />
        {isStreaming && atTail ? (
          <div className="qf-streaming-message mb-3 flex flex-col gap-3">
            <span className="mx-4 inline-block h-4 w-2 animate-pulse bg-muted-foreground" />
          </div>
        ) : null}
        {connectionStatus || modelRetryInfo ? (
          <>
            <ReconnectNotice status={connectionStatus} />
            <ModelRetryNotice info={modelRetryInfo} />
          </>
        ) : null}
      </div>
    </div>
  )
})

/** Main windowed chat surface orchestrating message history, scroll ownership, and the composer dock. */
export const ChatSurface = forwardRef<WindowedChatSurfaceHandle, WindowedChatSurfaceProps>(function ChatSurface(
  props,
  ref,
) {
  const {
    agent,
    enableCompactionDivider = true,
    readOnly = false,
    chatPanelRevision,
    commandActionsEnabled = true,
    isReplyWaiting = false,
    onWindowChanged,
    enableConnectionNotices = true,
    modelRetryInfo = null,
    sessionId,
    enableGoalStrip = false,
    onGoalAction,
    onOpenLocalFilePath,
    enableComposerPlusMenu = false,
    composerMascot,
    showAgentAccessControl = false,
    agentAccessMode = 'default',
    leaseObserver = false,
    leaseDegraded = false,
    turnSummaryHandoff = null,
    messageActions = null,
    rolledBackTurns,
    processDisplayMode = 'standard',
  } = props

  const [snapshot, setSnapshot] = useState<AgentSurfaceSnapshot | null>(() => (agent ? readAgentSnapshot(agent) : null))
  const connectionStatus = useSseConnectionStatus()
  const { leaseTakeOverPending, leaseRetryPending, handleTakeOverLease, handleRetryLease } = useSessionLeaseActions({
    onTakeOverLease: props.onTakeOverLease,
    onRetryLease: props.onRetryLease,
  })
  const snapshotRef = useRef(snapshot)
  const [windowController] = useState(() => createMessageWindow())
  const [messageWindow, setMessageWindow] = useState(() => {
    const messages = snapshot?.messages ?? []
    windowController.setFullMessages(messages)
    return readWindow(windowController, messages)
  })
  const committedWindowRef = useRef(messageWindow)
  const publishedWindowRef = useRef(messageWindow)
  const fullMessagesRef = useRef(snapshot?.messages ?? [])
  const windowCommitCallbacksRef = useRef<Array<() => void>>([])
  const pageInFlightRef = useRef(false)
  const fillInFlightRef = useRef(false)

  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const composerDockRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const editorBridgeRef = useRef<SurfaceEditorBridgeElement | null>(null)
  const autoScrollRef = useRef(true)
  const pendingAnchorRef = useRef<ScrollAnchor | null>(null)

  const {
    composerStore, applyEditorText, applyEditorAttachments, openAttachmentPicker, pickAttachment, activePlusMenu,
  } = useComposerStoreControls(enableComposerPlusMenu, props.onDismissComposerSuggestions)

  const {
    triggerRef: accessTriggerRef,
    menuRef: accessMenuRef,
    open: accessMenuOpen,
    anchor: accessMenuAnchor,
    close: closeAccessMenu,
    toggle: toggleAccessMenu,
  } = useAgentAccessMenu(showAgentAccessControl, props.onDismissComposerSuggestions)

  const publishWindow = useCallback(() => {
    publishNextWindow(windowController, fullMessagesRef.current, publishedWindowRef, windowCommitCallbacksRef, setMessageWindow)
  }, [windowController])

  const resumeTail = useCallback(() => {
    autoScrollRef.current = true
    windowController.resetToTail()
    windowController.setFullMessages(fullMessagesRef.current, true)
    publishWindow()
  }, [publishWindow, windowController])

  const inlineCardsSurface = useInlineCardsSurfaceState({
    agent,
    sessionId,
    readOnly: Boolean(readOnly || leaseObserver || leaseDegraded),
    isStreaming: Boolean(snapshot?.isStreaming),
    composerStore,
    applyEditorText,
    onReturnToTail: resumeTail,
  })

  const measureViewport = useCallback(() => measureMessageViewport(scrollContainerRef.current), [])

  const scrollOwnerRef = useRef<ScrollOwner | null>(null)
  if (!scrollOwnerRef.current) {
    scrollOwnerRef.current = createScrollOwner({
      getContainer: () => scrollContainerRef.current,
      canFollowTail: () => windowController.coversTail(),
    })
  }

  const runWindowTransaction = useCallback(
    (mutate: () => boolean, options: { anchor?: boolean; follow?: 'freeze' | 'keep' } = {}) => executeWindowTransaction(
      {
        scrollContainerRef, scrollOwnerRef, pageInFlightRef, autoScrollRef,
        pendingAnchorRef, windowCommitCallbacksRef, windowController, measureViewport, publishWindow,
      },
      mutate,
      options,
    ),
    [measureViewport, publishWindow, windowController],
  )

  const showActivityWindow = useShowActivityWindow(windowController, runWindowTransaction, pageInFlightRef, windowCommitCallbacksRef)

  useLayoutEffect(() => {
    committedWindowRef.current = messageWindow
    const callbacks = windowCommitCallbacksRef.current.splice(0)
    const anchor = pendingAnchorRef.current
    if (anchor) {
      pendingAnchorRef.current = null
      scrollOwnerRef.current?.apply({ kind: 'anchor', anchor })
    }
    callbacks.forEach((callback) => callback())
    const container = scrollContainerRef.current
    if (autoScrollRef.current && container && !isInsideHiddenView(container)) {
      scrollOwnerRef.current?.apply({ kind: 'tail' })
    }
    windowController.setViewport(container && !isInsideHiddenView(container) ? measureViewport() : null)
    onWindowChanged?.()
  }, [measureViewport, messageWindow, onWindowChanged, windowController])

  useAutoFillMessageWindow({
    scrollContainerRef, fillInFlightRef, autoScrollRef, windowCommitCallbacksRef,
    windowController, messageWindow, measureViewport, publishWindow,
  })

  useEffect(() => () => {
    windowCommitCallbacksRef.current.splice(0).forEach((callback) => callback())
  }, [])

  useImperativeHandle(
    ref,
    () => ({
      setInput: (text: string, attachments?: Attachment[]) => {
        applyEditorText(text)
        if (attachments !== undefined) applyEditorAttachments(attachments)
      },
      setAutoScroll: (enabled: boolean) => {
        autoScrollRef.current = enabled
      },
      isFollowing: () => autoScrollRef.current,
      coversTail: () => windowController.coversTail(),
      returnToTail: () => resumeTail(),
      getWindowMessages: () => committedWindowRef.current.messages,
      getWindowStart: () => committedWindowRef.current.start,
      getMessageAt: (fullIndex: number) => {
        const window = committedWindowRef.current
        const localIndex = fullIndex - window.start
        return localIndex >= 0 && localIndex < window.messages.length ? window.messages[localIndex] : undefined
      },
      loadMoreMessages: () => runWindowTransaction(() => windowController.loadMore() !== null),
      showMessageIndex: (index: number) => runWindowTransaction(() => windowController.showMessageIndex(index) !== null, { anchor: false }),
      loadNewerMessages: () => runWindowTransaction(() => windowController.loadNewer() !== null, { follow: 'keep' }),
      captureScrollAnchor: () => {
        const captured = scrollOwnerRef.current?.capture() ?? null
        if (!captured) return () => undefined
        pendingAnchorRef.current = captured
        return () => {
          if (pendingAnchorRef.current === captured) pendingAnchorRef.current = null
        }
      },
    }),
    [applyEditorText, applyEditorAttachments, resumeTail, runWindowTransaction, windowController],
  )

  const syncSnapshot = useCallback(() => {
    if (!agent) return
    const next = readAgentSnapshot(agent, snapshotRef.current ?? undefined)
    syncHistoryWindow({ scrollContainerRef, scrollOwnerRef, windowController, pendingAnchorRef, autoScrollRef, measureViewport }, snapshotRef.current, next)
    snapshotRef.current = next
    fullMessagesRef.current = next.messages
    setSnapshot(next)
    publishWindow()
  }, [agent, measureViewport, publishWindow, windowController])

  const streamSyncFrameRef = useRef<number | null>(null)
  const hiddenSyncDirtyRef = useRef(false)

  const cancelPendingStreamSync = useCallback(() => {
    if (streamSyncFrameRef.current === null) return
    if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(streamSyncFrameRef.current)
    }
    streamSyncFrameRef.current = null
  }, [])

  const isInHiddenSlot = useCallback(
    () => Boolean(sessionId && isInsideHiddenView(scrollContainerRef.current)),
    [sessionId],
  )

  const scheduleStreamSync = useCallback(() => {
    if (isInHiddenSlot()) {
      hiddenSyncDirtyRef.current = true
      cancelPendingStreamSync()
      return
    }
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      syncSnapshot()
      return
    }
    if (streamSyncFrameRef.current !== null) return
    streamSyncFrameRef.current = window.requestAnimationFrame(() => {
      streamSyncFrameRef.current = null
      if (isInHiddenSlot()) {
        hiddenSyncDirtyRef.current = true
        return
      }
      syncSnapshot()
    })
  }, [cancelPendingStreamSync, isInHiddenSlot, syncSnapshot])

  const flushStreamSync = useCallback(() => {
    cancelPendingStreamSync()
    if (isInHiddenSlot()) {
      hiddenSyncDirtyRef.current = true
      return
    }
    syncSnapshot()
  }, [cancelPendingStreamSync, isInHiddenSlot, syncSnapshot])

  useEffect(() => {
    if (!agent) {
      cancelPendingStreamSync()
      hiddenSyncDirtyRef.current = false
      snapshotRef.current = null
      setSnapshot(null)
      return
    }
    windowController.resetToTail()
    hiddenSyncDirtyRef.current = false
    syncSnapshot()
    const unsubscribe = agent.subscribe((event: AgentEvent) => {
      if (!isSnapshotRefreshEvent(event.type)) return
      if (isStreamingDeltaEvent(event.type)) {
        scheduleStreamSync()
        return
      }
      flushStreamSync()
    })
    return () => {
      cancelPendingStreamSync()
      unsubscribe()
    }
  }, [agent, cancelPendingStreamSync, flushStreamSync, scheduleStreamSync, syncSnapshot, windowController])

  useEffect(() => {
    if (!sessionId || !agent) return
    return subscribeSessionViewActivity(sessionId, (active) => {
      if (!active || !hiddenSyncDirtyRef.current) return
      hiddenSyncDirtyRef.current = false
      cancelPendingStreamSync()
      syncSnapshot()
    })
  }, [agent, cancelPendingStreamSync, sessionId, syncSnapshot])

  useEffect(() => {
    if (!agent || chatPanelRevision === undefined) return
    syncSnapshot()
  }, [chatPanelRevision, agent, syncSnapshot])

  const sendMessage = useSurfaceSendMessage({
    agent, composerStore, onApiKeyRequired: props.onApiKeyRequired,
    onBeforeSend: props.onBeforeSend, persistRestoredSendDraft: props.persistRestoredSendDraft,
    applyEditorText, applyEditorAttachments, resumeTail,
  })

  useSurfaceEditorBridge({
    agent, composerDockRef, editorBridgeRef, composerStore,
    applyEditorText, applyEditorAttachments, sendMessage,
  })

  const handlePickAttachment = useCallback(() => {
    openAttachmentPicker?.()
  }, [openAttachmentPicker])

  const nextIntents = useChatSurfaceNextIntents({ sessionId, snapshot, messageOffset: snapshot?.messageOffset, readOnly, isReplyWaiting, leaseObserver, turnSummaryVisible: Boolean(turnSummaryHandoff?.visible), composerStore, composerDockRef, applyEditorText, sendMessage })

  usePinnedSummaryContentInset({ panelRef, enabled: Boolean(agent && snapshot) })

  const goalState = ((agent?.state as { goal?: GoalState | null } | undefined)?.goal) ?? null
  const messageActionConfig = useMemo(
    () => (messageActions && messageActions.goal === undefined ? { ...messageActions, goal: goalState } : messageActions),
    [goalState, messageActions],
  )

  if (!agent || !snapshot) {
    return <div className="qf-chat-panel p-4 text-center text-muted-foreground">{t('noSessionSet')}</div>
  }

  const streamingAssistant = snapshot.streamingMessage?.role === 'assistant' ? snapshot.streamingMessage : undefined
  const goalStripOccupiesRow = Boolean(enableGoalStrip && sessionId && onGoalAction && goalState && buildGoalControlStripView(goalState))
  const candidateNextIntents = goalStripOccupiesRow ? null : nextIntents.items

  return (
    <CommandActionsEnabledContext.Provider value={commandActionsEnabled}>
      <LocalFilePathHandlerContext.Provider value={onOpenLocalFilePath ?? null}>
        <InlineCardsSurfaceContext.Provider value={inlineCardsSurface}>
        <MessageActionsContext.Provider value={messageActionConfig}>
          <div ref={panelRef} className="qf-chat-panel flex h-full min-h-0 flex-col bg-background text-foreground">
          <div className="qf-scroll-container flex-1 overflow-y-auto" ref={scrollContainerRef}>
            <MessageArea
              contentRef={contentRef}
              processScopeKey={sessionId}
              messages={messageWindow.messages} fullMessages={snapshot.messages}
              messageIndexOffset={messageWindow.start} hasEarlierMessages={(snapshot.messageOffset ?? 0) > 0}
              showActivityWindow={showActivityWindow}
              atTail={messageWindow.atTail}
              tools={snapshot.tools}
              pendingToolCalls={snapshot.pendingToolCalls}
              isStreaming={snapshot.isStreaming}
              streamingAssistant={streamingAssistant}
              onCostClick={props.onCostClick}
              persistDegraded={snapshot.persistDegraded}
              compactionNotice={enableCompactionDivider ? snapshot.compactionNotice : null}
              assistantWaiting={isReplyWaiting}
              connectionStatus={enableConnectionNotices ? connectionStatus ?? null : null}
              modelRetryInfo={enableConnectionNotices ? modelRetryInfo ?? null : null}
              rolledBackTurns={rolledBackTurns}
              processDisplayMode={processDisplayMode}
            />
          </div>
          {enableConnectionNotices ? <UnreachableStrip status={connectionStatus} /> : null}
          {readOnly ? (
            <ChatSessionLeaseBanner visible={leaseObserver || leaseDegraded} holder={snapshot.sessionLease?.holder ?? null} surfaceProps={props} onTakeOver={handleTakeOverLease} takingOver={leaseTakeOverPending} onRetry={handleRetryLease} retrying={leaseRetryPending} />
          ) : (
            <div className="shrink-0" ref={composerDockRef}>
              <div className="quickforge-composer-stack mx-auto max-w-3xl px-2">
                <ChatSessionLeaseBanner visible={leaseObserver || leaseDegraded} holder={snapshot.sessionLease?.holder ?? null} surfaceProps={props} onTakeOver={handleTakeOverLease} takingOver={leaseTakeOverPending} onRetry={handleRetryLease} retrying={leaseRetryPending} />
                <TodoWriteSummary snapshot={snapshot.todoSnapshot} idle={!snapshot.isStreaming} />
                <ChatComposerPlusSlot controller={activePlusMenu} surfaceProps={props} onPickAttachment={handlePickAttachment} currentModel={snapshot.model} thinkingLevel={snapshot.thinkingLevel} composerControlsDisabled={(props.composerControlsDisabled ?? false) || leaseObserver} showAgentAccessControl={showAgentAccessControl} agentAccessMode={agentAccessMode} onOpenAccessMenu={toggleAccessMenu} />
                {enableGoalStrip && sessionId && onGoalAction ? (
                  <GoalControlStrip sessionId={sessionId} goal={goalState} enabled={enableGoalStrip} onAction={onGoalAction} />
                ) : null}
                <TurnSummaryHandoffStrip snapshot={turnSummaryHandoff} onConfirm={props.onConfirmTurnSummaryHandoff} onSnooze={props.onSnoozeTurnSummaryHandoff} />
                {candidateNextIntents ? (
                  <ComposerNextIntentsSlot composerStore={composerStore} items={candidateNextIntents} onFill={nextIntents.onFill} onSend={nextIntents.onSend} onDismiss={nextIntents.onDismiss} />
                ) : null}
                <div className="relative">
                  <ChatComposerEditor
                    agent={agent}
                    isStreaming={snapshot.isStreaming}
                    currentModel={snapshot.model}
                    thinkingLevel={snapshot.thinkingLevel}
                    isReplyWaiting={isReplyWaiting}
                    sessionId={sessionId}
                    enableAttachments={props.enableAttachments ?? true} enableModelSelector={props.enableModelSelector ?? true}
                    composerControlsDisabled={props.composerControlsDisabled ?? false} leaseObserver={leaseObserver}
                    showPlanModeControl={props.showPlanModeControl ?? false} planMode={props.planMode ?? false}
                    showAgentAccessControl={showAgentAccessControl} agentAccessMode={agentAccessMode}
                    isRemoteSession={Boolean(props.isRemoteExecution || snapshot.isRemote)}
                    inlinePrediction={nextIntents.inlinePrediction}
                    onAcceptInlinePrediction={nextIntents.onAcceptInlinePrediction}
                    onDismissInlinePrediction={nextIntents.onDismissInlinePrediction}
                    onBeforeAbort={props.onBeforeAbort}
                    onModelSelect={props.onModelSelect}
                    onTogglePlanMode={props.onTogglePlanMode}
                    composerStore={composerStore}
                    editorBridgeRef={editorBridgeRef}
                    activePlusMenu={activePlusMenu}
                    accessTriggerRef={accessTriggerRef}
                    accessMenuOpen={accessMenuOpen}
                    onToggleAccessMenu={toggleAccessMenu}
                    onSendMessage={sendMessage}
                    pickAttachment={pickAttachment}
                  />
                  <ComposerMascotSlot composerMascot={composerMascot} composerStore={composerStore} goalStripOccupiesRow={goalStripOccupiesRow} hasCandidateNextIntents={Boolean(candidateNextIntents)} />
                </div>
                <div className="qf-usage-spacer h-5" aria-hidden="true" />
              </div>
            </div>
          )}
        </div>
        <ChatAgentAccessPortal
          showAgentAccessControl={showAgentAccessControl}
          agentAccessMode={agentAccessMode}
          accessMenuOpen={accessMenuOpen}
          accessMenuAnchor={accessMenuAnchor}
          accessMenuRef={accessMenuRef}
          onCloseAccessMenu={closeAccessMenu}
          onAccessModeChange={props.onAccessModeChange}
        />
        </MessageActionsContext.Provider>
        </InlineCardsSurfaceContext.Provider>
      </LocalFilePathHandlerContext.Provider>
    </CommandActionsEnabledContext.Provider>
  )
})
