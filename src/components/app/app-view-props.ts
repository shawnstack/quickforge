import type { ComponentProps } from 'react'
import type { AppGitDialogs, AppOverlays } from '@/components/app/AppDialogs'
import type { AppMain } from '@/components/app/AppMain'
import type { WindowToolbar } from '@/components/app/WindowToolbar'
import type { WorkspaceInspector } from '@/components/workspace/WorkspaceInspector'
import type { WorkspaceInspectorOpenRequestInput, WorkspaceInspectorRuntimeScope } from '@/components/workspace/workspace-types'
import type { AgentManager } from '@/hooks/useAgentManager'
import type { usePinnedSummaryModel } from '@/hooks/usePinnedSummaryModel'
import type { ChatCapabilities } from '@/lib/chat-capabilities'
import { isBotProject } from '@/lib/bot-project'
import { buildBotProcessAnchor } from '@/lib/bot-process-turn'
import type { GoalAction, GoalActionOptions } from '@/lib/goal'
import type { ProjectInfo } from '@/lib/types'
import { sessionTitle } from '@/lib/types'
import type { AppCoreState } from './useAppCoreRuntime'
import type { AppNavigationShell } from './useAppNavigationShell'
import type { AppSessionController } from './useAppSessionController'
import type { AppWorkspaceServices } from './useAppWorkspaceServices'

type BuildAppViewPropsOptions = {
  core: AppCoreState
  agentManager: AgentManager
  workspace: AppWorkspaceServices
  session: AppSessionController
  navigation: AppNavigationShell
  pinnedSummary: ReturnType<typeof usePinnedSummaryModel>
  workspaceInspectorProjectId: string
  workspaceInspectorRuntimeScopeId: string
  workspaceInspectorOpen: boolean
  setWorkspaceInspectorOpenScopeId: (scopeId: string | null) => void
  handleWorkspaceInspectorOpenChange: (open: boolean) => void
  requestWorkspaceInspector: (
    request: WorkspaceInspectorOpenRequestInput,
    scope?: WorkspaceInspectorRuntimeScope,
  ) => boolean
  handleWorkspaceInspectorRequest: (id: number) => void
  canSuspendPinnedSummaryOnInspectorOpen: boolean
  pinnedSummarySuspended: boolean
  handlePinnedGoalAction: (action: GoalAction, objective?: string, options?: GoalActionOptions) => Promise<void>
  handleContextUsageDisplayChange: ComponentProps<typeof AppMain>['handleContextUsageDisplayChange']
  handleSessionInitialRenderReady: ComponentProps<typeof AppMain>['handleSessionInitialRenderReady']
  handleSessionInitialRenderError: ComponentProps<typeof AppMain>['handleSessionInitialRenderError']
  handleToastClick: (sessionId: string) => void
  consumeRestoredDraft: (id: number) => void
  openBotProcess: ComponentProps<typeof AppMain>['openBotProcess']
  sidebarWidth: number
  botMode: boolean
  chatCapabilities: ChatCapabilities
  showConversationTrace: boolean
  conversationView: 'chat' | 'trace'
  setConversationView: (view: 'chat' | 'trace') => void
  headerProject: ProjectInfo | undefined
  headerGitRepository: boolean
  headerGitBranch: string | undefined
  headerGitDirtyCount: number
  emptyStateProject: ProjectInfo | undefined
  emptyStateBranch: string | undefined
  isMobileViewport: boolean
}

/**
 * 将主应用各子域的状态与回调装配为工具栏、主视图、工作区检查器与弹层所需的 props 集合。
 */
