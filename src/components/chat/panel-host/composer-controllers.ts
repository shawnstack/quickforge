import { requestAndroidRemoteSystemNotificationPermissionOnce } from '@/lib/system-notifications'
import type { ComposerDraftContext, createComposerDraftRestoreGuard } from '@/lib/composer-drafts'
import { isBotProject } from '@/lib/bot-project'
import { isBotSession } from '@/lib/session-sidebar-mode'
import { getCachedTurnSummarySettings, subscribeTurnSummarySettings } from '@/lib/turn-summary-settings'
import { loadStoredMessageQueueState } from '@/lib/message-queue'
import { useTaskToastsStore } from '@/stores/task-toasts-store'
import type { RestoredDraft } from '@/lib/types'
import type { ComposerDraft, CustomCommandSummary, MessageEditorElement, MessageWithUsage } from '../chat-utils'
import type { ComposerDraftRestoreHandle } from '../panel-decoration'
import type { ChatDecorateMode } from '../panel-decoration/decorate-scheduler'
import type { WindowedChatSurfaceHandle } from '../surface/ChatSurface'
import { createComposerInputWiring } from '../panel-wiring/composer-input'
import { setupComposerSuggestions } from '../panel-wiring/composer-suggestions'
import { setupMessageQueueWiring } from '../panel-wiring/message-queue'
import {
  setupTurnSummaryHandoff,
  type TurnSummaryHandoffController,
  type TurnSummaryHandoffSnapshot,
} from '../panel-wiring/turn-summary-handoff'
import { editMessageAndResend, isCompactionNoticeSummarizing, isGoalActivelyRunning, waitForComposerSend } from './helpers'
import type {
  AgentLike,
  AgentWithCapabilityPrompt,
  AgentWithContextCompaction,
  PropsRef,
  SideChatComposerDraftMemory,
  SurfaceSendHooks,
} from './types'

/**
 * 装配作曲区输入、建议弹层与消息队列控制器。
 */
