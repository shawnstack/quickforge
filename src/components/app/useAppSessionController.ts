import { useCallback, useEffect, useMemo, type MutableRefObject } from 'react'
import { showAlert } from '@/components/ui/confirm-dialog'
import { useAgentAccessActions } from '@/hooks/useAgentAccessActions'
import { useAgentApprovalActions } from '@/hooks/useAgentApprovalActions'
import type { AgentManager } from '@/hooks/useAgentManager'
import { useAppGitMenu } from '@/hooks/useAppGit'
import { useAppTerminal } from '@/hooks/useAppTerminal'
import { useBotWorkspace } from '@/hooks/useBotWorkspace'
import { useChatActions } from '@/hooks/useChatActions'
import type { useCrossTabSync } from '@/hooks/useCrossTabSync'
import { useDeletedProjectRecovery } from '@/hooks/useDeletedProjectRecovery'
import { useDesktopTitlebarMenu } from '@/hooks/useDesktopTitlebarMenu'
import { useModelActions } from '@/hooks/useModelActions'
import { useNewChatEmptyState } from '@/hooks/useNewChatEmptyState'
import { useProjectActions } from '@/hooks/useProjectActions'
import { useSessionActions } from '@/hooks/useSessionActions'
import { useVisibleRuntimeStatuses } from '@/hooks/useVisibleRuntimeStatuses'
import type { ChatCapabilities } from '@/lib/chat-capabilities'
import { t } from '@/lib/i18n'
import { logger } from '@/lib/logger'
import { openSessionFromSettings } from '@/lib/open-session-from-settings'
import type { ProjectInfo, QuickForgeSessionMetadata } from '@/lib/types'
import { useUIStore } from '@/stores/ui-store'
import type { AppCoreState } from './useAppCoreRuntime'

type UseAppSessionControllerOptions = {
  core: AppCoreState
  crossTab: ReturnType<typeof useCrossTabSync>
  agentManager: AgentManager
  chatFileRequestIdRef: MutableRefObject<number>
  ready: boolean
  capabilities: ChatCapabilities
  currentToolProject: ProjectInfo | undefined
  scheduleSessionLoad: (sessionId: string, load: () => Promise<boolean>) => void
}

/**
 * 编排对话、项目、会话、模型设置、菜单与机器人工作区等用户交互动作。
 */
export function useAppSessionController({
  core,
  crossTab,
  agentManager,
  chatFileRequestIdRef,
  ready,
  capabilities,
  currentToolProject,
  scheduleSessionLoad,
}: UseAppSessionControllerOptions) {
  const {
    remoteClient,
    storageRef,
    activeModelRef,
    agentAccessModeRef,
    activeProjectRef,
    projectState,
    setAgentAccessMode,
    ui,
    needsModelSetup,
    setNeedsModelSetup,
    setRestoredDraft,
    terminalState,
    setCurrentSessionArtifactsState,
    gitState,
    storage,
    addToast,
    closeWorkspacePage,
    notifySessionsChanged,
    pagination,
  } = core
  const {
    activeProject,
    projects,
    switchActiveProject,
    selectProjectDirectory,
    createProjectInWorkspace,
    setActiveProject,
    setProjects,
    setExpandedProjectIds,
  } = projectState
  const { setArtifactPreviewOpen, setWorkspaceInspectorRequest, conversationMenuOpen, setConversationMenuOpen } = ui
  const { setPendingTerminalCommand, setTerminalDockOpen } = terminalState
  const { allLoadedSessions, globalSessions, refreshSessions, removeSession } = pagination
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

  const chatActions = useChatActions({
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
    capabilities,
    needsModelSetup,
    setNeedsModelSetup,
    switchActiveProject,
    closeWorkspacePage,
    setRestoredDraft,
  })

  const emptyState = useNewChatEmptyState({
    needsModelSetup,
    agent: agentManager.agent,
    agentRef,
    currentSessionIdRef,
    currentSessionId: agentManager.currentSessionId,
    chatScope: agentManager.chatScope,
    activeProject,
    startNewGlobalChat: chatActions.startNewGlobalChat,
    startNewProjectChat: chatActions.startNewProjectChat,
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
    currentToolProject,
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

  const approvalActions = useAgentApprovalActions(agentRef)

  const sessionActions = useSessionActions({
    storageRef,
    taskMapRef,
    currentSessionIdRef,
    agentRef,
    loadAgentSession,
    refreshSessions,
    removeSession,
    notifySessionsChanged,
    closeWorkspacePage,
    startNewGlobalChat: emptyState.startNewGlobalChatWithInspectorReset,
  })

  const { loadSession, renameSession, togglePinSession, archiveSession } = sessionActions
  const { invalidateTaskLauncher } = emptyState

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

  const modelActions = useModelActions({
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

  const { activateConfiguredModel, openAboutSettings } = modelActions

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

  const desktopTitlebarMenu = useDesktopTitlebarMenu({ openAboutSettings })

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
    const text = currentToolProject?.id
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
  }, [addToast, agentManager.currentSessionId, currentToolProject?.id])

  const showFirstUseGuide = Boolean(storage)
    && !ui.firstUseGuideDismissed
    && !emptyState.showNewChatEmptyState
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

  const botWorkspace = useBotWorkspace({
    needsModelSetup,
    currentSessionId: agentManager.currentSessionId,
    agent: agentManager.agent,
    completedSessionIds,
    startNewDefaultSession: emptyState.startNewDefaultSession,
  })

  return {
    chatActions,
    emptyState,
    deleteProjectInline,
    setAccessMode,
    approvalActions,
    sessionActions,
    loadSessionWithTransition,
    modelActions,
    closeSettingsPage,
    handleOpenSessionFromSettings,
    openSessionRequest,
    workbenchActionRequest,
    desktopTitlebarMenu,
    currentSessionPinned,
    completedSessionIds,
    handleDesktopSidebarLoadSession,
    sessionTaskStatus,
    handlePendingTerminalCommandHandled,
    handleDismissFirstUseGuide,
    handleCopyFirstGuidePrompt,
    showFirstUseGuide,
    handleToggleCurrentSessionPinned,
    handleRenameCurrentSession,
    handleShareCurrentSession,
    handleArchiveCurrentSession,
    openGlobalSkills,
    openMcp,
    openAgents,
    openScheduledTasks,
    botWorkspace,
  }
}

export type AppSessionController = ReturnType<typeof useAppSessionController>
