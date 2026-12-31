import { useCallback, useEffect } from 'react'
import { showAlert } from '@/components/ui/confirm-dialog'
import type { AgentManager } from '@/hooks/useAgentManager'
import type { useCrossTabSync } from '@/hooks/useCrossTabSync'
import { useMobileSidebar } from '@/hooks/useMobileSidebar'
import { useProjectExternalOpen } from '@/hooks/useProjectExternalOpen'
import { t } from '@/lib/i18n'
import { logger } from '@/lib/logger'
import type { ProjectInfo, SkillsScope } from '@/lib/types'
import { useUIStore } from '@/stores/ui-store'
import type { AppCoreState } from './useAppCoreRuntime'
import type { AppSessionController } from './useAppSessionController'
import type { AppWorkspaceServices } from './useAppWorkspaceServices'

type UseAppNavigationShellOptions = {
  core: AppCoreState
  crossTab: ReturnType<typeof useCrossTabSync>
  session: AppSessionController
}

/**
 * 响应工作台快捷动作、项目外部打开、移动端侧栏抽屉与技能保存回调。
 */
export function useAppNavigationShell({
  core,
  crossTab,
  session,
}: UseAppNavigationShellOptions) {
  const { activeProjectRef, projectState, ui } = core
  const { projects, setActiveProject, setProjects } = projectState
  const { setSkillsDialog } = ui
  const {
    workbenchActionRequest,
    botWorkspace,
    emptyState,
    loadSessionWithTransition,
    openGlobalSkills,
    openMcp,
    openAgents,
    openScheduledTasks,
  } = session
  const { botShell } = botWorkspace
  const {
    startNewDefaultSession,
    startNewExplicitGlobalSession,
    startNewProjectChatWithInspectorReset,
  } = emptyState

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

  const externalOpen = useProjectExternalOpen()

  const mobileSidebar = useMobileSidebar({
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
  }, [activeProjectRef, crossTab, setActiveProject, setProjects, ui])

  return {
    openProjectSkills,
    externalOpen,
    mobileSidebar,
    handleSkillsSaved,
  }
}

export type AppNavigationShell = ReturnType<typeof useAppNavigationShell>

type BuildSidebarViewPropsOptions = {
  core: AppCoreState
  agentManager: AgentManager
  workspace: AppWorkspaceServices
  session: AppSessionController
  navigation: AppNavigationShell
  handleSidebarWidthChange: (width: number) => void
}

/**
 * 组装桌面与移动端侧栏共享数据源及各自交互回调。
 */