export function setupHostComposerControllers(deps: {
  panel: HTMLElement
  hostRef: { current: HTMLDivElement | null }
  agent: AgentLike
  sessionId: string
  sideChatMode: boolean
  readOnly: boolean
  sideChatInputMemory?: SideChatComposerDraftMemory
  currentDraftKey: string
  currentDraftContext: ComposerDraftContext
  composerDraftsRef: { current: Map<string, ComposerDraft> }
  readyComposerPanels: WeakSet<HTMLElement>
  draftRestoreGuard: ReturnType<typeof createComposerDraftRestoreGuard>
  restoredDraftRef: { current: RestoredDraft | undefined }
  restoredDraftIdRef: { current: number | undefined }
  restoredDraftRestoreRef: { current: ComposerDraftRestoreHandle | null }
  applyingRestoredDraftRef: { current: boolean }
  customCommandsRef: { current: CustomCommandSummary[] }
  slashCatalogProjectIdRef: { current: string | undefined }
  surfaceSendHooksRef: { current: SurfaceSendHooks | null }
  taskLauncherStateRef: { current: { visible: boolean; dismiss?: () => void } }
  scheduleDecorateRef: { current: ((mode?: ChatDecorateMode) => void) | null }
  propsRef: { current: PropsRef }
  taskLauncherEnabled: boolean
  capabilitiesEnabled: boolean
  projectId?: string
  isDisposed: () => boolean
  cancelRestoredDraftRestore: () => void
  cancelPendingDraftSave: () => void
  schedulePersistDraft: (key: string, draft: ComposerDraft, context: ComposerDraftContext) => void
  persistCurrentComposerDraft: (panel: HTMLElement, key?: string, context?: ComposerDraftContext) => void
  consumeRestoredDraft: (draftId: number) => void
  restoreDraftForSession: (panel: HTMLElement, draft: RestoredDraft, sessionId: string, key: string) => void
  submitAskText: (text: string) => boolean
}) {
  const composerInput = createComposerInputWiring({
    panel: deps.panel,
    hostRef: deps.hostRef,
    sideChatMode: deps.sideChatMode,
    sideChatInputMemory: deps.sideChatInputMemory,
    sessionId: deps.sessionId,
    currentDraftKey: deps.currentDraftKey,
    currentDraftContext: deps.currentDraftContext,
    composerDraftsRef: deps.composerDraftsRef,
    readyComposerPanels: deps.readyComposerPanels,
    draftRestoreGuard: deps.draftRestoreGuard,
    restoredDraftRef: deps.restoredDraftRef,
    restoredDraftIdRef: deps.restoredDraftIdRef,
    restoredDraftRestoreRef: deps.restoredDraftRestoreRef,
    applyingRestoredDraftRef: deps.applyingRestoredDraftRef,
    isDisposed: deps.isDisposed,
    cancelRestoredDraftRestore: deps.cancelRestoredDraftRestore,
    cancelPendingDraftSave: deps.cancelPendingDraftSave,
    schedulePersistDraft: deps.schedulePersistDraft,
    persistCurrentComposerDraft: deps.persistCurrentComposerDraft,
    consumeRestoredDraft: deps.consumeRestoredDraft,
    restoreDraftForSession: deps.restoreDraftForSession,
    getSelectedCapabilities: () => capabilitySuggestions.snapshotSelectedCapabilities(),
    restoreSelectedCapabilities: (capabilities) => capabilitySuggestions.restoreSelectedCapabilities(capabilities),
    syncTaskLauncher: () => taskLauncher?.sync(),
    scheduleDecorate: () => deps.scheduleDecorateRef.current?.(),
  })

  const {
    cmdSuggestions,
    capabilitySuggestions,
    taskLauncher,
    fileReferenceSuggestions,
    cleanup: cleanupSuggestions,
  } = setupComposerSuggestions({
    panel: deps.panel,
    currentDraftKey: deps.currentDraftKey,
    currentDraftContext: deps.currentDraftContext,
    composerDraftsRef: deps.composerDraftsRef,
    customCommandsRef: deps.customCommandsRef,
    slashCatalogProjectIdRef: deps.slashCatalogProjectIdRef,
    schedulePersistDraft: deps.schedulePersistDraft,
    surfaceSendHooksRef: deps.surfaceSendHooksRef,
    taskLauncherStateRef: deps.taskLauncherStateRef,
    handleComposerInteraction: composerInput.handleComposerInteraction,
    isComposerReady: composerInput.isReady,
    isDisposed: deps.isDisposed,
    taskLauncherEnabled: deps.taskLauncherEnabled,
    sideChatMode: deps.sideChatMode,
    readOnly: deps.readOnly,
    capabilitiesEnabled: deps.capabilitiesEnabled,
    agent: deps.agent,
    projectId: deps.projectId,
  })

  const messageQueueWiring = setupMessageQueueWiring({
    panel: deps.panel,
    sessionId: deps.sessionId,
    agent: deps.agent,
    sideChatMode: deps.sideChatMode,
    readOnly: deps.readOnly,
    isDisposed: deps.isDisposed,
    getCapabilities: () => deps.propsRef.current.capabilities,
    isAskPending: () => Boolean((deps.agent as unknown as { state: { pendingAsk?: unknown } }).state.pendingAsk),
    submitAskText: deps.submitAskText,
    onComposerCleared: () => {
      taskLauncher?.cancel()
      cmdSuggestions.remove()
      capabilitySuggestions.remove()
      fileReferenceSuggestions.remove()
      composerInput.handleEditorInput('')
    },
  })

  return {
    composerInput,
    cmdSuggestions,
    capabilitySuggestions,
    taskLauncher,
    fileReferenceSuggestions,
    cleanupSuggestions,
    messageQueueWiring,
    messageQueue: messageQueueWiring.controller,
  }
}

export type HostComposerControllers = ReturnType<typeof setupHostComposerControllers>

/**
 * 装配多轮总结接力控制器及其设置订阅。
 */
