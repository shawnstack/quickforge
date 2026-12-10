import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Api, Model } from '@earendil-works/pi-ai'
import type { BackgroundTaskStatus } from '@/lib/types'
import { AppGitDialogs, AppOverlays } from '@/components/app/AppDialogs'
import { AppMain, LazyPanelFallback } from '@/components/app/AppMain'
import { DesktopTitlebarMenu } from '@/components/app/DesktopTitlebarMenu'
import { PluginUiToasts } from '@/components/plugins/PluginSlot'
import { StartupSplash } from '@/components/app/StartupScreens'
import { StartupErrorScreen } from '@/components/app/StartupErrorScreen'
import { WindowToolbar } from '@/components/app/WindowToolbar'
import {
  buildConnectionModel,
  DEFAULT_CONNECTION,
  initializePiStorage,
} from '@/lib/pi-chat'
import { t } from '@/lib/i18n'
import { resolveShareRouteId } from '@/lib/app-route'
import { invalidateSlashCatalog } from '@/lib/slash-catalog'
import { isBotProject } from '@/lib/bot-project'
import { useToolDisplaySettings } from '@/lib/tool-display-settings'
import { BOT_CHAT_CAPABILITIES, QUICKFORGE_CHAT_CAPABILITIES } from '@/lib/chat-capabilities'
import { cn } from '@/lib/utils'
import { buildBackgroundTasks } from '@/lib/background-tasks-model'
import type { GoalAction, GoalActionOptions } from '@/lib/goal'
import { saveGoalObjective } from '@/lib/goal-edit'
import type {
  AgentAccessMode,
  ProjectInfo,
  QuickForgeSessionMetadata,
  RestoredDraft,
  SkillsScope,
} from '@/lib/types'
import { sessionTitle } from '@/lib/types'
import { isSameContextUsageDisplayInfo, type ContextUsageDisplayInfo } from '@/components/chat/context-usage'
import { TurnRollbackDialog } from '@/components/chat/FileRollbackDialog'
import { ChatSidebar } from '@/components/sidebar/ChatSidebar'
import { useProject } from '@/hooks/useProject'
import { useAgentAccessMode } from '@/hooks/useAgentAccessMode'
import { useCrossTabSync } from '@/hooks/useCrossTabSync'
import { useAgentManager } from '@/hooks/useAgentManager'
import { useSessionPagination } from '@/hooks/useSessionPagination'
import { useTaskToasts } from '@/hooks/useTaskToasts'
import { useWorkbenchScreensaver } from '@/hooks/useWorkbenchScreensaver'
import { useAppBootstrap } from '@/hooks/useAppBootstrap'
import { useAppTerminal, useAppTerminalState } from '@/hooks/useAppTerminal'
import { useAppGit, useAppGitMenu, useAppGitState } from '@/hooks/useAppGit'
import { useAppLoadingState, useAppStartupMinimum, useAppLoadingEffects, useAppLoadingTransitions, useAppStartupExit } from '@/hooks/useAppLoadingTransitions'
import { useUpdateCheck } from '@/hooks/useUpdateCheck'
import { useModelActions } from '@/hooks/useModelActions'
import { useChatActions } from '@/hooks/useChatActions'
import { useProjectActions } from '@/hooks/useProjectActions'
import { useSessionActions } from '@/hooks/useSessionActions'
import { useAgentAccessActions } from '@/hooks/useAgentAccessActions'
import { useUIState } from '@/hooks/useUIState'
import { useUIStore } from '@/stores/ui-store'
import { useVisibleRuntimeStatuses } from '@/hooks/useVisibleRuntimeStatuses'
import { HttpStorageBackend } from '@/lib/http-storage-backend'
import { ServerAgent } from '@/lib/server-agent'
import { logger } from '@/lib/logger'
import { useAgentSessionEvents } from '@/hooks/useAgentSessionEvents'
import { useAppEventBridges } from '@/hooks/useAppEventBridges'
import { useBotWorkspace } from '@/hooks/useBotWorkspace'
import { useSideChatPanel } from '@/hooks/useSideChatPanel'
import { useNewChatEmptyState } from '@/hooks/useNewChatEmptyState'
import { useChatFileOpener } from '@/hooks/useChatFileOpener'
import { useDeletedProjectRecovery } from '@/hooks/useDeletedProjectRecovery'
import { useArtifactPreviewActions } from '@/hooks/useArtifactPreviewActions'
import { openSessionFromSettings } from '@/lib/open-session-from-settings'
import { syncSidebarModeToSession } from '@/lib/session-sidebar-mode'
import { showAlert } from '@/components/ui/confirm-dialog'
import {
  shouldHandleWorkspaceInspectorRequest,
  workspaceInspectorRuntimeScopeMatches,
} from '@/components/workspace/workspace-inspector-request'
import type { WorkspaceInspectorOpenRequestInput, WorkspaceInspectorRuntimeScope } from '@/components/workspace/workspace-types'
import type { AiTurnArtifact } from '@/lib/tool-artifacts'
import { MobileServerConnectPage } from '@/components/mobile/MobileServerConnectPage'
import { isMobileShell, isNativeMobileEntry, isRemoteQuickForgeClient, openMobileServerPicker, readMobileServerAliasFromUrl } from '@/lib/mobile-server'
import { initializeSystemNotifications, showTaskSystemNotification } from '@/lib/system-notifications'
import { shouldSuspendPinnedSummary } from '@/lib/pinned-summary-drag'
import { useSidebarOrdering } from '@/hooks/useSidebarOrdering'
import { usePinnedSummaryModel } from '@/hooks/usePinnedSummaryModel'
import { useProjectExternalOpen } from '@/hooks/useProjectExternalOpen'
import { useDesktopTitlebarMenu } from '@/hooks/useDesktopTitlebarMenu'
import { useAgentApprovalActions } from '@/hooks/useAgentApprovalActions'
import { useTurnFileRollback } from '@/hooks/useTurnFileRollback'
import { useMobileSidebar } from '@/hooks/useMobileSidebar'

const SharedConversationPage = lazy(() =>
  import('@/components/share/SharedConversationPage').then((m) => ({ default: m.SharedConversationPage })),
)
const WorkspaceInspector = lazy(() =>
  import('@/components/workspace/WorkspaceInspector').then((m) => ({ default: m.WorkspaceInspector })),
)
const SettingsWorkspacePage = lazy(() =>
  import('@/components/settings/SettingsWorkspacePage').then((m) => ({ default: m.SettingsWorkspacePage })),
)

function LazyOverlayFallback() {
  return null
}