export function useAppViewProps(options: BuildAppViewPropsOptions) {
  const {
    core,
    agentManager,
    workspace,
    session,
    navigation,
    pinnedSummary,
    workspaceInspectorProjectId,
    workspaceInspectorRuntimeScopeId,
    workspaceInspectorOpen,
    setWorkspaceInspectorOpenScopeId,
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
  } = options

  const {
    remoteClient,
    mobileShell,
    projectState,
    agentAccessMode,
    ui,
    needsModelSetup,
    restoredDraft,
    terminalState,
    workspaceInspectorFullscreen,
    setWorkspaceInspectorFullscreen,
    currentSessionArtifactsState,
    setCurrentSessionArtifactsState,
    gitState,
    loadingState,
    toasts,
    dismissToast,
    clearToasts,
  } = core

  const { externalOpen, handleSkillsSaved } = navigation
  const { botWorkspace, emptyState, chatActions, approvalActions, modelActions } = session

  const hideFileChanges = botMode || isBotProject(agentManager.currentToolProject)

  const windowToolbarProps: Omit<ComponentProps<typeof WindowToolbar>, 'onGoalAction' | 'conversationHeaderRef'> = {
    fullscreen: workspaceInspectorFullscreen,
    remoteClient,
    mobileShell,
    workspaceInspectorOpen,
    workspaceInspectorRuntimeScopeId,
    workspaceInspectorProjectId,
    needsModelSetup,
    terminalDockOpen: terminalState.terminalDockOpen,
    gitToolsExpanded: gitState.gitToolsExpanded,
    pinnedSummarySuspended,
    canSuspendPinnedSummaryOnInspectorOpen,
    currentToolProject: agentManager.currentToolProject,
    currentAgentSessionId: agentManager.agent?.sessionId,
    titleGitStatus: hideFileChanges ? undefined : gitState.titleGitStatus,
    botSummary: botWorkspace.activeBot?.sessionId && botWorkspace.activeBot.sessionId === agentManager.agent?.sessionId
      ? {
        bot: botWorkspace.activeBot,
        managedProjects: (botWorkspace.activeBot.managedProjectIds ?? [])
          .map((projectId) => projectState.projects.find((project) => project.id === projectId))
          .filter((project): project is ProjectInfo => Boolean(project)),
        state: agentManager.agent.state,
        snapshot: pinnedSummary.botMessages,
        openSettings: botWorkspace.openBotSettings,
        showChat: () => setConversationView('chat'),
        openProcess: () => {
          if (!openBotProcess) return
          const messages = agentManager.agent?.state.messages ?? []
          let anchorIndex = -1
          for (let index = messages.length - 1; index >= 0; index -= 1) {
            if (messages[index].role === 'user' || messages[index].role === 'user-with-attachments') {
              anchorIndex = index
              break
            }
          }
          if (anchorIndex < 0) return
          const userMessage = messages[anchorIndex]
          const userCount = messages.slice(0, anchorIndex + 1).filter((message) => message.role === 'user' || message.role === 'user-with-attachments').length
          openBotProcess(buildBotProcessAnchor(
            userCount > 0 ? `u:${userCount - 1}` : 'leading',
            anchorIndex,
            userMessage,
          ))
        },
      }
      : undefined,
    pinnedSummaryTodos: pinnedSummary.todos,
    pinnedSummarySubagentRuns: pinnedSummary.subagentRuns,
    pinnedSummaryRunningSubagentRuns: pinnedSummary.runningSubagentRuns,
    pinnedSummaryBackgroundCommands: pinnedSummary.backgroundCommands,
    pinnedSummaryGoal: pinnedSummary.goal,
    pinnedSummaryGoalSessionId: pinnedSummary.goalSessionId,
    onCheckout: workspace.handleCheckoutTitleBranch,
    onBranchCreated: workspace.handleBranchCreated,
    onSetGitToolsExpanded: gitState.setGitToolsExpanded,
    onSetGitCommitDialogOpen: gitState.setGitCommitDialogOpen,
    onSetGitGraphOpen: (open: boolean) => {
      if (open) gitState.setGitWorkbenchTab('log')
      gitState.setGitGraphOpen(open)
    },
    onOpenSubagentRun: workspace.openSubagentRun,
    onOpenWorkspaceGitChanges: workspace.openWorkspaceGitChanges,
    onOpenProjectInExplorerWithFeedback: externalOpen.openProjectInExplorerWithFeedback,
    onOpenProjectInVSCodeWithFeedback: externalOpen.openProjectInVSCodeWithFeedback,
    onOpenProjectInIDEAWithFeedback: externalOpen.openProjectInIDEAWithFeedback,
    onSetTerminalDockOpen: terminalState.setTerminalDockOpen,
    onSetArtifactPreviewOpen: ui.setArtifactPreviewOpen,
    onSetWorkspaceInspectorOpenScopeId: setWorkspaceInspectorOpenScopeId,
    onRequestWorkspaceInspector: requestWorkspaceInspector,
    onOpenBotProcess: () => {
      if (!openBotProcess) return
      const messages = agentManager.agent?.state.messages ?? []
      let anchorIndex = -1
      for (let index = messages.length - 1; index >= 0; index -= 1) {
        if (messages[index].role === 'user' || messages[index].role === 'user-with-attachments') {
          anchorIndex = index
          break
        }
      }
      if (anchorIndex < 0) return
      const userCount = messages.slice(0, anchorIndex + 1).filter((message) => message.role === 'user' || message.role === 'user-with-attachments').length
      openBotProcess(buildBotProcessAnchor(
        userCount > 0 ? `u:${userCount - 1}` : 'leading',
        anchorIndex,
        messages[anchorIndex],
      ))
    },
  }

  const appMainProps: Omit<ComponentProps<typeof AppMain>, 'rollbackTurnFromArtifactCard' | 'conversationHeaderRef'> = {
    agentManager,
    headerProject,
    headerGitRepository,
    headerGitBranch,
    headerGitDirtyCount,
    mobileActivity: isMobileViewport ? {
      agent: agentManager.agent,
      todos: pinnedSummary.todos,
      files: !hideFileChanges && headerGitRepository ? gitState.titleGitStatus?.files : undefined,
      openChanges: !hideFileChanges && headerGitRepository ? (path) => {
        requestWorkspaceInspector({ projectId: workspaceInspectorProjectId, kind: 'review', view: 'changes', path })
      } : undefined,
    } : undefined,
    branchMenuOpen: gitState.branchMenuOpen,
    setBranchMenuOpen: gitState.setBranchMenuOpen,
    handleCheckoutTitleBranch: workspace.handleCheckoutTitleBranch,
    handleBranchCreated: workspace.handleBranchCreated,
    setGitGraphOpen: (open: boolean) => {
      if (open) gitState.setGitWorkbenchTab('log')
      gitState.setGitGraphOpen(open)
    },
    openWorkspaceGitChanges: workspace.openWorkspaceGitChanges,
    worktree: {
      activePath: workspace.activeWorktreePath,
      pendingRequest: workspace.pendingWorktreeRequest,
      onChangePendingRequest: workspace.handleChangePendingWorktreeRequest,
      onCreate: () => {
        gitState.setBranchMenuOpen(false)
        workspace.setWorktreeCreateDialogOpen(true)
      },
      onStartSession: workspace.handleStartWorktreeSession,
      onOpenSession: workspace.handleOpenWorktreeSession,
      onMerge: workspace.handleOpenWorktreeMerge,
      onChanged: () => { void workspace.refreshTitleGitStatus(true) },
      onDetach: workspace.handleDetachCurrentWorktree,
      onRecreate: workspace.handleRecreateCurrentWorktree,
    },
    conversationView,
    setConversationView,
    showConversationTrace,
    needsModelSetup,
    currentSessionPinned: session.currentSessionPinned,
    handleToggleCurrentSessionPinned: session.handleToggleCurrentSessionPinned,
    handleRenameCurrentSession: session.handleRenameCurrentSession,
    handleShareCurrentSession: session.handleShareCurrentSession,
    handleArchiveCurrentSession: session.handleArchiveCurrentSession,
    mobileShell,
    isMobileViewport,
    onStartNewChat: session.emptyState.startNewDefaultSession,
    visibleLoadingSessionId: loadingState.visibleLoadingSessionId,
    renderedLoadingSessionId: loadingState.renderedLoadingSessionId,
    openModelSettings: modelActions.openModelSettings,
    openModelSetupPreset: modelActions.openModelSetupPreset,
    chatCapabilities,
    botMode,
    composerMascotVisible: botWorkspace.composerMascotVisible,
    mascotPraiseCounter: botWorkspace.mascotPraiseCounter,
    mascotState: botWorkspace.mascotState,
    activeBot: botWorkspace.activeBot,
    openBotSettings: botWorkspace.openBotSettings,
    handleComposerSend: botWorkspace.handleComposerSend,
    openCustomModelSelector: modelActions.openCustomModelSelector,
    agentAccessMode,
    setAccessMode: session.setAccessMode,
    rollbackFromMessage: chatActions.rollbackFromMessage,
    rollbackForResend: chatActions.rollbackForResend,
    retryFromMessage: chatActions.retryFromMessage,
    copyAnswer: chatActions.copyAnswer,
    forkFromMessage: chatActions.forkFromMessage,
    handleApproveToolCall: approvalActions.handleApproveToolCall,
    handleRejectToolCall: approvalActions.handleRejectToolCall,
    handleAnswerAsk: approvalActions.handleAnswerAsk,
    openLocalFilePathFromChat: workspace.openLocalFilePathFromChat,
    openFilePreviewFromArtifactCard: workspace.openFilePreviewFromArtifactCard,
    rolledBackTurns: workspace.rolledBackTurns,
    reviewFileChangesFromArtifactCard: workspace.reviewFileChangesFromArtifactCard,
    openBotProcess,
    revealFileFromArtifactCard: workspace.revealFileFromArtifactCard,
    setCurrentSessionArtifactsState,
    openLivePresentedArtifacts: workspace.openLivePresentedArtifacts,
    handleContextUsageDisplayChange,
    handleSessionInitialRenderReady,
    handleSessionInitialRenderError,
    restoredDraft,
    consumeRestoredDraft,
    showNewChatEmptyState: emptyState.showNewChatEmptyState,
    newChatGreeting: emptyState.newChatGreeting,
    taskLauncherAgent: emptyState.taskLauncherAgent,
    invalidateTaskLauncher: emptyState.invalidateTaskLauncher,
    projects: projectState.projects,
    emptyStateProject,
    emptyStateBranch,
    titleGitStatus: gitState.titleGitStatus,
    handleSelectEmptyStateProject: emptyState.handleSelectEmptyStateProject,
    handleClearEmptyStateProject: emptyState.handleClearEmptyStateProject,
    handleSelectEmptyStateNewProject: emptyState.handleSelectEmptyStateNewProject,
    handleCreateEmptyStateProject: emptyState.handleCreateEmptyStateProject,
    remoteClient,
    defaultWorkspace: projectState.defaultWorkspace,
    showFirstUseGuide: session.showFirstUseGuide,
    selectProjectDirectory: projectState.selectProjectDirectory,
    handleFillFirstGuidePrompt: session.handleFillFirstGuidePrompt,
    handleDismissFirstUseGuide: session.handleDismissFirstUseGuide,
    terminalDockOpen: terminalState.terminalDockOpen,
    pendingTerminalCommand: terminalState.pendingTerminalCommand,
    handlePendingTerminalCommandHandled: session.handlePendingTerminalCommandHandled,
    setTerminalDockOpen: terminalState.setTerminalDockOpen,
  }

  const workspaceInspectorProps: Omit<
    ComponentProps<typeof WorkspaceInspector>,
    'runtimeScopeId' | 'sideChatEnabled' | 'backgroundTasks' | 'onStopBackgroundTask' | 'onOpenBackgroundTaskLog'
  > = {
    goalBinding: pinnedSummary.goal
      ? {
          goal: pinnedSummary.goal,
          sessionId: pinnedSummary.goalSessionId,
          onAction: handlePinnedGoalAction,
          onSave: workspace.handleGoalSave,
        }
      : undefined,
    project: agentManager.currentToolProject,
    worktreePath: workspace.activeWorktreePath,
    sessionId: agentManager.currentSessionId,
    sessionTitle: sessionTitle(agentManager.currentTitle),
    botProcessAgent: agentManager.agent,
    open: workspaceInspectorOpen,
    onOpenChange: handleWorkspaceInspectorOpenChange,
    onOpenCommitPush: () => gitState.setGitCommitDialogOpen(true),
    onOpenGitWorkbench: () => {
      gitState.setGitWorkbenchTab('local')
      gitState.setGitGraphOpen(true)
    },
    onOpenProjectInExplorer: remoteClient ? undefined : externalOpen.openProjectInExplorerWithFeedback,
    onOpenProjectInVSCode: remoteClient ? undefined : externalOpen.openProjectInVSCodeWithFeedback,
    onOpenProjectInIDEA: remoteClient ? undefined : externalOpen.openProjectInIDEAWithFeedback,
    onPreviewArtifact: workspace.openArtifactPreview,
    request: ui.workspaceInspectorRequest,
    onRequestHandled: handleWorkspaceInspectorRequest,
    artifacts: agentManager.currentToolProject
      && currentSessionArtifactsState.projectId === agentManager.currentToolProject.id
      && currentSessionArtifactsState.sessionId === agentManager.currentSessionId
      ? currentSessionArtifactsState.artifacts
      : [],
    globalTerminalOpen: remoteClient ? false : terminalState.terminalDockOpen,
    onShowGlobalTerminal: remoteClient ? undefined : () => {
      ui.setArtifactPreviewOpen(false)
      terminalState.setTerminalDockOpen(true)
    },
    sideChatAgent: workspace.sideChatAgent,
    sideChatInputMemory: workspace.sideChatInputMemory,
    sideChatRevision: workspace.sideChatRevision,
    onClearSideChat: workspace.clearSideChat,
    onFullscreenChange: setWorkspaceInspectorFullscreen,
    conversationMinWidth: 440,
    leftSidebarWidth: sidebarWidth,
    isMobileViewport,
    hideFileChanges,
  }

  const gitDialogsProps: ComponentProps<typeof AppGitDialogs>['git'] = {
    graphOpen: gitState.gitGraphOpen,
    onGraphOpenChange: gitState.setGitGraphOpen,
    workbenchTab: gitState.gitWorkbenchTab,
    commitOpen: gitState.gitCommitDialogOpen,
    onCommitOpenChange: gitState.setGitCommitDialogOpen,
    project: agentManager.currentToolProject,
    worktreePath: workspace.activeWorktreePath,
    status: gitState.titleGitStatus,
    onStatusChange: gitState.setTitleGitStatus,
    onCheckout: workspace.handleCheckoutTitleBranch,
    onRefreshStatus: workspace.refreshTitleGitStatus,
    onCompleted: workspace.handleGitOperationCompleted,
    worktreeCreateOpen: workspace.worktreeCreateDialogOpen,
    onWorktreeCreateOpenChange: workspace.setWorktreeCreateDialogOpen,
    onWorktreeCreated: workspace.handleWorktreeCreated,
    worktreeMergeTarget: workspace.worktreeMergeTarget,
    onWorktreeMergeTargetChange: workspace.setWorktreeMergeTarget,
    onWorktreeMerged: workspace.handleWorktreeMerged,
  }

  const overlayProps: ComponentProps<typeof AppOverlays> = {
    picker: {
      open: projectState.projectPickerOpen,
      initialPath: projectState.activeProject?.path,
      disabled: projectState.selectingProject,
      onOpenChange: projectState.setProjectPickerOpen,
      onSelect: session.handleSelectProjectPathAndSwitch,
      onProjectAdded: session.handleProjectAdded,
    },
    skills: {
      dialog: ui.skillsDialog,
      onDialogChange: ui.setSkillsDialog,
      onSaved: handleSkillsSaved,
    },
    bot: {
      existingBots: botWorkspace.botShell.bots,
      newBotOpen: botWorkspace.newBotOpen,
      newBotPending: botWorkspace.newBotPending,
      newBotError: botWorkspace.newBotError,
      onCancelNewBot: botWorkspace.closeNewBotDialog,
      onCreateBot: botWorkspace.handleCreateBot,
      settings: botWorkspace.botSettings,
      remoteClient,
      onCloseSettings: botWorkspace.closeBotSettings,
      onSettingsChanged: botWorkspace.handleBotChanged,
      onDeleteBot: botWorkspace.handleDeleteBot,
    },
    share: {
      open: ui.shareDialogOpen,
      sessionId: agentManager.currentSessionId,
      title: sessionTitle(agentManager.currentTitle),
      onOpenChange: ui.setShareDialogOpen,
    },
    toast: {
      toasts,
      activeSessionId: agentManager.currentSessionId,
      onDismiss: dismissToast,
      onClick: handleToastClick,
      onClearAll: clearToasts,
    },
  }

  return {
    windowToolbarProps,
    appMainProps,
    workspaceInspectorProps,
    gitDialogsProps,
    overlayProps,
  }
}