export function setupTurnSummaryWiring(deps: {
  panel: HTMLElement
  sessionId: string
  agent: AgentLike
  compactionAvailable: boolean
  isDisposed: () => boolean
  propsRef: { current: PropsRef }
  leaseObservedNow: () => boolean
  agentCanWrite: () => boolean
  isManualCompacting: () => boolean
  turnSummaryControllerRef: { current: TurnSummaryHandoffController | null }
  setTurnSummaryHandoff: (snapshot: TurnSummaryHandoffSnapshot | null) => void
}) {
  const available = deps.compactionAvailable
    && !isBotSession(deps.sessionId, [])
    && !isBotProject(deps.propsRef.current.project)
  const controller = available
    ? setupTurnSummaryHandoff({
        sessionId: deps.sessionId,
        getMessages: () => deps.agent.state.messages,
        getSettings: getCachedTurnSummarySettings,
        isEligible: () => (
          !deps.isDisposed()
          && !isBotProject(deps.propsRef.current.project)
          && !deps.agent.state.isStreaming
          && !deps.leaseObservedNow()
          && deps.agentCanWrite()
          && !deps.isManualCompacting()
          && !isCompactionNoticeSummarizing(deps.agent)
          && !isGoalActivelyRunning(deps.agent)
          && loadStoredMessageQueueState(deps.sessionId).items.length === 0
        ),
        isStreaming: () => deps.agent.state.isStreaming,
        canWrite: deps.agentCanWrite,
        send: async (text) => {
          const send = await waitForComposerSend(deps.panel)
          if (!send) return false
          send(text)
          return true
        },
        addToast: (toast) => useTaskToastsStore.getState().addToast(toast),
        onChange: (nextSnapshot) => {
          if (!deps.isDisposed()) deps.setTurnSummaryHandoff(nextSnapshot)
        },
      })
    : null
  deps.turnSummaryControllerRef.current = controller
  deps.setTurnSummaryHandoff(controller ? controller.getSnapshot() : null)
  const unsubscribeSettings = controller
    ? subscribeTurnSummarySettings(() => controller.refresh())
    : () => {}

  const cleanup = () => {
    unsubscribeSettings()
    controller?.cleanup()
    if (deps.turnSummaryControllerRef.current === controller) {
      deps.turnSummaryControllerRef.current = null
    }
    deps.setTurnSummaryHandoff(null)
  }

  return { controller, cleanup }
}

export function buildDecorateMessagesBaseOptions(deps: {
  panel: HTMLElement
  agent: AgentLike
  sideChatMode: boolean
  messageRows: HTMLElement[]
  surfaceRef: { current: WindowedChatSurfaceHandle | null }
  props: PropsRef
  propsRef: { current: PropsRef }
}) {
  const { panel, agent, sideChatMode, messageRows, surfaceRef, props, propsRef } = deps
  return {
    panel,
    getMessages: (): MessageWithUsage[] => (surfaceRef.current?.getWindowMessages() ?? []) as MessageWithUsage[],
    messageIndexOffset: surfaceRef.current?.getWindowStart() ?? 0,
    getMessageAtFullIndex: (fullIndex: number) => surfaceRef.current?.getMessageAt(fullIndex) as MessageWithUsage | undefined,
    messageRows,
    isStreaming: () => agent.state.isStreaming,
    onCopyAnswer: props.onCopyAnswer,
    onRollbackFromMessage: props.onRollbackFromMessage,
    onEditMessageAndResend: propsRef.current.onRollbackForResend
      ? async (messageIndex: number, text: string) => {
          const rollback = propsRef.current.onRollbackForResend
          if (!rollback) return false
          return editMessageAndResend({ panel, agent, messageIndex, text, rollback })
        }
      : undefined,
    onRetryFromMessage: props.onRetryFromMessage,
    onForkFromMessage: props.onForkFromMessage,
    onSwitchModel: sideChatMode ? undefined : (anchor?: HTMLElement) => {
      propsRef.current.onModelSelect?.(anchor)
    },
    onOpenLocalFilePath: props.onOpenLocalFilePath,
    onOpenFilePreview: props.onOpenFilePreview,
    disableFork: !props.capabilities.forkFromMessage,
    allowRollback: props.capabilities.rollback,
    allowRetry: props.capabilities.retry,
    hideFileChanges: !props.capabilities.fileChanges,
    readOnly: props.readOnly,
    rollbackConfirmTitle: props.rollbackConfirmTitle,
    rollbackConfirmDescription: props.rollbackConfirmDescription,
  }
}