function MainApp() {
  const remoteClient = isRemoteQuickForgeClient()
  const mobileShell = isMobileShell()
  const mobileServerUrl = mobileShell ? window.location.origin : undefined
  const mobileServerAlias = mobileShell ? readMobileServerAliasFromUrl() : undefined
  // 移动壳“返回连接页”入口：直连回局域网/Tailscale 服务器列表。
  const openServerPicker = () => openMobileServerPicker('servers')
  const storageRef = useRef<Awaited<ReturnType<typeof initializePiStorage>> | null>(null)
  const activeModelRef = useRef<Model<Api>>(buildConnectionModel(DEFAULT_CONNECTION))
  const agentAccessModeRef = useRef<AgentAccessMode>('default')
  const activeProjectRef = useRef<ProjectInfo | undefined>(undefined)
  const defaultWorkspaceRef = useRef<ProjectInfo | undefined>(undefined)
  const conversationHeaderRef = useRef<HTMLElement | null>(null)

  const {
    activeProject,
    projects,
    defaultWorkspace,
    expandedProjectIds,
    selectingProject,
    projectPickerOpen,
    loadProject,
    switchActiveProject,
    handleSelectProjectPath,
    selectProjectDirectory,
    createProjectInWorkspace,
    setProjectPickerOpen,
    toggleProjectExpanded,
    toggleAllProjectsExpanded,
    reorderProjects,
    setActiveProject,
    setProjects,
    setExpandedProjectIds,
  } = useProject()

  const { agentAccessMode, setAgentAccessMode, initialize: initAgentAccessMode } = useAgentAccessMode()

  const ui = useUIState()
  const {
    setArtifactPreviewOpen,
    setWorkspaceInspectorRequest,
  } = ui

  const [needsModelSetup, setNeedsModelSetup] = useState(false)
  const [restoredDraft, setRestoredDraft] = useState<RestoredDraft>()
  const terminalState = useAppTerminalState()
  const { pendingTerminalCommand, setPendingTerminalCommand, terminalDockOpen, setTerminalDockOpen } = terminalState
  const [workspaceInspectorFullscreen, setWorkspaceInspectorFullscreen] = useState(false)
  const [currentSessionArtifactsState, setCurrentSessionArtifactsState] = useState<{
    projectId?: string
    sessionId?: string
    artifacts: AiTurnArtifact[]
  }>({ artifacts: [] })
  const { sidebarSessionViewMode, sidebarSessionSortMode } = useSidebarOrdering()
  const [currentSessionHoverInfo, setCurrentSessionHoverInfo] = useState<(ContextUsageDisplayInfo & { sessionId?: string }) | undefined>()
  const gitState = useAppGitState()
  const { titleGitStatus, setTitleGitStatus, titleGitRequestIdRef, titleGitAbortRef, branchMenuOpen, setBranchMenuOpen, gitToolsExpanded, setGitToolsExpanded, gitCommitDialogOpen, setGitCommitDialogOpen, gitGraphOpen, setGitGraphOpen } = gitState
  const currentToolProjectIdRef = useRef<string | undefined>(undefined)
  const workspaceInspectorScopeRef = useRef<WorkspaceInspectorRuntimeScope>({
    projectId: 'global-workspace',
    runtimeScopeId: '',
  })
  const workspaceInspectorRequestIdRef = useRef(0)
  const chatFileRequestIdRef = useRef(0)
  const loadingState = useAppLoadingState()
  const { startupSplashDone, startupSplashExited, visibleLoadingSessionId, renderedLoadingSessionId } = loadingState
  const [storage, setStorage] = useState<Awaited<ReturnType<typeof initializePiStorage>> | null>(null)
  const { toasts, handleTaskComplete: addTaskCompletionToast, addToast, dismissToast } = useTaskToasts()
  const handleTaskComplete = useCallback((sessionId: string, title: string, status: BackgroundTaskStatus) => {
    addTaskCompletionToast(sessionId, title, status)
    void showTaskSystemNotification({
      key: `agent:${sessionId}:${status}`,
      sessionId,
      title,
      status,
    })
  }, [addTaskCompletionToast])
  const closeWorkspacePage = useCallback(() => undefined, [])

  const crossTabRef = useRef<ReturnType<typeof useCrossTabSync> | null>(null)

  const backendRef = useRef<HttpStorageBackend | null>(null)
  const notifySessionsChanged = useCallback(() => crossTabRef.current?.notifySessionsChanged(), [])

  const {
    allLoadedSessions,
    pinnedSessions,
    pinnedHasMore,
    pinnedLoading,
    globalSessions,
    sessionsForProject,
    globalHasMore,
    projectTimelineSessions,
    projectTimelineHasMore,
    projectTimelineLoading,
    projectTimelineAppending,
    projectHasMore,
    globalAppending,
    projectLoading,
    projectAppending,
    projectLoaded,
    loadProjectSessions,
    refreshSessions,
    upsertSessionMetadata,
    updateSessionTitle,
    removeSession,
    loadMorePinned,
    loadMoreGlobal,
    loadMoreProject,
    loadMoreProjectTimeline,
  } = useSessionPagination({
    backendRef,
    expandedProjectIds,
    viewMode: sidebarSessionViewMode,
    sortMode: sidebarSessionSortMode,
    onBroadcastSessionsChanged: notifySessionsChanged,
  })

  const crossTab = useCrossTabSync({
    onSessionsChanged: () => { refreshSessions() },
    // 切回窗口/跨标签页通知只走 useProject 的 15s 缓存，避免 visibilitychange 时重复请求 /api/project。
    onProjectsChanged: () => { loadProject(); invalidateSlashCatalog() },
    onSettingsChanged: () => {
      refreshSessions()
      invalidateSlashCatalog()
    },
  })

  useEffect(() => {
    agentAccessModeRef.current = agentAccessMode
  }, [agentAccessMode])

  useEffect(() => {
    activeProjectRef.current = activeProject
  }, [activeProject])

  useEffect(() => {
    defaultWorkspaceRef.current = defaultWorkspace
  }, [defaultWorkspace])

  useEffect(() => { crossTabRef.current = crossTab }, [crossTab])

  useEffect(() => {
    void initializeSystemNotifications()
  }, [])

  useAppStartupMinimum(loadingState)

  const handleContextUsageDisplayChange = useCallback((sessionId: string, info: ContextUsageDisplayInfo) => {
    setCurrentSessionHoverInfo((current) => {
      if (current?.sessionId === sessionId && isSameContextUsageDisplayInfo(current, info)) return current
      return { sessionId, ...info }
    })
  }, [])

  const agentManager = useAgentManager({
    storageRef,
    activeModelRef,
    agentAccessModeRef,
    activeProjectRef,
    defaultWorkspaceRef,
    setAgentAccessMode,
    switchActiveProject,
    sessions: allLoadedSessions,
    refreshSessions,
    updateSessionTitle,
    onTaskComplete: handleTaskComplete,
  })
  const workspaceInspectorProjectId = agentManager.currentToolProject?.id ?? 'global-workspace'
  const workspaceInspectorRuntimeScopeId = agentManager.currentRuntimeScopeId
  const workspaceInspectorScope = useMemo<WorkspaceInspectorRuntimeScope>(() => ({
    projectId: workspaceInspectorProjectId,
    runtimeScopeId: workspaceInspectorRuntimeScopeId,
  }), [workspaceInspectorProjectId, workspaceInspectorRuntimeScopeId])
  useLayoutEffect(() => {
    workspaceInspectorScopeRef.current = workspaceInspectorScope
  }, [workspaceInspectorScope])
  const workspaceInspectorOpenScopeId = useUIStore((s) => s.workspaceInspectorOpenScopeId)
  const setWorkspaceInspectorOpenScopeId = useUIStore((s) => s.setWorkspaceInspectorOpenScopeId)
  const [workspaceInspectorObservedScopeId, setWorkspaceInspectorObservedScopeId] = useState(workspaceInspectorRuntimeScopeId)
  if (workspaceInspectorObservedScopeId !== workspaceInspectorRuntimeScopeId) {
    setWorkspaceInspectorObservedScopeId(workspaceInspectorRuntimeScopeId)
    setWorkspaceInspectorOpenScopeId(null)
  }
  const workspaceInspectorOpen = workspaceInspectorOpenScopeId === workspaceInspectorRuntimeScopeId
  const [desktopInspectorViewport, setDesktopInspectorViewport] = useState(false)
  const sidebarWidth = useUIStore((s) => s.sidebarWidth)
  const setSidebarWidth = useUIStore((s) => s.setSidebarWidth)
  const handleSidebarWidthChange = useCallback((width: number) => setSidebarWidth(width), [setSidebarWidth])

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined
    const query = window.matchMedia('(min-width: 1024px)')
    const update = () => setDesktopInspectorViewport(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  const canSuspendPinnedSummaryOnInspectorOpen = useMemo(
    () => shouldSuspendPinnedSummary({
      inspectorOpen: true,
      desktopInspectorViewport,
      mobileShell,
    }),
    [desktopInspectorViewport, mobileShell],
  )
  const pinnedSummarySuspended = workspaceInspectorOpen && canSuspendPinnedSummaryOnInspectorOpen

  const {
    messages: pinnedSummaryMessages,
    todos: pinnedSummaryTodos,
    subagentRuns: pinnedSummarySubagentRuns,
    backgroundCommands: pinnedSummaryBackgroundCommands,
    runningSubagentRuns: pinnedSummaryRunningSubagentRuns,
    goal: pinnedSummaryGoal,
    goalSessionId: pinnedSummaryGoalSessionId,
    invalidate: invalidatePinnedSummary,
  } = usePinnedSummaryModel({
    agent: agentManager.agent,
    currentSessionId: agentManager.currentSessionId,
  })

  const backgroundTasks = useMemo(
    () => buildBackgroundTasks({
      running: pinnedSummaryBackgroundCommands,
      messages: pinnedSummaryMessages as unknown as readonly { role?: string; toolCallId?: string; details?: unknown }[],
      sessionId: agentManager.currentSessionId,
    }),
    [agentManager.currentSessionId, pinnedSummaryBackgroundCommands, pinnedSummaryMessages],
  )

  const showConversationTrace = useToolDisplaySettings().showConversationTrace
  const conversationView: 'chat' | 'trace' =
    showConversationTrace && ui.conversationViewScope?.scopeId === agentManager.currentRuntimeScopeId
      ? ui.conversationViewScope.view
      : 'chat'
  const setConversationViewScope = ui.setConversationViewScope
  const setConversationView = useCallback((view: 'chat' | 'trace') => {
    setConversationViewScope({ scopeId: agentManager.currentRuntimeScopeId, view })
  }, [setConversationViewScope, agentManager.currentRuntimeScopeId])

  useAppLoadingEffects({ ...loadingState, loadingSessionId: agentManager.loadingSessionId })

  const {
    createAgent,
    startDeferredSession,
    loadSession: loadAgentSession,
    syncSessionUI,
    updateCurrentAgentModel,
    setChatPanelRevision,
    agentRef,
    taskMapRef,
    currentSessionIdRef,
    currentChatScopeRef,
  } = agentManager

  useEffect(() => {
    currentToolProjectIdRef.current = agentManager.currentToolProject?.id
    titleGitRequestIdRef.current += 1
    titleGitAbortRef.current?.abort()
    titleGitAbortRef.current = null
    chatFileRequestIdRef.current += 1
  }, [agentManager.currentRuntimeScopeId, agentManager.currentToolProject?.id, titleGitAbortRef, titleGitRequestIdRef])

  const { handleSessionInitialRenderReady, handleSessionInitialRenderError, scheduleSessionLoad } = useAppLoadingTransitions({ ...loadingState, currentSessionIdRef, addToast })

  const handleToastClick = useCallback(
    (sessionId: string) => {
      if (!sessionId) return
      scheduleSessionLoad(sessionId, () => loadAgentSession(sessionId))
    },
    [loadAgentSession, scheduleSessionLoad],
  )

  const consumeRestoredDraft = useCallback((id: number) => {
    setRestoredDraft((current) => current?.id === id ? undefined : current)
  }, [])

  const requestWorkspaceInspector = useCallback((request: WorkspaceInspectorOpenRequestInput, scope = workspaceInspectorScope) => {
    if (!workspaceInspectorRuntimeScopeMatches(scope, workspaceInspectorScopeRef.current)) return false
    workspaceInspectorRequestIdRef.current += 1
    setWorkspaceInspectorRequest({ ...request, scope, id: workspaceInspectorRequestIdRef.current })
    setWorkspaceInspectorOpenScopeId(scope.runtimeScopeId)
    return true
  }, [setWorkspaceInspectorOpenScopeId, setWorkspaceInspectorRequest, workspaceInspectorScope])

  const handleWorkspaceInspectorRequest = useCallback((id: number) => {
    setWorkspaceInspectorRequest((current) => {
      if (current?.id !== id) return current
      return shouldHandleWorkspaceInspectorRequest(current, workspaceInspectorScopeRef.current, undefined)
        ? undefined
        : current
    })
  }, [setWorkspaceInspectorRequest])

  const {
    sideChatAgent,
    sideChatInputMemory,
    sideChatRevision,
    clearSideChat,
  } = useSideChatPanel({
    agent: agentManager.agent,
    chatPanelRevision: agentManager.chatPanelRevision,
    currentSessionId: agentManager.currentSessionId,
    runtimeScopeId: workspaceInspectorRuntimeScopeId,
    activeModelRef,
  })

  const openWorkspaceGitChanges = useCallback(() => {
    const projectId = agentManager.currentToolProject?.id
    if (!projectId) return
    setArtifactPreviewOpen(false)
    requestWorkspaceInspector({ projectId, kind: 'review', view: 'changes' })
  }, [agentManager.currentToolProject?.id, requestWorkspaceInspector, setArtifactPreviewOpen])

  const { refreshTitleGitStatus, handleCheckoutTitleBranch, handleBranchCreated, handleGitOperationCompleted } = useAppGit({
    ...gitState,
    projectId: agentManager.currentToolProject?.id,
    currentSessionId: agentManager.currentSessionId,
    currentSessionIdRef,
    currentToolProjectIdRef,
    addToast,
  })

  const { openLocalFilePathFromChat } = useChatFileOpener({
    currentSessionId: agentManager.currentSessionId,
    currentToolProjectId: agentManager.currentToolProject?.id,
    addToast,
    requestWorkspaceInspector,
    workspaceInspectorScopeRef,
    currentToolProjectIdRef,
    chatFileRequestIdRef,
  })

  const {
    openArtifactPreview,
    openFilePreviewFromArtifactCard,
    reviewFileChangesFromArtifactCard,
    revealFileFromArtifactCard,
    openLivePresentedArtifacts,
  } = useArtifactPreviewActions({
    currentToolProject: agentManager.currentToolProject,
    currentSessionId: agentManager.currentSessionId,
    addToast,
    requestWorkspaceInspector,
    setArtifactPreviewOpen,
    setWorkspaceInspectorRequest,
  })

  const {
    rolledBackTurns,
    fileRollbackTarget,
    closeFileRollback,
    rollbackTurnFromArtifactCard,
    completeFileRollback,
  } = useTurnFileRollback({
    agent: agentManager.agent,
    sessionId: agentManager.currentSessionId,
    projectId: agentManager.currentToolProject?.id,
  })

  const handlePinnedGoalAction = useCallback(async (action: GoalAction, objective?: string, options?: GoalActionOptions) => {
    const agent = agentRef.current
    if (!agent || typeof agent.updateGoal !== 'function' || agent.sessionId !== pinnedSummaryGoalSessionId || agent.state.goal?.id !== pinnedSummaryGoal?.id || agent.state.goal?.sessionId !== pinnedSummaryGoalSessionId) throw new Error(t('goalUnavailable'))
    await agent.updateGoal(action, objective, options)
    invalidatePinnedSummary()
  }, [agentRef, invalidatePinnedSummary, pinnedSummaryGoal?.id, pinnedSummaryGoalSessionId])

  const handleGoalSave = useCallback(async (baselineObjective: string, objective: string, confirmPause: boolean, signal: AbortSignal) => {
    const sessionId = pinnedSummaryGoalSessionId
    const goalId = pinnedSummaryGoal?.id ?? ''
    await saveGoalObjective({
      sessionId, goalId, baselineObjective, objective, confirmPause, signal,
      getCurrent: () => {
        const agent = agentRef.current
        return agent ? { sessionId: agent.sessionId, goal: agent.state.goal ?? null, isStreaming: agent.state.isStreaming } : null
      },
      refresh: async (refreshSignal) => {
        const agent = agentRef.current
        if (!(agent instanceof ServerAgent) || agent.sessionId !== sessionId || agent.state.goal?.id !== goalId || agent.state.goal.sessionId !== sessionId || signal.aborted || refreshSignal.aborted) throw new Error(t('goalUnavailable'))
        const snapshot = await agent.refreshGoalForSave(goalId, refreshSignal)
        if (agentRef.current !== agent || agent.sessionId !== sessionId || agent.state.goal?.id !== goalId || agent.state.goal.sessionId !== sessionId || signal.aborted || refreshSignal.aborted) throw new Error(t('goalUnavailable'))
        invalidatePinnedSummary()
        return snapshot
      },
      update: handlePinnedGoalAction,
    })
  }, [agentRef, handlePinnedGoalAction, invalidatePinnedSummary, pinnedSummaryGoal?.id, pinnedSummaryGoalSessionId])

  const { openSubagentRun } = useAppEventBridges({
    currentSessionId: agentManager.currentSessionId,
    currentToolProjectId: agentManager.currentToolProject?.id,
    pinnedSummaryGoal,
    pinnedSummaryGoalSessionId,
    requestWorkspaceInspector,
    setArtifactPreviewOpen,
  })

  useAgentSessionEvents({
    addToast,
    loadProjectSessions,
    refreshSessions,
    setExpandedProjectIds,
    updateSessionTitle,
    upsertSessionMetadata,
  })

  const { ready, startupError, retryBootstrap } = useAppBootstrap({
    storageRef,
    backendRef,
    activeModelRef,
    agentAccessModeRef,
    taskMapRef,
    refreshSessions,
    loadProject,
    initAgentAccessMode,
    createAgent,
    loadSession: loadAgentSession,
    setNeedsModelSetup,
    onStorageReady: setStorage,
  })

  const updateCheck = useUpdateCheck(storageRef, ready)
  const startupReady = ready && startupSplashDone && Boolean(agentManager.agent || needsModelSetup)

  useAppStartupExit({ ...loadingState, startupReady })

  useEffect(() => {
    if (!ready) return

    for (const projectId of expandedProjectIds) {
      if (!projectLoaded(projectId) && !projectLoading(projectId)) {
        void loadProjectSessions(projectId, 0)
      }
    }
  }, [ready, expandedProjectIds, projectLoaded, projectLoading, loadProjectSessions])

  const botMode = useUIStore((s) => s.botMode)
  useWorkbenchScreensaver()
  const chatCapabilities = botMode || isBotProject(agentManager.currentToolProject)
    ? BOT_CHAT_CAPABILITIES
    : QUICKFORGE_CHAT_CAPABILITIES

  const {
    startNewGlobalChat,
    startNewProjectChat,
    rollbackFromMessage,
    rollbackForResend,
    retryFromMessage,
    copyAnswer,
    forkFromMessage,
  } = useChatActions({
    activeModelRef,
    activeProjectRef,
    currentChatScopeRef,
    currentSessionIdRef,
    taskMapRef,
    agentRef,
    createAgent,
    startDeferredSession,
    syncSessionUI,
    setChatPanelRevision,
    refreshSessions,
    capabilities: chatCapabilities,
    needsModelSetup,
    setNeedsModelSetup,
    switchActiveProject,
    closeWorkspacePage,
    setRestoredDraft,
  })

  const handleWorkspaceInspectorOpenChange = useCallback((open: boolean) => {
    setWorkspaceInspectorOpenScopeId(open ? workspaceInspectorRuntimeScopeId : null)
  }, [setWorkspaceInspectorOpenScopeId, workspaceInspectorRuntimeScopeId])

  const {
    showNewChatEmptyState,
    newChatGreeting,
    startNewDefaultSession,
    startNewExplicitGlobalSession,
    startNewGlobalChatWithInspectorReset,
    startNewProjectChatWithInspectorReset,
    handleSelectEmptyStateProject,
    handleClearEmptyStateProject,
    handleSelectEmptyStateNewProject,
    handleCreateEmptyStateProject,
    taskLauncherAgent,
    invalidateTaskLauncher,
  } = useNewChatEmptyState({
    needsModelSetup,
    agent: agentManager.agent,
    agentRef,
    currentSessionIdRef,
    currentSessionId: agentManager.currentSessionId,
    chatScope: agentManager.chatScope,
    activeProject,
    startNewGlobalChat,
    startNewProjectChat,
    selectProjectDirectory,
    createProjectInWorkspace,
  })

  const { deleteProjectInline } = useProjectActions({
    activeProjectRef,
    refreshSessions,
    notifyProjectsChanged: crossTab.notifyProjectsChanged,
    setActiveProject,
    setProjects,
    setExpandedProjectIds,
    setChatPanelRevision,
  })

  useDeletedProjectRecovery({
    ready,
    currentToolProject: agentManager.currentToolProject,
    projects,
    activeProject,
    startDeferredSession,
    setCurrentSessionArtifactsState,
    setWorkspaceInspectorRequest,
    setArtifactPreviewOpen,
    setPendingTerminalCommand,
    setTerminalDockOpen,
    chatFileRequestIdRef,
  })

  const { setAccessMode } = useAgentAccessActions({
    storageRef,
    agentAccessModeRef,
    setAgentAccessMode,
    agentRef,
    setChatPanelRevision,
    notifySettingsChanged: crossTab.notifySettingsChanged,
  })

  const {
    handleApproveToolCall,
    handleRejectToolCall,
    handleAnswerAsk,
  } = useAgentApprovalActions(agentRef)

  const {
    loadSession,
    renameSession,
    togglePinSession,
    archiveSession,
  } = useSessionActions({
    storageRef,
    taskMapRef,
    currentSessionIdRef,
    agentRef,
    loadAgentSession,
    refreshSessions,
    removeSession,
    notifySessionsChanged,
    closeWorkspacePage,
    startNewGlobalChat: startNewGlobalChatWithInspectorReset,
  })

  const loadSessionWithTransition = useCallback((sessionId: string) => {
    invalidateTaskLauncher()
    scheduleSessionLoad(sessionId, () => loadSession(sessionId))
  }, [invalidateTaskLauncher, loadSession, scheduleSessionLoad])

  const openSettingsPage = useCallback((initialTab: typeof ui.settingsInitialTab, customProvider?: string) => {
    ui.setSettingsInitialTab(initialTab)
    ui.setSettingsCustomProvider(customProvider)
    ui.setSettingsDialogOpen(true)
    ui.setMobileSidebarOpen(false)
  }, [ui])

  const {
    activateConfiguredModel,
    openModelSettings,
    openDefaultOptionsSettings,
    openAboutSettings,
    activateLiteLlmExampleModel,
    openCustomModelSelector,
  } = useModelActions({
    storageRef,
    activeModelRef,
    agentRef,
    createAgent,
    updateCurrentAgentModel,
    setChatPanelRevision,
    setNeedsModelSetup,
    setRestoredDraft,
    notifySettingsChanged: crossTab.notifySettingsChanged,
    openSettingsPage,
  })

  const closeSettingsPage = useCallback(() => {
    ui.setSettingsDialogOpen(false)
    ui.setSettingsCustomProvider(undefined)
    if (needsModelSetup || !agentRef.current) {
      void activateConfiguredModel().catch((error) => logger.error('Failed to activate configured model:', error))
    }
  }, [activateConfiguredModel, agentRef, needsModelSetup, ui])

  const handleOpenSessionFromSettings = useCallback(
    (sessionId: string, options?: { skipMetadataPrecheck?: boolean }) => {
      void openSessionFromSettings({
        sessionId,
        skipMetadataPrecheck: options?.skipMetadataPrecheck === true,
        closeSettingsPage,
        scheduleSessionLoad,
        loadSession: loadAgentSession,
        onMissingSession: () => {
          void showAlert(t('sessionNotFound'))
        },
      })
    },
    [closeSettingsPage, loadAgentSession, scheduleSessionLoad],
  )

  const openSessionRequest = useUIStore((s) => s.openSessionRequest)
  const workbenchActionRequest = useUIStore((s) => s.workbenchActionRequest)

  const { desktopTitlebarMenuOpen, setDesktopTitlebarMenuOpen, openDesktopAbout, openDesktopUpdatePage, exitDesktopApp } =
    useDesktopTitlebarMenu({ openAboutSettings })

  const visibleSessions = useMemo(() => allLoadedSessions, [allLoadedSessions])
  const currentSessionMetadata = useMemo(() => {
    if (!agentManager.currentSessionId) return undefined
    return visibleSessions.find((session) => session.id === agentManager.currentSessionId)
  }, [agentManager.currentSessionId, visibleSessions])
  const currentSessionPinned = Boolean(currentSessionMetadata?.pinnedAt)
  const { statuses: visibleRuntimeStatuses, completedSessionIds, markSessionRead } = useVisibleRuntimeStatuses(visibleSessions)

  const handleDesktopSidebarLoadSession = useCallback((sessionId: string) => {
    markSessionRead(sessionId)
    loadSessionWithTransition(sessionId)
  }, [loadSessionWithTransition, markSessionRead])

  const sessionTaskStatus = useCallback((session: QuickForgeSessionMetadata) => {
    return agentManager.taskStatuses[session.id]
      ?? visibleRuntimeStatuses[session.id]
      ?? session.taskStatus
      ?? 'idle'
  }, [agentManager.taskStatuses, visibleRuntimeStatuses])

  const { conversationMenuOpen, setConversationMenuOpen } = ui

  useEffect(() => {
    if (!conversationMenuOpen) return
    const closeMenu = () => setConversationMenuOpen(false)
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu()
    }
    window.addEventListener('click', closeMenu)
    window.addEventListener('blur', closeMenu)
    window.addEventListener('resize', closeMenu)
    window.addEventListener('orientationchange', closeMenu)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('click', closeMenu)
      window.removeEventListener('blur', closeMenu)
      window.removeEventListener('resize', closeMenu)
      window.removeEventListener('orientationchange', closeMenu)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [conversationMenuOpen, setConversationMenuOpen])

  useAppGitMenu(gitState)

  const { handlePendingTerminalCommandHandled } = useAppTerminal({ ...terminalState, remoteClient, setArtifactPreviewOpen })

  const handleDismissFirstUseGuide = useCallback(() => {
    ui.setFirstUseGuideDismissed(true)
  }, [ui])

  const handleCopyFirstGuidePrompt = useCallback(() => {
    const text = agentManager.currentToolProject?.id
      ? t('firstUseGuideProjectPrompt')
      : t('firstUseGuideGeneralPrompt')
    void navigator.clipboard.writeText(text)
      .then(() => addToast({
        sessionId: agentManager.currentSessionId ?? '',
        title: t('copied'),
        status: 'idle',
        message: text,
      }))
      .catch((error) => {
        logger.error('Failed to copy first-use guide prompt:', error)
        void showAlert(t('copyFailed'))
      })
  }, [addToast, agentManager.currentSessionId, agentManager.currentToolProject?.id])

  const showFirstUseGuide = Boolean(storage)
    && !ui.firstUseGuideDismissed
    && !showNewChatEmptyState
    && projects.length === 0
    && globalSessions.length === 0

  const handleToggleCurrentSessionPinned = useCallback(() => {
    const sessionId = agentManager.currentSessionId
    if (!sessionId) return
    ui.setConversationMenuOpen(false)
    void togglePinSession(sessionId)
  }, [agentManager.currentSessionId, togglePinSession, ui])

  const handleRenameCurrentSession = useCallback(() => {
    const sessionId = agentManager.currentSessionId
    if (!sessionId) return
    ui.setConversationMenuOpen(false)
    void renameSession(sessionId, agentManager.currentTitle).catch((error) => {
      logger.error('Failed to rename session:', error)
      void showAlert(t('renameSessionFailed'))
    })
  }, [agentManager.currentSessionId, agentManager.currentTitle, renameSession, ui])

  const handleShareCurrentSession = useCallback(() => {
    ui.setConversationMenuOpen(false)
    ui.setShareDialogOpen(true)
  }, [ui])

  const handleArchiveCurrentSession = useCallback(() => {
    const sessionId = agentManager.currentSessionId
    if (!sessionId) return
    ui.setConversationMenuOpen(false)
    void archiveSession(sessionId)
  }, [agentManager.currentSessionId, archiveSession, ui])

  const { setSkillsDialog } = ui

  const openGlobalSkills = useCallback(() => {
    openSettingsPage('skills')
  }, [openSettingsPage])

  const openMcp = useCallback(() => {
    openSettingsPage('mcp')
  }, [openSettingsPage])

  const openAgents = useCallback(() => {
    openSettingsPage('agents')
  }, [openSettingsPage])

  const openScheduledTasks = useCallback(() => {
    openSettingsPage('scheduledTasks')
  }, [openSettingsPage])

  const {
    botShell,
    activeBot,
    mascotState,
    mascotStrolling,
    mascotAction,
    handleComposerSend,
    composerMascotVisible,
    newBotOpen,
    newBotPending,
    newBotError,
    closeNewBotDialog,
    handleCreateBot,
    botSettings,
    closeBotSettings,
    handleBotChanged,
    handleDeleteBot,
  } = useBotWorkspace({
    needsModelSetup,
    currentSessionId: agentManager.currentSessionId,
    agent: agentManager.agent,
    completedSessionIds,
    startNewDefaultSession,
  })

  useEffect(() => {
    const request = openSessionRequest
    if (!request) return
    handleOpenSessionFromSettings(request.sessionId, {
      skipMetadataPrecheck: request.skipMetadataPrecheck === true,
    })
    syncSidebarModeToSession(request.sessionId, botShell.bots, useUIStore)
    useUIStore.getState().clearOpenSessionRequest()
  }, [openSessionRequest, handleOpenSessionFromSettings, botShell.bots])

  useEffect(() => {
    const request = workbenchActionRequest
    if (!request) return
    useUIStore.getState().clearWorkbenchActionRequest()
    if (request.type === 'new-bot') {
      botShell.onStartNew()
      return
    }
    useUIStore.getState().setBotMode(false)
    if (request.projectId) {
      const target = projects.find((project) => project.id === request.projectId)
      if (target) {
        void startNewProjectChatWithInspectorReset(target)
        return
      }
    }
    startNewDefaultSession()
  }, [workbenchActionRequest, botShell, projects, startNewProjectChatWithInspectorReset, startNewDefaultSession])

  const openProjectSkills = useCallback((project: ProjectInfo) => {
    setSkillsDialog({ scope: 'project', project })
  }, [setSkillsDialog])

  const {
    openProjectInExplorer,
    openProjectInExplorerWithFeedback,
    openProjectInVSCodeWithFeedback,
    openProjectInIDEAWithFeedback,
  } = useProjectExternalOpen()

  const {
    closeMobileSidebar,
    mobileSidebarDrawerRef,
    loadSessionFromSidebar,
    startNewDefaultSessionFromSidebar,
    startNewExplicitGlobalSessionFromSidebar,
    startNewProjectChatFromSidebar,
    openGlobalSkillsFromSidebar,
    openMcpFromSidebar,
    openAgentsFromSidebar,
    openScheduledTasksFromSidebar,
    openProjectSkillsFromSidebar,
  } = useMobileSidebar({
    loadSessionWithTransition,
    startNewDefaultSession,
    startNewExplicitGlobalSession,
    startNewProjectChatWithInspectorReset,
    openGlobalSkills,
    openMcp,
    openAgents,
    openScheduledTasks,
    openProjectSkills,
  })

  const handleSkillsSaved = useCallback((payload: { scope: SkillsScope; project?: ProjectInfo; projects?: ProjectInfo[] }) => {
    if (payload.scope === 'project' && payload.project && payload.projects) {
      setProjects(payload.projects)
      ui.setSkillsDialog({ scope: 'project', project: payload.project })
      if (activeProjectRef.current?.id === payload.project.id) {
        setActiveProject(payload.project)
        activeProjectRef.current = payload.project
      }
      crossTab.notifyProjectsChanged()
      return
    }

    crossTab.notifyProjectsChanged()
  }, [crossTab, setActiveProject, setProjects, ui])

  if (startupError) {
    return <StartupErrorScreen startupError={startupError} onRetry={retryBootstrap} />
  }

  if (!startupReady) {
    return <StartupSplash />
  }

  const sidebarCommonProps = {
    botShell,
    projects,
    expandedProjectIds,
    activeProject,
    currentSessionId: agentManager.currentSessionId,
    loadingSessionId: agentManager.loadingSessionId,
    globalSessions,
    pinnedSessions,
    pinnedHasMore,
    pinnedLoading,
    sessionsForProject,
    projectTimelineSessions,
    projectTimelineHasMore,
    projectTimelineLoading,
    projectTimelineAppending,
    globalHasMore,
    globalAppending,
    onLoadMoreGlobal: loadMoreGlobal,
    onLoadMorePinned: loadMorePinned,
    projectHasMore,
    projectLoading,
    projectAppending,
    projectLoaded,
    onLoadMoreProject: loadMoreProject,
    onLoadMoreProjectTimeline: loadMoreProjectTimeline,
    sessionTaskStatus,
    completedSessionIds,
    selectingProject,
    onToggleProjectExpanded: toggleProjectExpanded,
    onToggleAllProjectsExpanded: toggleAllProjectsExpanded,
    onReorderProjects: reorderProjects,
    onDeleteProject: deleteProjectInline,
    onTogglePinSession: togglePinSession,
    onDeleteSession: archiveSession,
    currentServerUrl: mobileServerUrl,
    currentServerAlias: mobileServerAlias,
    updateAvailable: updateCheck.result.updateAvailable,
    latestVersion: updateCheck.result.latestVersion,
    currentVersion: updateCheck.result.currentVersion,
    onDismissUpdate: updateCheck.dismissUpdate,
    currentSessionHoverInfo,
  }

  const headerProject = botMode || isBotProject(agentManager.currentToolProject)
    ? undefined
    : agentManager.currentToolProject
  const headerGitRepository = !botMode && Boolean(titleGitStatus?.isGitRepository)
  const headerGitBranch = headerGitRepository ? titleGitStatus?.branch : undefined
  const headerGitDirtyCount = headerGitRepository ? (titleGitStatus?.counts?.total ?? 0) : 0
  const emptyStateProject = agentManager.chatScope === 'project' && !botMode && !isBotProject(agentManager.currentToolProject)
    ? agentManager.currentToolProject
    : undefined
  const emptyStateBranch = emptyStateProject && titleGitStatus?.isGitRepository ? titleGitStatus.branch : undefined

  return (
    <>
    <DesktopTitlebarMenu
      menuOpen={desktopTitlebarMenuOpen}
      onToggleMenu={() => setDesktopTitlebarMenuOpen((open) => !open)}
      onOpenAbout={openDesktopAbout}
      onOpenUpdate={openDesktopUpdatePage}
      onExit={exitDesktopApp}
    />
    {!ui.settingsDialogOpen && (
    <WindowToolbar
      fullscreen={workspaceInspectorFullscreen}
      remoteClient={remoteClient}
      mobileShell={mobileShell}
      workspaceInspectorOpen={workspaceInspectorOpen}
      workspaceInspectorRuntimeScopeId={workspaceInspectorRuntimeScopeId}
      workspaceInspectorProjectId={workspaceInspectorProjectId}
      needsModelSetup={needsModelSetup}
      terminalDockOpen={terminalDockOpen}
      gitToolsExpanded={gitToolsExpanded}
      pinnedSummarySuspended={pinnedSummarySuspended}
      canSuspendPinnedSummaryOnInspectorOpen={canSuspendPinnedSummaryOnInspectorOpen}
      currentToolProject={agentManager.currentToolProject}
      currentAgentSessionId={agentManager.agent?.sessionId}
      titleGitStatus={titleGitStatus}
      conversationHeaderRef={conversationHeaderRef}
      pinnedSummaryTodos={pinnedSummaryTodos}
      pinnedSummarySubagentRuns={pinnedSummarySubagentRuns}
      pinnedSummaryRunningSubagentRuns={pinnedSummaryRunningSubagentRuns}
      pinnedSummaryBackgroundCommands={pinnedSummaryBackgroundCommands}
      pinnedSummaryGoal={pinnedSummaryGoal}
      pinnedSummaryGoalSessionId={pinnedSummaryGoalSessionId}
      onGoalAction={handlePinnedGoalAction}
      onCheckout={handleCheckoutTitleBranch}
      onBranchCreated={handleBranchCreated}
      onSetGitToolsExpanded={setGitToolsExpanded}
      onSetGitCommitDialogOpen={setGitCommitDialogOpen}
      onSetGitGraphOpen={setGitGraphOpen}
      onOpenSubagentRun={openSubagentRun}
      onOpenWorkspaceGitChanges={openWorkspaceGitChanges}
      onOpenProjectInExplorerWithFeedback={openProjectInExplorerWithFeedback}
      onOpenProjectInVSCodeWithFeedback={openProjectInVSCodeWithFeedback}
      onOpenProjectInIDEAWithFeedback={openProjectInIDEAWithFeedback}
      onSetTerminalDockOpen={setTerminalDockOpen}
      onSetArtifactPreviewOpen={setArtifactPreviewOpen}
      onSetWorkspaceInspectorOpenScopeId={setWorkspaceInspectorOpenScopeId}
      onRequestWorkspaceInspector={requestWorkspaceInspector}
    />
    )}
    {ui.settingsDialogOpen ? (
      <Suspense fallback={<LazyPanelFallback />}>
        <SettingsWorkspacePage
          initialTab={ui.settingsInitialTab}
          customProvider={ui.settingsCustomProvider}
          onBack={closeSettingsPage}
        />
      </Suspense>
    ) : null}
    <div
      className={cn(
        'flex h-screen min-h-0 supports-[height:100dvh]:h-dvh bg-[var(--quickforge-sidebar-bg)] text-foreground',
        ui.settingsDialogOpen && 'hidden',
      )}
      aria-hidden={ui.settingsDialogOpen || undefined}
    >
      <PluginUiToasts />
      <ChatSidebar
        {...sidebarCommonProps}
        onSelectProjectDirectory={remoteClient ? undefined : selectProjectDirectory}
        onStartNewProjectChat={startNewProjectChatWithInspectorReset}
        onOpenGlobalSkills={openGlobalSkills}
        onOpenMcp={openMcp}
        onOpenAgents={openAgents}
        onOpenScheduledTasks={openScheduledTasks}
        onOpenProjectSkills={openProjectSkills}
        onOpenProjectInExplorer={remoteClient ? undefined : openProjectInExplorerWithFeedback}
        onLoadSession={handleDesktopSidebarLoadSession}
        onStartNewDefaultChat={startNewDefaultSession}
        onStartNewGlobalChat={startNewExplicitGlobalSession}
        onOpenSettings={openDefaultOptionsSettings}
        onOpenServer={mobileShell ? openServerPicker : undefined}
        onOpenUpdate={openAboutSettings}
        onWidthChange={handleSidebarWidthChange}
      />

      {ui.mobileSidebarOpen ? (
        <div
          ref={mobileSidebarDrawerRef}
          tabIndex={-1}
          className="fixed inset-0 z-50 outline-none md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label={t('mobileSidebarName')}
        >
          <button
            type="button"
            className="absolute inset-0 backdrop-blur-sm"
            onClick={closeMobileSidebar}
            aria-label={t('toggleSidebar')}
          />
          <div className="absolute inset-y-0 left-0 shadow-quickforge">
            <ChatSidebar
              variant="mobile"
              {...sidebarCommonProps}
              onSelectProjectDirectory={remoteClient ? undefined : () => {
                closeMobileSidebar()
                selectProjectDirectory()
              }}
              onStartNewProjectChat={startNewProjectChatFromSidebar}
              onOpenGlobalSkills={openGlobalSkillsFromSidebar}
              onOpenMcp={openMcpFromSidebar}
              onOpenAgents={openAgentsFromSidebar}
              onOpenScheduledTasks={openScheduledTasksFromSidebar}
              onOpenProjectSkills={openProjectSkillsFromSidebar}
              onOpenProjectInExplorer={remoteClient ? undefined : (project) => {
                closeMobileSidebar()
                void openProjectInExplorer(project).catch((error) => {
                  logger.error('Failed to open project in explorer:', error)
                  void showAlert(error instanceof Error ? error.message : t('openInExplorerFailed'))
                })
              }}
              onLoadSession={loadSessionFromSidebar}
              onStartNewDefaultChat={startNewDefaultSessionFromSidebar}
              onStartNewGlobalChat={startNewExplicitGlobalSessionFromSidebar}
              onOpenSettings={() => {
                closeMobileSidebar()
                openDefaultOptionsSettings()
              }}
              onOpenServer={mobileShell ? () => {
                closeMobileSidebar()
                openServerPicker()
              } : undefined}
              onOpenUpdate={() => {
                closeMobileSidebar()
                openAboutSettings()
              }}
            />
          </div>
        </div>
      ) : null}

      <AppMain
        conversationHeaderRef={conversationHeaderRef}
        agentManager={agentManager}
        headerProject={headerProject}
        headerGitRepository={headerGitRepository}
        headerGitBranch={headerGitBranch}
        headerGitDirtyCount={headerGitDirtyCount}
        branchMenuOpen={branchMenuOpen}
        setBranchMenuOpen={setBranchMenuOpen}
        handleCheckoutTitleBranch={handleCheckoutTitleBranch}
        handleBranchCreated={handleBranchCreated}
        setGitGraphOpen={setGitGraphOpen}
        openWorkspaceGitChanges={openWorkspaceGitChanges}
        conversationView={conversationView}
        setConversationView={setConversationView}
        showConversationTrace={showConversationTrace}
        needsModelSetup={needsModelSetup}
        currentSessionPinned={currentSessionPinned}
        handleToggleCurrentSessionPinned={handleToggleCurrentSessionPinned}
        handleRenameCurrentSession={handleRenameCurrentSession}
        handleShareCurrentSession={handleShareCurrentSession}
        handleArchiveCurrentSession={handleArchiveCurrentSession}
        mobileShell={mobileShell}
        visibleLoadingSessionId={visibleLoadingSessionId}
        renderedLoadingSessionId={renderedLoadingSessionId}
        openModelSettings={openModelSettings}
        activateLiteLlmExampleModel={activateLiteLlmExampleModel}
        chatCapabilities={chatCapabilities}
        botMode={botMode}
        composerMascotVisible={composerMascotVisible}
        mascotStrolling={mascotStrolling}
        mascotAction={mascotAction}
        mascotState={mascotState}
        activeBot={activeBot}
        handleComposerSend={handleComposerSend}
        openCustomModelSelector={openCustomModelSelector}
        agentAccessMode={agentAccessMode}
        setAccessMode={setAccessMode}
        rollbackFromMessage={rollbackFromMessage}
        rollbackForResend={rollbackForResend}
        retryFromMessage={retryFromMessage}
        copyAnswer={copyAnswer}
        forkFromMessage={forkFromMessage}
        handleApproveToolCall={handleApproveToolCall}
        handleRejectToolCall={handleRejectToolCall}
        handleAnswerAsk={handleAnswerAsk}
        openLocalFilePathFromChat={openLocalFilePathFromChat}
        openFilePreviewFromArtifactCard={openFilePreviewFromArtifactCard}
        rollbackTurnFromArtifactCard={rollbackTurnFromArtifactCard}
        rolledBackTurns={rolledBackTurns}
        reviewFileChangesFromArtifactCard={reviewFileChangesFromArtifactCard}
        revealFileFromArtifactCard={revealFileFromArtifactCard}
        setCurrentSessionArtifactsState={setCurrentSessionArtifactsState}
        openLivePresentedArtifacts={openLivePresentedArtifacts}
        handleContextUsageDisplayChange={handleContextUsageDisplayChange}
        handleSessionInitialRenderReady={handleSessionInitialRenderReady}
        handleSessionInitialRenderError={handleSessionInitialRenderError}
        restoredDraft={restoredDraft}
        consumeRestoredDraft={consumeRestoredDraft}
        showNewChatEmptyState={showNewChatEmptyState}
        newChatGreeting={newChatGreeting}
        taskLauncherAgent={taskLauncherAgent}
        invalidateTaskLauncher={invalidateTaskLauncher}
        projects={projects}
        emptyStateProject={emptyStateProject}
        emptyStateBranch={emptyStateBranch}
        titleGitStatus={titleGitStatus}
        handleSelectEmptyStateProject={handleSelectEmptyStateProject}
        handleClearEmptyStateProject={handleClearEmptyStateProject}
        handleSelectEmptyStateNewProject={handleSelectEmptyStateNewProject}
        handleCreateEmptyStateProject={handleCreateEmptyStateProject}
        remoteClient={remoteClient}
        defaultWorkspace={defaultWorkspace}
        showFirstUseGuide={showFirstUseGuide}
        selectProjectDirectory={selectProjectDirectory}
        handleCopyFirstGuidePrompt={handleCopyFirstGuidePrompt}
        handleDismissFirstUseGuide={handleDismissFirstUseGuide}
        terminalDockOpen={terminalDockOpen}
        pendingTerminalCommand={pendingTerminalCommand}
        handlePendingTerminalCommandHandled={handlePendingTerminalCommandHandled}
        setTerminalDockOpen={setTerminalDockOpen}
      />
      {agentManager.currentToolProject?.id || agentManager.currentSessionId || workspaceInspectorOpen ? (
        <>
          {workspaceInspectorOpen ? <div aria-hidden="true" className="hidden w-px shrink-0 bg-[color-mix(in_oklab,var(--border)_30%,var(--quickforge-sidebar-bg))] lg:block" /> : null}
          <Suspense fallback={<LazyOverlayFallback />}>
            <WorkspaceInspector
              goalBinding={pinnedSummaryGoal ? { goal: pinnedSummaryGoal, sessionId: pinnedSummaryGoalSessionId, onAction: handlePinnedGoalAction, onSave: handleGoalSave } : undefined}
              key={`${workspaceInspectorProjectId}:${workspaceInspectorRuntimeScopeId}`}
              project={agentManager.currentToolProject}
              sessionId={agentManager.currentSessionId}
              runtimeScopeId={workspaceInspectorRuntimeScopeId}
              open={workspaceInspectorOpen}
              onOpenChange={handleWorkspaceInspectorOpenChange}
              onOpenCommitPush={() => setGitCommitDialogOpen(true)}
              onOpenProjectInExplorer={remoteClient ? undefined : openProjectInExplorerWithFeedback}
              onOpenProjectInVSCode={remoteClient ? undefined : openProjectInVSCodeWithFeedback}
              onOpenProjectInIDEA={remoteClient ? undefined : openProjectInIDEAWithFeedback}
              onPreviewArtifact={openArtifactPreview}
              request={ui.workspaceInspectorRequest}
              onRequestHandled={handleWorkspaceInspectorRequest}
              artifacts={agentManager.currentToolProject && currentSessionArtifactsState.projectId === agentManager.currentToolProject.id && currentSessionArtifactsState.sessionId === agentManager.currentSessionId
                ? currentSessionArtifactsState.artifacts
                : []}
              globalTerminalOpen={remoteClient ? false : terminalDockOpen}
              onShowGlobalTerminal={remoteClient ? undefined : () => {
                setArtifactPreviewOpen(false)
                setTerminalDockOpen(true)
              }}
              sideChatAgent={sideChatAgent}
              sideChatInputMemory={sideChatInputMemory}
              sideChatRevision={sideChatRevision}
              sideChatEnabled={Boolean(agentManager.currentSessionId) && !needsModelSetup}
              backgroundTasks={backgroundTasks}
              onStopBackgroundTask={(task) => {
                const stopSessionId = task.sessionId || agentManager.agent?.sessionId
                if (!stopSessionId || !task.toolCallId) return
                void fetch(`/api/agents/${encodeURIComponent(stopSessionId)}/abort-tool`, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ toolCallId: task.toolCallId }),
                })
              }}
              onOpenBackgroundTaskLog={(task) => {
                if (!task.outputFile) return
                const logSessionId = task.sessionId || agentManager.currentSessionId
                if (!logSessionId) return
                window.dispatchEvent(new CustomEvent('quickforge:view-command-log', {
                  detail: { sessionId: logSessionId, path: task.outputFile, label: task.description || task.command },
                }))
              }}
              onClearSideChat={clearSideChat}
              onFullscreenChange={setWorkspaceInspectorFullscreen}
            conversationMinWidth={440}
               leftSidebarWidth={sidebarWidth}
             />
          </Suspense>
        </>
      ) : null}
      <AppGitDialogs
        git={{
          graphOpen: gitGraphOpen,
          onGraphOpenChange: setGitGraphOpen,
          commitOpen: gitCommitDialogOpen,
          onCommitOpenChange: setGitCommitDialogOpen,
          project: agentManager.currentToolProject,
          status: titleGitStatus,
          onStatusChange: setTitleGitStatus,
          onCheckout: handleCheckoutTitleBranch,
          onRefreshStatus: refreshTitleGitStatus,
          onCompleted: handleGitOperationCompleted,
        }}
      />
    </div>
    {fileRollbackTarget && fileRollbackTarget.agent === agentManager.agent
      && fileRollbackTarget.sessionId === agentManager.currentSessionId
      && fileRollbackTarget.projectId === agentManager.currentToolProject?.id ? (
        <TurnRollbackDialog client={fileRollbackTarget.agent} turnIds={fileRollbackTarget.turnIds} onClose={closeFileRollback} onCompleted={completeFileRollback} />
      ) : null}
    {!startupSplashExited ? <StartupSplash exiting /> : null}
    <AppOverlays
      picker={{
        open: projectPickerOpen,
        initialPath: activeProject?.path,
        disabled: selectingProject,
        onOpenChange: setProjectPickerOpen,
        onSelect: handleSelectProjectPath,
      }}
      skills={{
        dialog: ui.skillsDialog,
        onDialogChange: ui.setSkillsDialog,
        onSaved: handleSkillsSaved,
      }}
      bot={{
        newBotOpen,
        newBotPending,
        newBotError,
        onCancelNewBot: closeNewBotDialog,
        onCreateBot: handleCreateBot,
        settings: botSettings,
        onCloseSettings: closeBotSettings,
        onSettingsChanged: handleBotChanged,
        onDeleteBot: handleDeleteBot,
      }}
      share={{
        open: ui.shareDialogOpen,
        sessionId: agentManager.currentSessionId,
        title: sessionTitle(agentManager.currentTitle),
        onOpenChange: ui.setShareDialogOpen,
      }}
      toast={{ toasts, onDismiss: dismissToast, onClick: handleToastClick }}
    />
    </>
  )
}

function App() {
  if (isNativeMobileEntry()) return <MobileServerConnectPage />

  const shareId = resolveShareRouteId(window.location.pathname)
  if (shareId) {
    return (
      <Suspense fallback={<div className="flex h-screen items-center justify-center bg-background text-sm text-muted-foreground">{t('loadingChatWorkspace')}</div>}>
        <SharedConversationPage shareId={shareId} />
      </Suspense>
    )
  }
  return <MainApp />
}

export default App
