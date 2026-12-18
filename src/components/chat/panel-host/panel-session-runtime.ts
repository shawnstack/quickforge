import type { CustomCommandSummary } from '../chat-utils'
import type { createScrollSync } from '../scroll-sync'
import type { WindowedChatSurfaceHandle } from '../surface/ChatSurface'
import type { DecoratePipeline } from '../panel-wiring/decorate-pipeline'
import type { TurnSummaryHandoffSnapshot } from '../panel-wiring/turn-summary-handoff'
import {
  bindVisibilityRehydration,
  createSessionArtifactsSync,
  createSurfaceSendHooks,
  setupHostTurnNavigation,
} from './helpers'
import {
  buildContextUsageBaseOptions,
  buildDecorateEditorBaseOptions,
  buildDecorateMessagesBaseOptions,
  setupHostComposerControllers,
  setupTurnSummaryWiring,
} from './composer-controllers'
import { handleCoreAgentLifecycleEvent, handleCoreAgentTailEvent } from './agent-event-handler'
import type { ComposerDraftsController } from './use-composer-drafts'
import type { HostRuntimeRefs } from './use-host-refs'
import type { AgentLike, PropsRef, SideChatComposerDraftMemory } from './types'

export type PanelRuntimeHostOptions = {
  readOnly: boolean
  projectId?: string
  sideChatInputMemory?: SideChatComposerDraftMemory
  showTurnNavigation: boolean
  taskLauncherEnabled: boolean
  anchorSentUserMessage: boolean
  onComposerSend?: (text: string) => void
}

type ProjectCommandsRefs = {
  customCommandsRef: { current: CustomCommandSummary[] }
  taskLauncherStateRef: { current: { visible: boolean; dismiss?: () => void } }
  slashCatalogProjectIdRef: { current: string | undefined }
}

/**
 * 聚合主会话面板的控制器装配、装饰参数构建与分阶段资源清理。
 */
