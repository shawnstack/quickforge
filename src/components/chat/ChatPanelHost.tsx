import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { ChatSurface, type ChatSurfaceProps } from './surface'
import type { WindowedChatSurfaceHandle } from './surface/ChatSurface'
import type { ServerAgent } from '@/lib/server-agent'
import type { SessionLeaseSnapshot } from '@/lib/session-lease-client'
import { getLocalWorkspaceTools } from '@/lib/local-tools'
import type { MessageWithUsage } from './chat-utils'
import { createScrollSync } from './scroll-sync'
import { createContextUsageIndicator } from './context-usage'
import {
  decorateMessages, decorateStreamingMessages, decorateEditor,
  createScrollToBottomButton, createTurnErrorTracker, removeSubagentRunningIndicator,
  isDockLiveStatusEvent, resolveDockLiveStatusFromAgent, submitAskTextToPendingAsk,
} from './panel-decoration'
import { t } from '@/lib/i18n'
import { logger } from '@/lib/logger'
import { scheduleAfterPaint } from '@/lib/schedule-after-paint'
import { markSessionOpen } from '@/lib/session-open-timing'
import { subscribeSessionViewActivity, isSessionViewActive } from '@/lib/session-view-activity'
import { createMessageRowSnapshot } from './panel-decoration/message-rows'
import { getCachedToolDisplaySettings, subscribeToolDisplaySettings } from '@/lib/tool-display-settings'
import { useTaskToastsStore } from '@/stores/task-toasts-store'
import { extractToolExecutionArtifacts } from '@/lib/tool-artifacts'
import type { ToolExecutionEvent } from '@/lib/tool-execution-events'
import { getGitStatus } from '../workspace/workspace-api'
import { applyChatPagePolicy, QUICKFORGE_CHAT_CAPABILITIES, SIDE_CHAT_UI_CAPABILITIES } from '@/lib/chat-capabilities'
import { isBotProject } from '@/lib/bot-project'
import { setupDecoratePipeline } from './panel-wiring/decorate-pipeline'
import { setupManualCompaction, type ManualCompactionEvent } from './panel-wiring/manual-compaction'
import type { TurnSummaryHandoffSnapshot } from './panel-wiring/turn-summary-handoff'
import { syncPendingApprovalCards, type ApprovalCardsAgent } from './panel-wiring/approval-cards'
import {
  buildPropsRefSnapshot, createHistoryPager, createPanelSessionRuntime, normalizeHostProps, scheduleBackgroundHydration,
  useChatSurfaceExtraProps, useComposerDrafts, useHostRuntimeRefs, usePlanModeControl, useProjectCommands,
  useSessionLease, waitForComposerSend,
  type AgentWithCompaction, type AgentWithGoal, type ChatPanelHostBaseProps, type PropsRef, type SideChatComposerDraftMemory,
} from './panel-host'

export type { SideChatComposerDraftMemory }

type ChatPanelHostProps = ChatPanelHostBaseProps & {
  hideTurnNavigation?: boolean
  onRollbackTurn?: (turnIds: string[]) => void
}

const CHAT_COMPACT_WIDTH_THRESHOLD = 640
const CHAT_COMPACT_WIDTH_RELEASE = 672