export function buildDecorateEditorBaseOptions(deps: {
  panel: HTMLElement
  agent: AgentLike
  sessionId: string
  sideChatMode: boolean
  props: PropsRef
  composer: HostComposerControllers
  taskLauncherStateRef: { current: { dismiss?: () => void } }
  onComposerSend?: (text: string) => void
}) {
  const { panel, agent, sessionId, sideChatMode, props, composer, taskLauncherStateRef, onComposerSend } = deps
  const { composerInput, cmdSuggestions, capabilitySuggestions, taskLauncher, fileReferenceSuggestions } = composer
  return {
    panel,
    planMode: props.planMode,
    onTogglePlanMode: props.onTogglePlanMode,
    workspaceToolsEnabled: props.workspaceToolsEnabled,
    readOnly: props.readOnly,
    planModeEnabled: props.capabilities.planMode,
    accessModeEnabled: props.capabilities.accessMode,
    attachmentsEnabled: props.capabilities.attachments,
    onInput: composerInput.handleEditorInput,
    onFilesChange: composerInput.handleEditorFilesChange,
    sessionId,
    onOpenLocalFilePath: props.onOpenLocalFilePath,
    removeCommandSuggestions: cmdSuggestions.remove,
    updateCommandSuggestions: cmdSuggestions.update,
    setupCommandTextareaHandler: cmdSuggestions.setupTextareaHandler,
    removeCapabilitySuggestions: capabilitySuggestions.remove,
    updateCapabilitySuggestions: capabilitySuggestions.update,
    setupCapabilityTextareaHandler: capabilitySuggestions.setupTextareaHandler,
    removeFileReferenceSuggestions: fileReferenceSuggestions.remove,
    updateFileReferenceSuggestions: fileReferenceSuggestions.update,
    setupFileReferenceTextareaHandler: fileReferenceSuggestions.setupTextareaHandler,
    syncContextChips: () => {
      capabilitySuggestions.syncChips()
      fileReferenceSuggestions.syncChips()
    },
    onBeforeSend: (input = '') => {
      taskLauncher?.hide()
      taskLauncherStateRef.current.dismiss?.()
      if (sideChatMode) return
      onComposerSend?.(input)
      requestAndroidRemoteSystemNotificationPermissionOnce()
      const selectedCaps = props.capabilities.capabilitySuggestions
        ? capabilitySuggestions.consumeSelectedCapabilities()
        : []
      const editor = panel.querySelector<MessageEditorElement>('.qf-message-editor')
      const contextReferences = editor?.contextReferences ? [...editor.contextReferences] : []
      const promptAgent = agent as AgentWithCapabilityPrompt
      promptAgent.setNextPromptCapabilities?.(selectedCaps)
      promptAgent.setNextPromptContextReferences?.(contextReferences, () => {
        const currentEditor = panel.querySelector<MessageEditorElement>('.qf-message-editor')
        if (!currentEditor) return
        currentEditor.contextReferences = (currentEditor.contextReferences ?? []).filter((reference) => !contextReferences.some(
          (sent) => sent.projectId === reference.projectId && sent.path === reference.path,
        ))
        currentEditor.requestUpdate?.()
        fileReferenceSuggestions.syncChips()
        composerInput.updateSideChatInputMemory()
      })
    },
  }
}

export function buildContextUsageBaseOptions(deps: {
  panel: HTMLElement
  agent: AgentLike
  sideChatMode: boolean
  propsRef: { current: PropsRef }
}) {
  const { panel, agent, sideChatMode, propsRef } = deps
  return {
    panel,
    getContextWindow: () => agent.state.model?.contextWindow ?? 0,
    getServerContextUsage: () => (agent as AgentWithContextCompaction).state.contextUsage ?? null,
    getIsCompacted: () => Boolean((agent as AgentWithContextCompaction).state.contextCompaction?.summaryMessage),
    getGitBranch: () => propsRef.current.gitBranch,
    onGitBranchClick: () => {
      if (!sideChatMode) propsRef.current.onOpenWorkspaceGitChanges?.()
    },
    renderInline: false as const,
    onDisplayChange: (info: Parameters<NonNullable<PropsRef['onContextUsageDisplayChange']>>[1]) => {
      if (!sideChatMode) propsRef.current.onContextUsageDisplayChange?.(agent.sessionId, info)
    },
  }
}
