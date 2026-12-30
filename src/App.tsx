import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AppGitDialogs, AppOverlays } from '@/components/app/AppDialogs'
import { AppMain, LazyPanelFallback } from '@/components/app/AppMain'
import { DesktopTitlebarMenu } from '@/components/app/DesktopTitlebarMenu'
import { StartupErrorScreen } from '@/components/app/StartupErrorScreen'
import { StartupSplash } from '@/components/app/StartupScreens'
import { WindowToolbar } from '@/components/app/WindowToolbar'
import { useAppViewProps } from '@/components/app/app-view-props'
import { useAppAgentRuntime, useAppCoreState } from '@/components/app/useAppCoreRuntime'
import { buildSidebarViewProps, useAppNavigationShell } from '@/components/app/useAppNavigationShell'
import { useAppSessionController } from '@/components/app/useAppSessionController'
import { useAppWorkspaceServices } from '@/components/app/useAppWorkspaceServices'
import { TurnRollbackDialog } from '@/components/chat/FileRollbackDialog'
import { MobileServerConnectPage } from '@/components/mobile/MobileServerConnectPage'
import { PluginUiToasts } from '@/components/plugins/PluginSlot'
import { ChatSidebar } from '@/components/sidebar/ChatSidebar'
import {
  shouldHandleWorkspaceInspectorRequest,
  workspaceInspectorRuntimeScopeMatches,
} from '@/components/workspace/workspace-inspector-request'
import { readPersistedInspectorOpen } from '@/components/workspace/workspace-inspector-tabs'
import { sessionInspectorStateStore } from '@/components/workspace/inspector-state-client'
import type { WorkspaceInspectorOpenRequestInput, WorkspaceInspectorRuntimeScope } from '@/components/workspace/workspace-types'
import { useAppLoadingEffects, useAppLoadingTransitions } from '@/hooks/useAppLoadingTransitions'
import { useCrossTabSync } from '@/hooks/useCrossTabSync'
import { useMobileSidebarEdgeSwipe } from '@/hooks/useMobileSidebar'
import { useMobileViewport } from '@/hooks/useMobileViewport'
import { usePinnedSummaryModel } from '@/hooks/usePinnedSummaryModel'
import { useWorkbenchScreensaver } from '@/hooks/useWorkbenchScreensaver'
import { resolveShareRouteId } from '@/lib/app-route'
import { buildBackgroundTasks } from '@/lib/background-tasks-model'
import { resolveBotProcessTurnRange, type BotProcessOpenRequest } from '@/lib/bot-process-turn'
import { isBotProject } from '@/lib/bot-project'
import { BOT_CHAT_CAPABILITIES, QUICKFORGE_CHAT_CAPABILITIES } from '@/lib/chat-capabilities'
import type { GoalAction, GoalActionOptions } from '@/lib/goal'
import { t } from '@/lib/i18n'
import { isNativeMobileEntry } from '@/lib/mobile-server'
import { shouldSuspendPinnedSummary } from '@/lib/pinned-summary-drag'
import { syncSidebarModeToSession } from '@/lib/session-sidebar-mode'
import { invalidateSlashCatalog } from '@/lib/slash-catalog'
import { useToolDisplaySettings } from '@/lib/tool-display-settings'
import { cn } from '@/lib/utils'
import { useUIStore } from '@/stores/ui-store'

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
  const conversationHeaderRef = useRef<HTMLElement | null>(null)
  const currentToolProjectIdRef = useRef<string | undefined>(undefined)
  const chatFileRequestIdRef = useRef(0)
  const core = useAppCoreState()
  const {
    mobileShell,
    projectState,
    ui,
    needsModelSetup,
    setRestoredDraft,
    gitState,
    workspaceInspectorScopeRef,
    workspaceInspectorRequestIdRef,
    loadingState,
    addToast,
    pagination,
  } = core
  const { expandedProjectIds, loadProject } = projectState
  const { refreshSessions } = pagination
  const { setWorkspaceInspectorRequest } = ui
  const { titleGitStatus, titleGitRequestIdRef, titleGitAbortRef } = gitState

  const crossTab = useCrossTabSync({
    onSessionsChanged: () => { refreshSessions() },
    onProjectsChanged: () => { loadProject(); invalidateSlashCatalog() },
    onSettingsChanged: () => {
      refreshSessions()
      invalidateSlashCatalog()
    },
  })

  const { agentManager, handleContextUsageDisplayChange } = useAppAgentRuntime(core, crossTab)
  const workspaceInspectorProjectId = agentManager.currentToolProject?.id ?? 'global-workspace'
  const workspaceInspectorRuntimeScopeId = agentManager.currentRuntimeScopeId
  const workspaceInspectorScope = useMemo<WorkspaceInspectorRuntimeScope>(() => ({
    projectId: workspaceInspectorProjectId,
    runtimeScopeId: workspaceInspectorRuntimeScopeId,
  }), [workspaceInspectorProjectId, workspaceInspectorRuntimeScopeId])
  useLayoutEffect(() => {
    workspaceInspectorScopeRef.current = workspaceInspectorScope
  }, [workspaceInspectorScope, workspaceInspectorScopeRef])
  const isMobileViewport = useMobileViewport(mobileShell)
  const workspaceInspectorOpenScopeId = useUIStore((s) => s.workspaceInspectorOpenScopeId)
  const setWorkspaceInspectorOpenScopeId = useUIStore((s) => s.setWorkspaceInspectorOpenScopeId)
  const workspaceInspectorOpenTouchedScopeRef = useRef<string | null>(null)
  const [workspaceInspectorObservedScopeId, setWorkspaceInspectorObservedScopeId] = useState(workspaceInspectorRuntimeScopeId)
  if (workspaceInspectorObservedScopeId !== workspaceInspectorRuntimeScopeId) {
    setWorkspaceInspectorObservedScopeId(workspaceInspectorRuntimeScopeId)
    const persistedOpen = !isMobileViewport && agentManager.currentSessionId
      ? readPersistedInspectorOpen(workspaceInspectorProjectId, agentManager.currentSessionId) === true
      : false
    setWorkspaceInspectorOpenScopeId(persistedOpen ? workspaceInspectorRuntimeScopeId : null)
  }
  const workspaceInspectorOpen = workspaceInspectorOpenScopeId === workspaceInspectorRuntimeScopeId
  const workspaceInspectorOpenRef = useRef(workspaceInspectorOpen)
  useLayoutEffect(() => {
    workspaceInspectorOpenRef.current = workspaceInspectorOpen
  }, [workspaceInspectorOpen])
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

  const pinnedSummary = usePinnedSummaryModel({
    agent: agentManager.agent,
    currentSessionId: agentManager.currentSessionId,
  })
  const {
    messages: pinnedSummaryMessages,
    backgroundCommands: pinnedSummaryBackgroundCommands,
    goal: pinnedSummaryGoal,
    goalSessionId: pinnedSummaryGoalSessionId,
    invalidate: invalidatePinnedSummary,
  } = pinnedSummary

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

  const { loadSession: loadAgentSession, agentRef, currentSessionIdRef } = agentManager

  useEffect(() => {
    currentToolProjectIdRef.current = agentManager.currentToolProject?.id
    titleGitRequestIdRef.current += 1
    titleGitAbortRef.current?.abort()
    titleGitAbortRef.current = null
    chatFileRequestIdRef.current += 1
  }, [agentManager.currentRuntimeScopeId, agentManager.currentToolProject?.id, titleGitAbortRef, titleGitRequestIdRef])

  const { handleSessionInitialRenderReady, handleSessionInitialRenderError, scheduleSessionLoad } = useAppLoadingTransitions({
    ...loadingState,
    currentSessionIdRef,
    addToast,
  })

  const handleToastClick = useCallback(
    (sessionId: string) => {
      if (!sessionId) return
      scheduleSessionLoad(sessionId, () => loadAgentSession(sessionId))
    },
    [loadAgentSession, scheduleSessionLoad],
  )

  const consumeRestoredDraft = useCallback((id: number) => {
    setRestoredDraft((current) => current?.id === id ? undefined : current)
  }, [setRestoredDraft])

  const persistWorkspaceInspectorOpen = useCallback((projectId: string, open: boolean, runtimeScopeId = workspaceInspectorRuntimeScopeId) => {
    workspaceInspectorOpenTouchedScopeRef.current = runtimeScopeId
    const sessionId = currentSessionIdRef.current
    if (!sessionId) return
    sessionInspectorStateStore.patchState(projectId, sessionId, { open })
  }, [currentSessionIdRef, workspaceInspectorRuntimeScopeId])

  const handleSetWorkspaceInspectorOpenScopeId = useCallback((scopeId: string | null) => {
    setWorkspaceInspectorOpenScopeId(scopeId)
    persistWorkspaceInspectorOpen(workspaceInspectorProjectId, scopeId === workspaceInspectorRuntimeScopeId)
  }, [persistWorkspaceInspectorOpen, setWorkspaceInspectorOpenScopeId, workspaceInspectorProjectId, workspaceInspectorRuntimeScopeId])

  const requestWorkspaceInspector = useCallback((request: WorkspaceInspectorOpenRequestInput, scope = workspaceInspectorScope) => {
    if (!workspaceInspectorRuntimeScopeMatches(scope, workspaceInspectorScopeRef.current)) return false
    workspaceInspectorRequestIdRef.current += 1
    setWorkspaceInspectorRequest({ ...request, scope, id: workspaceInspectorRequestIdRef.current })
    setWorkspaceInspectorOpenScopeId(scope.runtimeScopeId)
    persistWorkspaceInspectorOpen(scope.projectId, true, scope.runtimeScopeId)
    return true
  }, [persistWorkspaceInspectorOpen, setWorkspaceInspectorOpenScopeId, setWorkspaceInspectorRequest, workspaceInspectorRequestIdRef, workspaceInspectorScope, workspaceInspectorScopeRef])

  const handleWorkspaceInspectorRequest = useCallback((id: number) => {
    setWorkspaceInspectorRequest((current) => {
      if (current?.id !== id) return current
      return shouldHandleWorkspaceInspectorRequest(current, workspaceInspectorScopeRef.current, undefined)
        ? undefined
        : current
    })
  }, [setWorkspaceInspectorRequest, workspaceInspectorScopeRef])

  const openBotProcess = useCallback((anchor: BotProcessOpenRequest) => {
    const messages = agentManager.agent?.state.messages ?? []
    const turnNumber = resolveBotProcessTurnRange(messages, anchor)?.turnNumber ?? 1
    requestWorkspaceInspector({
      projectId: workspaceInspectorProjectId,
      kind: 'bot-process',
      payload: { ...anchor, turnNumber },
    })
  }, [agentManager.agent, requestWorkspaceInspector, workspaceInspectorProjectId])

  const handlePinnedGoalAction = useCallback(async (action: GoalAction, objective?: string, options?: GoalActionOptions) => {
    const agent = agentRef.current
    if (!agent || typeof agent.updateGoal !== 'function' || agent.sessionId !== pinnedSummaryGoalSessionId || agent.state.goal?.id !== pinnedSummaryGoal?.id || agent.state.goal?.sessionId !== pinnedSummaryGoalSessionId) throw new Error(t('goalUnavailable'))
    await agent.updateGoal(action, objective, options)
    invalidatePinnedSummary()
  }, [agentRef, invalidatePinnedSummary, pinnedSummaryGoal?.id, pinnedSummaryGoalSessionId])

  const workspace = useAppWorkspaceServices({
    core,
    agentManager,
    currentToolProjectIdRef,
    chatFileRequestIdRef,
    workspaceInspectorRuntimeScopeId,
    requestWorkspaceInspector,
    pinnedSummaryGoal,
    pinnedSummaryGoalSessionId,
    invalidatePinnedSummary,
    handlePinnedGoalAction,
  })

  const botMode = useUIStore((s) => s.botMode)
  useWorkbenchScreensaver()
  const chatCapabilities = botMode || isBotProject(agentManager.currentToolProject)
    ? BOT_CHAT_CAPABILITIES
    : QUICKFORGE_CHAT_CAPABILITIES

  const handleWorkspaceInspectorOpenChange = useCallback((open: boolean) => {
    setWorkspaceInspectorOpenScopeId(open ? workspaceInspectorRuntimeScopeId : null)
    persistWorkspaceInspectorOpen(workspaceInspectorProjectId, open)
  }, [persistWorkspaceInspectorOpen, setWorkspaceInspectorOpenScopeId, workspaceInspectorProjectId, workspaceInspectorRuntimeScopeId])

  // 切入真实会话时从服务端 SQLite 同步右侧面板展开态与标签页；离开前先 flush 挂起写入。
  useEffect(() => {
    const sessionId = agentManager.currentSessionId
    if (!sessionId) return undefined
    let active = true
    const scopeId = workspaceInspectorRuntimeScopeId
    const projectId = workspaceInspectorProjectId
    if (workspaceInspectorOpenTouchedScopeRef.current === scopeId && workspaceInspectorOpenRef.current) {
      sessionInspectorStateStore.patchState(projectId, sessionId, { open: true })
    }
    void sessionInspectorStateStore.hydrateSession(projectId, sessionId).then((remote) => {
      if (!active || !remote || isMobileViewport || workspaceInspectorScopeRef.current.runtimeScopeId !== scopeId || workspaceInspectorOpenTouchedScopeRef.current === scopeId) return
      setWorkspaceInspectorOpenScopeId(remote.open ? scopeId : null)
    })
    return () => { active = false; void sessionInspectorStateStore.flushSession(sessionId, true) }
  }, [agentManager.currentSessionId, isMobileViewport, setWorkspaceInspectorOpenScopeId, workspaceInspectorProjectId, workspaceInspectorRuntimeScopeId, workspaceInspectorScopeRef])

  const session = useAppSessionController({
    core,
    crossTab,
    agentManager,
    chatFileRequestIdRef,
    ready: workspace.ready,
    capabilities: chatCapabilities,
    currentToolProject: agentManager.currentToolProject,
    scheduleSessionLoad,
  })

  const { openSessionRequest, handleOpenSessionFromSettings, botWorkspace: { botShell } } = session

  useEffect(() => {
    const request = openSessionRequest
    if (!request) return
    handleOpenSessionFromSettings(request.sessionId, {
      skipMetadataPrecheck: request.skipMetadataPrecheck === true,
    })
    syncSidebarModeToSession(request.sessionId, botShell.bots, useUIStore)
    useUIStore.getState().clearOpenSessionRequest()
  }, [openSessionRequest, handleOpenSessionFromSettings, botShell.bots])

  const navigation = useAppNavigationShell({ core, crossTab, session })

  useMobileSidebarEdgeSwipe(isMobileViewport && !ui.settingsDialogOpen && !workspaceInspectorOpen)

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

  const {
    windowToolbarProps,
    appMainProps,
    workspaceInspectorProps,
    gitDialogsProps,
    overlayProps,
  } = useAppViewProps({
    core,
    agentManager,
    workspace,
    session,
    navigation,
    pinnedSummary,
    workspaceInspectorProjectId,
    workspaceInspectorRuntimeScopeId,
    workspaceInspectorOpen,
    setWorkspaceInspectorOpenScopeId: handleSetWorkspaceInspectorOpenScopeId,
    handleWorkspaceInspectorOpenChange,
    requestWorkspaceInspector,
    handleWorkspaceInspectorRequest,
    canSuspendPinnedSummaryOnInspectorOpen,
    pinnedSummarySuspended,
    handlePinnedGoalAction,
    handleContextUsageDisplayChange,
    handleSessionInitialRenderReady,
    handleSessionInitialRenderError,
    handleToastClick,
    consumeRestoredDraft,
    openBotProcess,
    sidebarWidth,
    botMode,
    chatCapabilities,
    showConversationTrace,
    conversationView,
    setConversationView,
    headerProject,
    headerGitRepository,
    headerGitBranch,
    headerGitDirtyCount,
    emptyStateProject,
    emptyStateBranch,
    isMobileViewport,
  })

  if (workspace.startupError) {
    return <StartupErrorScreen startupError={workspace.startupError} onRetry={workspace.retryBootstrap} />
  }

  if (!workspace.startupReady) {
    return <StartupSplash />
  }

  const { sidebarBaseProps, desktopSidebarActions, mobileSidebarActions } = buildSidebarViewProps({
    core,
    agentManager,
    workspace,
    session,
    navigation,
    handleSidebarWidthChange,
  })

  const sidebarCommonProps = {
    ...sidebarBaseProps,
    expandedProjectIds,
  }

  const {
    startNewDefaultSession,
    startNewExplicitGlobalSession,
    startNewProjectChatWithInspectorReset,
  } = session.emptyState
  const {
    closeMobileSidebar,
    mobileSidebarDrawerRef,
    startNewDefaultSessionFromSidebar,
    startNewExplicitGlobalSessionFromSidebar,
    startNewProjectChatFromSidebar,
  } = navigation.mobileSidebar
  const {
    desktopTitlebarMenuOpen,
    setDesktopTitlebarMenuOpen,
    openDesktopAbout,
    openDesktopUpdatePage,
    exitDesktopApp,
  } = session.desktopTitlebarMenu
  const {
    fileRollbackTarget,
    closeFileRollback,
    completeFileRollback,
    rollbackTurnFromArtifactCard,
    handleStopBackgroundTask,
    handleOpenBackgroundTaskLog,
  } = workspace

  return (
    <>
    <DesktopTitlebarMenu
      menuOpen={desktopTitlebarMenuOpen}
      onToggleMenu={() => setDesktopTitlebarMenuOpen((open) => !open)}
      onOpenAbout={openDesktopAbout}
      onOpenUpdate={openDesktopUpdatePage}
      onExit={exitDesktopApp}
    />
    {!ui.settingsDialogOpen && !isMobileViewport && (
      <WindowToolbar
        {...windowToolbarProps}
        conversationHeaderRef={conversationHeaderRef}
        onGoalAction={handlePinnedGoalAction}
      />
    )}
    {ui.settingsDialogOpen ? (
      <Suspense fallback={<LazyPanelFallback />}>
        <SettingsWorkspacePage
          initialTab={ui.settingsInitialTab}
          customProvider={ui.settingsCustomProvider}
          needsModelSetup={needsModelSetup}
          onBack={session.closeSettingsPage}
        />
      </Suspense>
    ) : null}
    <div
      className={cn(
        'quickforge-mobile-app-shell flex h-screen min-h-0 supports-[height:100dvh]:h-dvh bg-[var(--quickforge-sidebar-bg)] text-foreground',
        ui.settingsDialogOpen && 'hidden',
      )}
      aria-hidden={ui.settingsDialogOpen || undefined}
    >
      <PluginUiToasts />
      <ChatSidebar
        {...sidebarCommonProps}
        {...desktopSidebarActions}
        onStartNewProjectChat={startNewProjectChatWithInspectorReset}
        onStartNewDefaultChat={startNewDefaultSession}
        onStartNewGlobalChat={startNewExplicitGlobalSession}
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
            className="quickforge-mobile-drawer-backdrop absolute inset-0"
            onClick={closeMobileSidebar}
            aria-label={t('toggleSidebar')}
          />
          <div className="quickforge-mobile-drawer-panel absolute">
            <ChatSidebar
              variant="mobile"
              {...sidebarCommonProps}
              {...mobileSidebarActions}
              onStartNewProjectChat={startNewProjectChatFromSidebar}
              onStartNewDefaultChat={startNewDefaultSessionFromSidebar}
              onStartNewGlobalChat={startNewExplicitGlobalSessionFromSidebar}
            />
          </div>
        </div>
      ) : null}

      <AppMain
        {...appMainProps}
        conversationHeaderRef={conversationHeaderRef}
        rollbackTurnFromArtifactCard={rollbackTurnFromArtifactCard}
      />
      {agentManager.currentToolProject?.id || agentManager.currentSessionId || workspaceInspectorOpen ? (
        <>
          {workspaceInspectorOpen ? <div aria-hidden="true" className="hidden w-px shrink-0 bg-[color-mix(in_oklab,var(--border)_60%,transparent)] lg:block" /> : null}
          <Suspense fallback={<LazyOverlayFallback />}>
            <WorkspaceInspector
              {...workspaceInspectorProps}
              key={`${workspaceInspectorProjectId}:${workspaceInspectorRuntimeScopeId}`}
              runtimeScopeId={workspaceInspectorRuntimeScopeId}
              sideChatEnabled={Boolean(agentManager.currentSessionId) && !needsModelSetup}
              backgroundTasks={backgroundTasks}
              onStopBackgroundTask={handleStopBackgroundTask}
              onOpenBackgroundTaskLog={handleOpenBackgroundTaskLog}
            />
          </Suspense>
        </>
      ) : null}
      <AppGitDialogs git={gitDialogsProps} />
    </div>
    {fileRollbackTarget && fileRollbackTarget.agent === agentManager.agent
      && fileRollbackTarget.sessionId === agentManager.currentSessionId
      && fileRollbackTarget.projectId === agentManager.currentToolProject?.id ? (
        <TurnRollbackDialog client={fileRollbackTarget.agent} turnIds={fileRollbackTarget.turnIds} onClose={closeFileRollback} onCompleted={completeFileRollback} />
      ) : null}
    {!loadingState.startupSplashExited ? <StartupSplash exiting /> : null}
    <AppOverlays {...overlayProps} />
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