export const ChatPanelHost = memo(function ChatPanelHost(rawProps: ChatPanelHostProps) {
  const hostProps = normalizeHostProps(rawProps)
  const { agent, revision, project, projectId, readOnly, allowModelControls, sideChatInputMemory, agentRuntimeScopeId } = hostProps
  const { rolledBackTurns, restoredDraft, hideTurnNavigation, newChatEmptyState } = hostProps
  const capabilities = rawProps.capabilities ?? QUICKFORGE_CHAT_CAPABILITIES
  const sideChatMode = hostProps.mode === 'side-chat'

  const hostRef = useRef<HTMLDivElement | null>(null)
  const surfaceRef = useRef<WindowedChatSurfaceHandle | null>(null)
  const runtimeRefs = useHostRuntimeRefs()
  const { decorateFnRef, scheduleDecorateRef, requestSurfaceDecorate, requestSurfaceDecorateNow } = runtimeRefs
  const [gitBranch, setGitBranch] = useState<string>()
  const [replyWaiting, setReplyWaiting] = useState(false)
  const [modelRetryInfo, setModelRetryInfo] = useState<{ attempt: number; maxAttempts: number } | null>(null)
  const [turnSummaryHandoff, setTurnSummaryHandoff] = useState<TurnSummaryHandoffSnapshot | null>(null)

  const effectiveCapabilities = useMemo(
    () => applyChatPagePolicy(sideChatMode ? SIDE_CHAT_UI_CAPABILITIES : capabilities, {
      readOnly,
      disableFork: sideChatMode ? false : hostProps.disableFork,
    }),
    [sideChatMode, capabilities, readOnly, hostProps.disableFork],
  )

  const { leaseObserver, leaseDegraded, takeOverLease } = useSessionLease(agent, readOnly, sideChatMode)
  const { planMode, setPlanMode, togglePlanMode } = usePlanModeControl(agent, effectiveCapabilities.planMode)
  const drafts = useComposerDrafts({
    hostRef,
    sessionId: agent?.sessionId,
    chatScope: hostProps.chatScope,
    projectId,
    onRestoredDraftConsumed: hostProps.onRestoredDraftConsumed,
  })
  const { syncRestoredDraft, tryRestorePendingDraft } = drafts

  const propsRef = useRef<PropsRef>(buildPropsRefSnapshot(rawProps, {
    onTogglePlanMode: togglePlanMode,
    planMode,
    capabilities: effectiveCapabilities,
    gitBranch,
  }))
  useEffect(() => {
    propsRef.current = {
      ...buildPropsRefSnapshot(rawProps, { onTogglePlanMode: togglePlanMode, planMode, capabilities: effectiveCapabilities, gitBranch }),
      onAnswerAsk: rawProps.onAnswerAsk,
    }
    syncRestoredDraft(restoredDraft)
  })

  const gitProjectId = project?.id ?? projectId
  const botProject = isBotProject(project)

  useEffect(() => {
    let disposed = false
    if (sideChatMode || botProject) {
      setGitBranch(undefined)
      return () => { disposed = true }
    }

    const controller = new AbortController()
    queueMicrotask(() => {
      if (disposed) return
      if (!gitProjectId) {
        setGitBranch(undefined)
        return
      }
      getGitStatus(gitProjectId, controller.signal, { light: true })
        .then((status) => { if (!disposed) setGitBranch(status.isGitRepository ? status.branch : undefined) })
        .catch((err: unknown) => {
          if (disposed || controller.signal.aborted) return
          logger.warn('Failed to load git branch:', err)
          setGitBranch(undefined)
        })
    })

    return () => {
      disposed = true
      controller.abort()
    }
  }, [sideChatMode, botProject, gitProjectId, revision])

  const projectCommands = useProjectCommands({
    projectId: project?.id,
    revision,
    commandsEnabled: effectiveCapabilities.commands,
    taskLauncherVisible: hostProps.taskLauncherVisible,
    onTaskLauncherDismiss: hostProps.onTaskLauncherDismiss,
    scheduleDecorateRef,
  })

  const runtimeHostOptions = useMemo(() => ({
    readOnly,
    projectId: project?.id ?? projectId,
    sideChatInputMemory,
    showTurnNavigation: hostProps.showTurnNavigation,
    taskLauncherEnabled: hostProps.taskLauncherEnabled,
    anchorSentUserMessage: hostProps.anchorSentUserMessage,
    onComposerSend: hostProps.onComposerSend,
  }), [readOnly, project?.id, projectId, sideChatInputMemory, hostProps.showTurnNavigation, hostProps.taskLauncherEnabled, hostProps.anchorSentUserMessage, hostProps.onComposerSend])

  const turnErrorTracker = useMemo(
    () => createTurnErrorTracker(),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset error retry tracker per session/agent scope.
    [agent, agentRuntimeScopeId],
  )

  useEffect(() => {
    const host = hostRef.current
    if (!host || !agent) return
    const panel = host.querySelector<HTMLElement>('.qf-chat-panel')
    if (!panel) return
    setPlanMode(false)
    const sessionId = agent.sessionId
    let disposed = false
    let observer: MutationObserver | undefined
    setReplyWaiting(agent.state.isStreaming)
    let cancelInitialRenderReady: (() => void) | undefined
    let cancelHydration: (() => void) | undefined
    let pendingHistoryHydration = false
    let historyHydrated = false

    const captureAnchor = () => disposed ? undefined : surfaceRef.current?.captureScrollAnchor()
    const publishViewReady = () => {
      if (disposed) return
      cancelInitialRenderReady?.()
      cancelInitialRenderReady = scheduleAfterPaint(() => {
        cancelInitialRenderReady = undefined
        if (disposed) return
        markSessionOpen(sessionId, 'first-paint')
        propsRef.current.onInitialRenderReady?.(sessionId)
        if (!pendingHistoryHydration || historyHydrated) return
        historyHydrated = true
        pendingHistoryHydration = false
        cancelHydration = scheduleBackgroundHydration(agent, () => disposed, captureAnchor)
      })
    }

    const activityKey = agentRuntimeScopeId ?? agent.sessionId
    const unsubscribeActivity = subscribeSessionViewActivity(
      activityKey,
      (active) => {
        if (disposed) return
        if (!active) {
          runtime.flushComposerDraft()
          return
        }
        decorateFnRef.current?.()
        publishViewReady()
      },
    )

    const scrollSync = createScrollSync({
      panel,
      setAutoScroll: (enabled) => surfaceRef.current?.setAutoScroll(enabled),
      getFollowing: () => surfaceRef.current?.isFollowing() ?? true,
      canFollowTail: () => surfaceRef.current?.coversTail() ?? true,
      hasEarlier: () => (surfaceRef.current?.getWindowStart() ?? 0) > 0 || ('messageOffset' in agent && agent.messageOffset > 0),
      onReachTop: () => { void loadOlder() },
      onReachBottom: () => { void surfaceRef.current?.loadNewerMessages() },
    })
    const loadOlder = createHistoryPager(agent, () => disposed ? null : surfaceRef.current, scrollSync.beginProgrammaticScroll)
    runtimeRefs.setScrollSync(scrollSync)

    const scrollBottomButton = createScrollToBottomButton({
      panel,
      canFollowTail: () => surfaceRef.current?.coversTail() ?? true,
      returnToTail: () => surfaceRef.current?.returnToTail(),
      onJumpSettled: () => {
        const container = panel.querySelector<HTMLElement>('.qf-chat-panel .qf-scroll-container')
        if (container && container.scrollHeight - container.scrollTop - container.clientHeight <= 120) scrollSync.enable()
      },
      getLiveStatus: () => resolveDockLiveStatusFromAgent(agent as ServerAgent, sideChatMode),
    })

    const compactionAvailable = !sideChatMode && !readOnly
      && !('shareId' in agent)
      && (agent as AgentWithCompaction).sessionSource !== 'acp'
      && effectiveCapabilities.compaction
    const leaseObservedNow = () => {
      if (typeof (agent as { enableSessionLease?: unknown }).enableSessionLease !== 'function') return false
      const lease = (agent.state as { sessionLease?: SessionLeaseSnapshot }).sessionLease
      return lease !== undefined && lease.isOwner === false
    }
    const agentCanWrite = () => {
      const canWrite = (agent as { canWrite?: () => boolean }).canWrite
      return typeof canWrite !== 'function' || canWrite.call(agent)
    }

    const manualCompaction = setupManualCompaction({
      sessionId,
      isStreaming: () => agent.state.isStreaming,
      canWrite: agentCanWrite,
      send: async (text) => {
        const send = await waitForComposerSend(panel)
        if (!send) return false
        send(text)
        return true
      },
      addToast: (toast) => useTaskToastsStore.getState().addToast(toast),
      onChange: () => {
        if (!disposed) window.requestAnimationFrame(() => contextUsage.update())
        runtime.turnSummaryController?.refresh()
      },
    })

    const runtime = createPanelSessionRuntime({
      host, panel, hostRef, surfaceRef, agent, sessionId, sideChatMode,
      hostProps: runtimeHostOptions,
      capabilitiesEnabled: effectiveCapabilities.capabilitySuggestions,
      compactionAvailable,
      drafts, projectCommands, runtimeRefs, propsRef, setTurnSummaryHandoff, scrollSync,
      isDisposed: () => disposed, captureAnchor, leaseObservedNow, agentCanWrite,
      isManualCompacting: () => manualCompaction.isCompacting(),
      onResetSideChatDraft: () => sideChatInputMemory?.set(''),
      submitAskText: (text) => submitAskTextToPendingAsk(panel, text, (agent as ServerAgent).state.pendingAsk?.askId),
    })
    const { taskLauncher, messageQueue, turnNavigation } = runtime

    const contextUsage = createContextUsageIndicator({
      ...runtime.buildContextUsageBase(),
      renderModelRing: !sideChatMode ? () => getCachedToolDisplaySettings().showContextUsage : false,
      getCompactionState: compactionAvailable ? () => ({
        compacting: manualCompaction.isCompacting(),
        disabled: agent.state.isStreaming || leaseObservedNow() || !agentCanWrite(),
      }) : undefined,
      onCompact: compactionAvailable ? manualCompaction.trigger : undefined,
    })

    const unsubscribeToolDisplaySettings = subscribeToolDisplaySettings(() => {
      if (disposed) return
      if (propsRef.current.capabilities.contextUsage) contextUsage.update()
      else contextUsage.cleanup()
    })

    const syncProcessStreamingState = () => {
      if (agent.state.isStreaming) panel.dataset.quickforgeAgentStreaming = 'true'
      else delete panel.dataset.quickforgeAgentStreaming
    }
    const messageRowSnapshot = createMessageRowSnapshot(panel)

    const decorate = () => {
      if (disposed || !panel.isConnected) return
      syncProcessStreamingState()
      const props = propsRef.current
      messageRowSnapshot.invalidate()
      const messageRows = messageRowSnapshot.rows()
      runtime.syncSessionArtifacts()

      try {
        decorateMessages({
          ...runtime.buildMessagesBase(messageRows, props),
          onRetryAfterError: async (errorMessage, fallbackRetry) => {
            const serverAgent = agent as ServerAgent
            if (typeof serverAgent.retryFailedPrompt === 'function') {
              const result = await serverAgent.retryFailedPrompt(errorMessage as import('@earendil-works/pi-agent-core').AgentMessage)
              if (result === 'sent') return true
              if (result === 'failed') return false
            }
            const fallbackResult = await fallbackRetry()
            return fallbackResult !== false
          },
          turnErrorTracker,
          onRollbackTurn: props.readOnly ? undefined : props.onRollbackTurn,
          rolledBackTurns: props.rolledBackTurns,
          getArtifactMessages: () => agent.state.messages as MessageWithUsage[],
          onReviewFileChanges: props.onReviewFileChanges,
          onRevealFile: props.readOnly ? undefined : props.onRevealFile,
          historyActionsDisabled: sideChatMode,
        })
      } catch (error) {
        logger.warn('Failed to decorate chat messages:', error)
      }

      try {
        decorateEditor({
          ...runtime.buildEditorBase(props),
          allowModelControls: sideChatMode || (props.allowModelControls && props.capabilities.modelSelection),
          commandSuggestionsEnabled: props.capabilities.commands,
          capabilitySuggestionsEnabled: props.capabilities.capabilitySuggestions,
          fileReferenceSuggestionsEnabled: !sideChatMode,
          subagentRunningIndicatorEnabled: !sideChatMode && !props.readOnly,
          getPendingToolCalls: () => agent.state.pendingToolCalls,
          getBackgroundCommands: () => (agent as ServerAgent).state.backgroundCommands ?? [],
          disabledControls: sideChatMode,
        })
      } catch {
        void 0
      }

      try { taskLauncher?.sync() } catch (error) { logger.warn('Failed to sync task launcher:', error) }
      try { messageQueue.update() } catch (error) { logger.warn('Failed to update queued messages panel:', error) }
      syncPendingApprovalCards({ panel, agent: agent as unknown as ApprovalCardsAgent, sideChatMode, props, propsRef })
      if (props.capabilities.contextUsage) contextUsage.update()
      else contextUsage.cleanup()
      turnNavigation?.update()
      scrollSync.setup()
      scrollBottomButton.setup()
      if (scrollSync.isEnabled) scrollSync.scheduleScrollToBottom()
    }

    const decoratePipeline = setupDecoratePipeline({
      panel, host, sessionId, decorate,
      decorateStreaming: () => {
        decorateStreamingMessages(panel, messageRowSnapshot.rows(), agent.state.isStreaming)
        scrollBottomButton.setup()
      },
      decorateFnRef: runtime.internalRefs.decorateFnRef,
      decorateInFlightRef: runtime.internalRefs.decorateInFlightRef,
      isDisposed: () => disposed,
      isAgentStreaming: () => agent.state.isStreaming,
      syncProcessStreamingState,
      isScrollFollowing: () => scrollSync.isEnabled,
      scheduleScrollToBottom: () => scrollSync.scheduleScrollToBottom(),
    })
    runtime.bindScheduleDecorate(decoratePipeline.schedule)

    getLocalWorkspaceTools(agent.state.tools)
    const initializePanel = new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => resolve())
      })
    })
    void initializePanel.then(() => {
      if (disposed) return
      runtime.hydrateOnInit()
      observer = decoratePipeline.startObserver()
      window.requestAnimationFrame(() => { if (!disposed) decoratePipeline.runDecorate() })
      pendingHistoryHydration = true
      publishViewReady()
    }, (error: unknown) => {
      if (disposed) return
      logger.error('Failed to initialize chat panel:', error)
      propsRef.current.onInitialRenderError?.(sessionId, error)
    })

    const eventHandlers = runtime.createEventHandlers({
      decoratePipeline, syncProcessStreamingState, setReplyWaiting,
      onClearModelRetry: () => setModelRetryInfo(null),
      onNewAssistantMessage: () => scrollBottomButton.notifyNewAssistantMessage(),
    })
    const unsubscribeScrollEvents = agent.subscribe((event) => {
      eventHandlers.handleLifecycle(event as { type: string })
      const eventType = (event as { type: string }).type
      if (eventType === 'tool_execution_update') decoratePipeline.scheduleToolInterfaceUpdate('streaming')
      else if (eventType === 'background_commands' || eventType === 'tool_execution_start' || eventType === 'tool_execution_end') {
        decoratePipeline.scheduleToolInterfaceUpdate()
      }
      if (eventType === 'tool_execution_end' && !sideChatMode) {
        const liveArtifacts = extractToolExecutionArtifacts(event as ToolExecutionEvent)
        if (liveArtifacts.length > 0 && isSessionViewActive(activityKey)) {
          propsRef.current.onLivePresentArtifacts?.(sessionId, liveArtifacts)
        }
      }
      if (eventType === 'model_stream_retry') {
        const retryEvent = event as { attempt?: number; maxAttempts?: number; recovered?: boolean }
        if (retryEvent.recovered === true) setModelRetryInfo(null)
        else if (typeof retryEvent.attempt === 'number' && typeof retryEvent.maxAttempts === 'number') {
          setModelRetryInfo({ attempt: retryEvent.attempt, maxAttempts: retryEvent.maxAttempts })
        }
      }
      eventHandlers.handleTail(event as { type: string })
      manualCompaction.handleEvent(event as ManualCompactionEvent)
      if (!sideChatMode && eventType === 'tool_approval_required') scheduleDecorateRef.current?.()
      if (!sideChatMode && eventType === 'ask_user_required') scheduleDecorateRef.current?.()
      if (eventType === 'ask_user_answered') scheduleDecorateRef.current?.()
      if (isDockLiveStatusEvent(eventType)) scrollBottomButton.syncLiveStatus()
    })

    return () => {
      disposed = true
      runtime.cleanupTurnSummary()
      manualCompaction.cleanup()
      runtime.cleanupPreFlush()
      cancelInitialRenderReady?.()
      cancelHydration?.()
      unsubscribeActivity()
      unsubscribeToolDisplaySettings()
      runtime.cleanupControllersBeforeScrollBottom(contextUsage.cleanup)
      scrollBottomButton.cleanup()
      runtime.cleanupAfterScrollBottom()
      removeSubagentRunningIndicator(panel)
      unsubscribeScrollEvents()
      observer?.disconnect()
      decoratePipeline.cleanup()
      runtime.cleanupFinal()
    }
  }, [agent, agentRuntimeScopeId, sideChatMode, readOnly, runtimeHostOptions, effectiveCapabilities.capabilitySuggestions, effectiveCapabilities.goal, effectiveCapabilities.compaction, drafts, sideChatInputMemory, setPlanMode, projectCommands, runtimeRefs, decorateFnRef, scheduleDecorateRef, turnErrorTracker])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    host.classList.toggle('quickforge-chat-panel-empty-host', newChatEmptyState)
    host.dataset.quickforgeEmptyChat = newChatEmptyState ? 'true' : 'false'
  }, [newChatEmptyState])

  useEffect(() => {
    const host = hostRef.current
    if (!host || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? host.getBoundingClientRect().width
      if (width > 0 && width < CHAT_COMPACT_WIDTH_THRESHOLD) host.classList.add('quickforge-chat-compact')
      else if (width >= CHAT_COMPACT_WIDTH_RELEASE) host.classList.remove('quickforge-chat-compact')
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    runtimeRefs.runDecorateAndRestoreSideChat(sideChatMode)
  }, [runtimeRefs, sideChatMode, hostProps.agentAccessMode, planMode, hostProps.workspaceToolsEnabled, gitBranch, hostProps.disableFork, readOnly, hostProps.approvalReadOnly, hostProps.approvalReadOnlyMessage, allowModelControls, capabilities, revision, rolledBackTurns])

  useEffect(() => {
    if (sideChatMode) return
    tryRestorePendingDraft(hostRef.current, agent)
  }, [sideChatMode, restoredDraft, agent, tryRestorePendingDraft])

  useEffect(() => {
    runtimeRefs.refreshTurnSummary()
  }, [runtimeRefs, leaseObserver, leaseDegraded, replyWaiting, readOnly, revision, rolledBackTurns])

  const surfaceExtraProps = useChatSurfaceExtraProps({
    agent, hostRef, turnErrorTracker, hasRollbackForResend: Boolean(rawProps.onRollbackForResend),
    hasOpenFilePreview: Boolean(rawProps.onOpenFilePreview),
    hasRollbackTurn: Boolean(rawProps.onRollbackTurn),
    hasReviewFileChanges: Boolean(rawProps.onReviewFileChanges),
    hasRevealFile: Boolean(rawProps.onRevealFile),
    hasOpenBotProcess: Boolean(rawProps.onOpenBotProcess),
    rolledBackTurns,
    rollbackConfirmTitle: rawProps.rollbackConfirmTitle, rollbackConfirmDescription: rawProps.rollbackConfirmDescription,
    hostProps, sideChatMode, effectiveCapabilities, replyWaiting, planMode,
    leaseObserver, leaseDegraded, takeOverLease, turnSummaryHandoff, runtimeRefs, propsRef,
  })

  return (
    <div
      ref={hostRef}
      className="quickforge-chat-panel-host min-h-0 flex-1 overflow-hidden"
      data-turn-navigation={hideTurnNavigation ? 'hidden' : undefined}
    >
      {agent ? (
        <ChatSurface
          {...surfaceExtraProps}
          key={agentRuntimeScopeId ?? agent.sessionId}
          ref={surfaceRef}
          onWindowChanged={requestSurfaceDecorate}
          onProcessGroupsReleased={requestSurfaceDecorateNow}
          agent={agent as unknown as ChatSurfaceProps['agent']}
          enableModelSelector={sideChatMode || (allowModelControls && effectiveCapabilities.modelSelection)}
          chatPanelRevision={revision}
          commandActionsEnabled={!sideChatMode && !readOnly}
          enableConnectionNotices={!sideChatMode}
          enableGoalStrip={!sideChatMode
            && effectiveCapabilities.goal
            && !('shareId' in agent)
            && (agent as AgentWithGoal).sessionSource !== 'acp'}
          sessionId={agent.sessionId || (sideChatMode ? 'side-chat' : '')}
          onGoalAction={async (action, objective) => {
            const target = agent as AgentWithGoal
            if (typeof target.updateGoal !== 'function') throw new Error(t('goalUnavailable'))
            await target.updateGoal(action, objective)
          }}
          modelRetryInfo={modelRetryInfo}
          onModelSelect={sideChatMode ? undefined : () => {
            const anchor = hostRef.current?.querySelector<HTMLElement>('.quickforge-model-trigger') ?? undefined
            propsRef.current.onModelSelect?.(anchor)
          }}
        />
      ) : null}
    </div>
  )
})