export function createPanelSessionRuntime(deps: {
  host: HTMLElement
  panel: HTMLElement
  hostRef: { current: HTMLDivElement | null }
  surfaceRef: { current: WindowedChatSurfaceHandle | null }
  agent: AgentLike
  sessionId: string
  sideChatMode: boolean
  hostProps: PanelRuntimeHostOptions
  capabilitiesEnabled: boolean
  compactionAvailable: boolean
  drafts: ComposerDraftsController
  projectCommands: ProjectCommandsRefs
  runtimeRefs: HostRuntimeRefs
  propsRef: { current: PropsRef }
  setTurnSummaryHandoff: (snapshot: TurnSummaryHandoffSnapshot | null) => void
  scrollSync: ReturnType<typeof createScrollSync>
  isDisposed: () => boolean
  captureAnchor: () => (() => void) | void
  leaseObservedNow: () => boolean
  agentCanWrite: () => boolean
  isManualCompacting: () => boolean
  onResetSideChatDraft: () => void
  submitAskText: (text: string) => boolean
}) {
  const {
    host,
    panel,
    hostRef,
    surfaceRef,
    agent,
    sessionId,
    sideChatMode,
    hostProps,
    drafts,
    projectCommands,
    runtimeRefs,
    propsRef,
    scrollSync,
    isDisposed,
  } = deps
  const internalRefs = runtimeRefs.getInternalRefs()
  const draftRefs = drafts.snapshotRuntimeRefs()
  const unbindVisibilityRehydration = bindVisibilityRehydration(agent, isDisposed, deps.captureAnchor)

  const composer = setupHostComposerControllers({
    panel,
    hostRef,
    agent,
    sessionId,
    sideChatMode,
    readOnly: hostProps.readOnly,
    sideChatInputMemory: hostProps.sideChatInputMemory,
    currentDraftKey: draftRefs.currentDraftKey,
    currentDraftContext: draftRefs.currentDraftContext,
    composerDraftsRef: draftRefs.composerDraftsRef,
    readyComposerPanels: draftRefs.readyComposerPanels,
    draftRestoreGuard: draftRefs.draftRestoreGuard,
    restoredDraftRef: draftRefs.restoredDraftRef,
    restoredDraftIdRef: draftRefs.restoredDraftIdRef,
    restoredDraftRestoreRef: draftRefs.restoredDraftRestoreRef,
    applyingRestoredDraftRef: draftRefs.applyingRestoredDraftRef,
    customCommandsRef: projectCommands.customCommandsRef,
    slashCatalogProjectIdRef: projectCommands.slashCatalogProjectIdRef,
    surfaceSendHooksRef: internalRefs.surfaceSendHooksRef,
    taskLauncherStateRef: projectCommands.taskLauncherStateRef,
    scheduleDecorateRef: internalRefs.scheduleDecorateRef,
    propsRef,
    taskLauncherEnabled: hostProps.taskLauncherEnabled,
    capabilitiesEnabled: deps.capabilitiesEnabled,
    projectId: hostProps.projectId,
    isDisposed,
    cancelRestoredDraftRestore: drafts.cancelRestoredDraftRestore,
    cancelPendingDraftSave: drafts.cancelPendingDraftSave,
    schedulePersistDraft: drafts.schedulePersistDraft,
    persistCurrentComposerDraft: drafts.persistCurrentComposerDraft,
    consumeRestoredDraft: drafts.consumeRestoredDraft,
    restoreDraftForSession: drafts.restoreDraftForSession,
    submitAskText: deps.submitAskText,
  })
  internalRefs.restoreSideChatDraftRef.current = sideChatMode ? composer.composerInput.restoreSideChatDraft : null

  internalRefs.surfaceSendHooksRef.current = {
    ...createSurfaceSendHooks({
      sideChatMode,
      sessionId,
      currentDraftKey: draftRefs.currentDraftKey,
      anchorSentUserMessage: hostProps.anchorSentUserMessage,
      draftRestoreGuard: draftRefs.draftRestoreGuard,
      restoredDraftRef: draftRefs.restoredDraftRef,
      composerDraftsRef: draftRefs.composerDraftsRef,
      taskLauncherStateRef: projectCommands.taskLauncherStateRef,
      cancelRestoredDraftRestore: drafts.cancelRestoredDraftRestore,
      cancelPendingDraftSave: drafts.cancelPendingDraftSave,
      consumeRestoredDraft: drafts.consumeRestoredDraft,
      onResetSideChatDraft: deps.onResetSideChatDraft,
      scrollSync,
      getControls: () => ({
        dismissAllSuggestions: () => {
          composer.cmdSuggestions.remove()
          composer.capabilitySuggestions.remove()
          composer.fileReferenceSuggestions.remove()
        },
        hideTaskLauncher: () => composer.taskLauncher?.hide(),
        removeCommandSuggestions: () => composer.cmdSuggestions.remove(),
        markComposerClearedForSend: () => composer.composerInput.markComposerClearedForSend(),
        persistRestoredSendDraft: () => composer.composerInput.persistRestoredSendDraft(),
      }),
    }),
    availablePluginRows: composer.capabilitySuggestions.availablePluginRows,
    selectPluginCapability: composer.capabilitySuggestions.selectPlugin,
  }

  const turnSummaryWiring = setupTurnSummaryWiring({
    panel,
    sessionId,
    agent,
    compactionAvailable: deps.compactionAvailable,
    isDisposed,
    propsRef,
    leaseObservedNow: deps.leaseObservedNow,
    agentCanWrite: deps.agentCanWrite,
    isManualCompacting: deps.isManualCompacting,
    turnSummaryControllerRef: internalRefs.turnSummaryControllerRef,
    setTurnSummaryHandoff: deps.setTurnSummaryHandoff,
  })

  const syncSessionArtifacts = createSessionArtifactsSync({
    agent,
    sideChatMode,
    isDisposed,
    artifactsSignatureRef: internalRefs.artifactsSignatureRef,
    artifactsInputKeyRef: internalRefs.artifactsInputKeyRef,
    propsRef,
  })

  const turnNavigation = setupHostTurnNavigation({
    enabled: hostProps.showTurnNavigation,
    host,
    panel,
    agent,
    scrollSync,
    surfaceRef,
    scheduleDecorateRef: internalRefs.scheduleDecorateRef,
  })

  const buildMessagesBase = (messageRows: HTMLElement[], props: PropsRef) => buildDecorateMessagesBaseOptions({
    panel,
    agent,
    sideChatMode,
    messageRows,
    surfaceRef,
    props,
    propsRef,
  })

  const buildEditorBase = (props: PropsRef) => buildDecorateEditorBaseOptions({
    panel,
    agent,
    sessionId,
    sideChatMode,
    props,
    composer,
    taskLauncherStateRef: projectCommands.taskLauncherStateRef,
    onComposerSend: hostProps.onComposerSend,
  })

  const buildContextUsageBase = () => buildContextUsageBaseOptions({
    panel,
    agent,
    sideChatMode,
    propsRef,
  })

  const createEventHandlers = (handlers: {
    decoratePipeline: DecoratePipeline
    syncProcessStreamingState: () => void
    setReplyWaiting: (waiting: boolean) => void
    onClearModelRetry: () => void
    onNewAssistantMessage: () => void
  }) => {
    const eventDeps = {
      panel,
      agent,
      sessionId,
      currentDraftKey: draftRefs.currentDraftKey,
      decoratePipeline: handlers.decoratePipeline,
      scrollSync,
      scheduleDecorateRef: internalRefs.scheduleDecorateRef,
      restoredDraftRef: draftRefs.restoredDraftRef,
      restoredDraftIdRef: draftRefs.restoredDraftIdRef,
      restoreDraftForSession: drafts.restoreDraftForSession,
      syncProcessStreamingState: handlers.syncProcessStreamingState,
      setReplyWaiting: handlers.setReplyWaiting,
      onClearModelRetry: handlers.onClearModelRetry,
      onNewAssistantMessage: handlers.onNewAssistantMessage,
      onMessageQueueAgentEnd: (status?: string) => composer.messageQueueWiring.onAgentEnd(status),
      turnSummaryController: turnSummaryWiring.controller,
    }
    return {
      handleLifecycle: (event: { type: string }) => handleCoreAgentLifecycleEvent(event, eventDeps),
      handleTail: (event: { type: string }) => handleCoreAgentTailEvent(event, eventDeps),
    }
  }

  return {
    composer,
    taskLauncher: composer.taskLauncher,
    messageQueue: composer.messageQueue,
    turnSummaryController: turnSummaryWiring.controller,
    turnNavigation,
    internalRefs,
    syncSessionArtifacts,
    buildMessagesBase,
    buildEditorBase,
    buildContextUsageBase,
    createEventHandlers,
    bindScheduleDecorate: (schedule: DecoratePipeline['schedule']) => {
      internalRefs.scheduleDecorateRef.current = schedule
    },
    hydrateOnInit: () => {
      composer.messageQueueWiring.hydrate()
      composer.composerInput.restoreInitialDraft()
    },
    flushComposerDraft: () => composer.composerInput.flushComposerDraft(),
    cleanupTurnSummary: turnSummaryWiring.cleanup,
    cleanupPreFlush: () => {
      unbindVisibilityRehydration()
      draftRefs.draftRestoreGuard.invalidate()
      drafts.cancelRestoredDraftRestore()
      drafts.cancelPendingDraftSave()
    },
    cleanupControllersBeforeScrollBottom: (cleanupContextUsage: () => void) => {
      composer.composerInput.flushComposerDraft()
      composer.cleanupSuggestions()
      cleanupContextUsage()
      turnNavigation?.cleanup()
      scrollSync.cleanup()
      internalRefs.scrollSyncRef.current = null
    },
    cleanupAfterScrollBottom: () => {
      composer.taskLauncher?.dispose()
    },
    cleanupFinal: () => {
      composer.messageQueueWiring.cleanup()
      internalRefs.restoreSideChatDraftRef.current = null
      internalRefs.surfaceSendHooksRef.current = null
    },
  }
}