export function buildSidebarViewProps({
  core,
  agentManager,
  workspace,
  session,
  navigation,
  handleSidebarWidthChange,
}: BuildSidebarViewPropsOptions) {
  const {
    remoteClient,
    mobileShell,
    mobileServerUrl,
    mobileServerAlias,
    openServerPicker,
    projectState,
    currentSessionHoverInfo,
    pagination,
  } = core
  const { openProjectSkills, externalOpen, mobileSidebar } = navigation
  const { botWorkspace, modelActions, sessionActions } = session

  const sidebarBaseProps = {
    botShell: botWorkspace.botShell,
    projects: projectState.projects,
    activeProject: projectState.activeProject,
    currentSessionId: agentManager.currentSessionId,
    loadingSessionId: agentManager.loadingSessionId,
    globalSessions: pagination.globalSessions,
    pinnedSessions: pagination.pinnedSessions,
    pinnedHasMore: pagination.pinnedHasMore,
    pinnedLoading: pagination.pinnedLoading,
    sessionsForProject: pagination.sessionsForProject,
    projectTimelineSessions: pagination.projectTimelineSessions,
    projectTimelineHasMore: pagination.projectTimelineHasMore,
    projectTimelineLoading: pagination.projectTimelineLoading,
    projectTimelineAppending: pagination.projectTimelineAppending,
    globalHasMore: pagination.globalHasMore,
    globalAppending: pagination.globalAppending,
    onLoadMoreGlobal: pagination.loadMoreGlobal,
    onLoadMorePinned: pagination.loadMorePinned,
    projectHasMore: pagination.projectHasMore,
    projectLoading: pagination.projectLoading,
    projectAppending: pagination.projectAppending,
    projectLoaded: pagination.projectLoaded,
    onLoadMoreProject: pagination.loadMoreProject,
    onLoadMoreProjectTimeline: pagination.loadMoreProjectTimeline,
    sessionTaskStatus: session.sessionTaskStatus,
    completedSessionIds: session.completedSessionIds,
    selectingProject: projectState.selectingProject,
    onToggleProjectExpanded: projectState.toggleProjectExpanded,
    onToggleAllProjectsExpanded: projectState.toggleAllProjectsExpanded,
    onReorderProjects: projectState.reorderProjects,
    onDeleteProject: session.deleteProjectInline,
    onTogglePinSession: sessionActions.togglePinSession,
    onDeleteSession: sessionActions.archiveSession,
    currentServerUrl: mobileServerUrl,
    currentServerAlias: mobileServerAlias,
    updateAvailable: workspace.updateCheck.result.updateAvailable,
    updateChecking: workspace.updateCheck.result.status === 'checking',
    latestVersion: workspace.updateCheck.result.latestVersion,
    currentVersion: workspace.updateCheck.result.currentVersion,
    updateAction: workspace.updateCheck.action,
    currentSessionHoverInfo,
  }

  const desktopSidebarActions = {
    onSelectProjectDirectory: remoteClient ? undefined : projectState.selectProjectDirectory,
    onOpenGlobalSkills: session.openGlobalSkills,
    onOpenMcp: session.openMcp,
    onOpenAgents: session.openAgents,
    onOpenScheduledTasks: session.openScheduledTasks,
    onOpenProjectSkills: openProjectSkills,
    onOpenProjectInExplorer: remoteClient ? undefined : externalOpen.openProjectInExplorerWithFeedback,
    onLoadSession: session.handleDesktopSidebarLoadSession,
    onOpenSettings: modelActions.openDefaultOptionsSettings,
    onOpenServer: mobileShell ? openServerPicker : undefined,
    onOpenUpdate: modelActions.openAboutSettings,
    onConfirmUpdate: () => {
      void workspace.updateCheck.startUpdate({
        onDismiss: workspace.updateCheck.dismissUpdate,
        onOpenDetails: modelActions.openAboutSettings,
        onClearError: workspace.updateCheck.clearUpdateError,
      })
    },
    onWidthChange: handleSidebarWidthChange,
  }

  const mobileSidebarActions = {
    botShell: {
      ...botWorkspace.botShell,
      onSelect: (bot: Parameters<typeof botWorkspace.botShell.onSelect>[0]) => {
        mobileSidebar.closeMobileSidebar()
        botWorkspace.botShell.onSelect(bot)
      },
      onOpenSettings: (bot: Parameters<typeof botWorkspace.botShell.onOpenSettings>[0]) => {
        mobileSidebar.closeMobileSidebar()
        botWorkspace.botShell.onOpenSettings(bot)
      },
      onStartNew: () => {
        mobileSidebar.closeMobileSidebar()
        botWorkspace.botShell.onStartNew()
      },
    },
    onSelectProjectDirectory: remoteClient ? undefined : () => {
      mobileSidebar.closeMobileSidebar()
      projectState.selectProjectDirectory()
    },
    onOpenGlobalSkills: mobileSidebar.openGlobalSkillsFromSidebar,
    onOpenMcp: mobileSidebar.openMcpFromSidebar,
    onOpenAgents: mobileSidebar.openAgentsFromSidebar,
    onOpenScheduledTasks: mobileSidebar.openScheduledTasksFromSidebar,
    onOpenProjectSkills: mobileSidebar.openProjectSkillsFromSidebar,
    onOpenProjectInExplorer: remoteClient ? undefined : (project: ProjectInfo) => {
      mobileSidebar.closeMobileSidebar()
      void externalOpen.openProjectInExplorer(project).catch((error) => {
        logger.error('Failed to open project in explorer:', error)
        void showAlert(error instanceof Error ? error.message : t('openInExplorerFailed'))
      })
    },
    onLoadSession: mobileSidebar.loadSessionFromSidebar,
    onOpenSettings: () => {
      mobileSidebar.closeMobileSidebar()
      modelActions.openDefaultOptionsSettings()
    },
    onOpenServer: mobileShell ? () => {
      mobileSidebar.closeMobileSidebar()
      openServerPicker()
    } : undefined,
    onOpenUpdate: () => {
      mobileSidebar.closeMobileSidebar()
      modelActions.openAboutSettings()
    },
    onConfirmUpdate: () => {
      mobileSidebar.closeMobileSidebar()
      void workspace.updateCheck.startUpdate({
        onDismiss: workspace.updateCheck.dismissUpdate,
        onOpenDetails: modelActions.openAboutSettings,
        onClearError: workspace.updateCheck.clearUpdateError,
      })
    },
  }

  return {
    sidebarBaseProps,
    desktopSidebarActions,
    mobileSidebarActions,
  }
}
