import { useCallback, useEffect, useMemo, useState, type MutableRefObject } from 'react'
import type {
  GitWorktreeCreateResponse,
  GitWorktreeInfo,
  GitWorktreeMergeResponse,
  WorkspaceInspectorOpenRequestInput,
  WorkspaceInspectorRuntimeScope,
} from '@/components/workspace/workspace-types'
import { showAlert } from '@/components/ui/confirm-dialog'
import { DeferredSessionAgent } from '@/lib/deferred-session-agent'
import type { SessionWorktreeRequest } from '@/lib/types'
import { resolveEffectiveNewSessionWorktreeMode, useWorktreeSettings } from '@/lib/worktree-settings'
import { useAgentSessionEvents } from '@/hooks/useAgentSessionEvents'
import type { AgentManager } from '@/hooks/useAgentManager'
import { useAppBootstrap } from '@/hooks/useAppBootstrap'
import { useLanHostSwitch } from '@/hooks/useLanHostSwitch'
import { useAppEventBridges } from '@/hooks/useAppEventBridges'
import { useAppGit } from '@/hooks/useAppGit'
import { useAppStartupExit } from '@/hooks/useAppLoadingTransitions'
import { useArtifactPreviewActions } from '@/hooks/useArtifactPreviewActions'
import { useChatFileOpener } from '@/hooks/useChatFileOpener'
import { useSideChatPanel } from '@/hooks/useSideChatPanel'
import { useTurnFileRollback } from '@/hooks/useTurnFileRollback'
import { useUpdateCheck } from '@/hooks/useUpdateCheck'
import type { BackgroundTaskView } from '@/lib/background-tasks-model'
import type { GoalAction, GoalActionOptions, GoalState } from '@/lib/goal'
import { saveGoalObjective } from '@/lib/goal-edit'
import { t } from '@/lib/i18n'
import { ServerAgent } from '@/lib/server-agent'
import type { AppCoreState } from './useAppCoreRuntime'

type UseAppWorkspaceServicesOptions = {
  core: AppCoreState
  agentManager: AgentManager
  currentToolProjectIdRef: MutableRefObject<string | undefined>
  chatFileRequestIdRef: MutableRefObject<number>
  workspaceInspectorRuntimeScopeId: string
  requestWorkspaceInspector: (
    request: WorkspaceInspectorOpenRequestInput,
    scope?: WorkspaceInspectorRuntimeScope,
  ) => boolean
  pinnedSummaryGoal: GoalState | null
  pinnedSummaryGoalSessionId: string | undefined
  invalidatePinnedSummary: () => void
  handlePinnedGoalAction: (action: GoalAction, objective?: string, options?: GoalActionOptions) => Promise<void>
}

/**
 * 装配工作区检查器关联服务（侧栏副对话、Git、文件打开、产物预览、回滚、目标保存、事件桥接与启动引导）。
 */
export function useAppWorkspaceServices({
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
}: UseAppWorkspaceServicesOptions) {
  const {
    storageRef,
    backendRef,
    activeModelRef,
    agentAccessModeRef,
    projectState,
    initAgentAccessMode,
    ui,
    needsModelSetup,
    setNeedsModelSetup,
    gitState,
    workspaceInspectorScopeRef,
    loadingState,
    setStorage,
    addToast,
    pagination,
  } = core
  const { setArtifactPreviewOpen, setWorkspaceInspectorRequest } = ui
  const { expandedProjectIds, loadProject, setExpandedProjectIds } = projectState
  const {
    projectLoaded,
    projectLoading,
    loadProjectSessions,
    refreshSessions,
    reloadForHostSwitch,
    updateSessionTitle,
    upsertSessionMetadata,
  } = pagination
  const {
    createAgent,
    loadSession: loadAgentSession,
    agentRef,
    taskMapRef,
    currentSessionIdRef,
  } = agentManager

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
    gitState.setGitWorkbenchTab('local')
    gitState.setGitGraphOpen(true)
  }, [agentManager.currentToolProject?.id, gitState, setArtifactPreviewOpen])

  const activeWorktreePath = agentManager.currentWorktree?.status === 'missing'
    ? undefined
    : agentManager.currentWorktree?.path

  const worktreeSettings = useWorktreeSettings()
  const [pendingWorktreeEntry, setPendingWorktreeEntry] = useState<{
    scopeId: string
    projectId?: string
    request: SessionWorktreeRequest | null
  } | null>(null)
  const deferredProjectAgent = agentManager.agent instanceof DeferredSessionAgent
    && agentManager.agent.scope === 'project'
    ? agentManager.agent
    : null
  const hasExplicitPendingWorktree = Boolean(
    pendingWorktreeEntry
    && pendingWorktreeEntry.scopeId === agentManager.currentRuntimeScopeId
    && pendingWorktreeEntry.projectId === agentManager.currentToolProject?.id,
  )
  const effectiveDefaultWorktreeMode = resolveEffectiveNewSessionWorktreeMode(
    worktreeSettings,
    agentManager.currentToolProject,
  )
  const defaultNewWorktreeBaseBranch = agentManager.currentToolProject?.worktree?.defaultBaseBranch
    || gitState.titleGitStatus?.branch
    || undefined
  const isGitRepository = gitState.titleGitStatus?.isGitRepository === true
  const pendingWorktreeRequest = useMemo<SessionWorktreeRequest | null>(() => {
    if (!deferredProjectAgent) return null
    if (hasExplicitPendingWorktree && pendingWorktreeEntry) {
      return worktreeSettings.enabled || pendingWorktreeEntry.request?.mode === 'attach'
        ? pendingWorktreeEntry.request
        : null
    }
    if (deferredProjectAgent.worktreeRequest?.mode === 'attach') {
      return deferredProjectAgent.worktreeRequest
    }
    if (isGitRepository && effectiveDefaultWorktreeMode === 'new') {
      return { mode: 'new', baseBranch: defaultNewWorktreeBaseBranch }
    }
    return null
  }, [
    deferredProjectAgent,
    hasExplicitPendingWorktree,
    pendingWorktreeEntry,
    worktreeSettings.enabled,
    isGitRepository,
    effectiveDefaultWorktreeMode,
    defaultNewWorktreeBaseBranch,
  ])

  useEffect(() => {
    if (!deferredProjectAgent) return
    const current = deferredProjectAgent.worktreeRequest ?? null
    const same = current === pendingWorktreeRequest || (
      Boolean(current && pendingWorktreeRequest)
      && current?.mode === pendingWorktreeRequest?.mode
      && (current?.mode === 'attach' && pendingWorktreeRequest?.mode === 'attach'
        ? current.path === pendingWorktreeRequest.path
        : current?.mode === 'new' && pendingWorktreeRequest?.mode === 'new'
          ? current.branch === pendingWorktreeRequest.branch && current.baseBranch === pendingWorktreeRequest.baseBranch
          : false)
    )
    if (!same) {
      agentManager.setDeferredWorktreeRequest(pendingWorktreeRequest)
    }
  }, [agentManager, deferredProjectAgent, pendingWorktreeRequest])
  const [worktreeCreateDialogOpen, setWorktreeCreateDialogOpen] = useState(false)
  const [worktreeMergeTarget, setWorktreeMergeTarget] = useState<{
    projectId: string
    worktreePath: string
    worktreeBranch: string
    defaultTargetBranch?: string
  } | null>(null)

  const handleChangePendingWorktreeRequest = useCallback((next: SessionWorktreeRequest | null) => {
    setPendingWorktreeEntry({
      scopeId: agentManager.currentRuntimeScopeId,
      projectId: agentManager.currentToolProject?.id,
      request: next,
    })
    agentManager.setDeferredWorktreeRequest(next)
  }, [agentManager])

  const { refreshTitleGitStatus, handleCheckoutTitleBranch, handleBranchCreated, handleGitOperationCompleted } = useAppGit({
    ...gitState,
    projectId: agentManager.currentToolProject?.id,
    worktreePath: activeWorktreePath,
    currentSessionId: agentManager.currentSessionId,
    currentSessionIdRef,
    currentToolProjectIdRef,
    addToast,
  })

  const handleStartWorktreeSession = useCallback((wt: GitWorktreeInfo) => {
    const project = agentManager.currentToolProject
    if (!project) return
    gitState.setBranchMenuOpen(false)
    const request: SessionWorktreeRequest = {
      mode: 'attach',
      path: wt.path,
      branch: wt.branch,
      baseBranch: gitState.titleGitStatus?.branch,
    }
    setPendingWorktreeEntry(null)
    void agentManager.startDeferredSession({
      scope: 'project',
      project,
      worktreeRequest: request,
    })
  }, [agentManager, gitState])

  const handleOpenWorktreeSession = useCallback((sessionId: string) => {
    gitState.setBranchMenuOpen(false)
    void agentManager.loadSession(sessionId)
  }, [agentManager, gitState])

  const handleOpenWorktreeMerge = useCallback((wt: GitWorktreeInfo) => {
    const projectId = agentManager.currentToolProject?.id
    if (!projectId || !wt.branch) return
    gitState.setBranchMenuOpen(false)
    setWorktreeMergeTarget({
      projectId,
      worktreePath: wt.path,
      worktreeBranch: wt.branch,
      defaultTargetBranch: agentManager.currentWorktree?.baseBranch,
    })
  }, [agentManager.currentToolProject?.id, agentManager.currentWorktree?.baseBranch, gitState])

  const handleDetachCurrentWorktree = useCallback(async () => {
    const currentAgent = agentManager.agent
    if (!(currentAgent instanceof ServerAgent)) return
    try {
      await currentAgent.detachWorktree()
      void refreshTitleGitStatus(true)
      addToast({
        sessionId: currentAgent.sessionId,
        title: t('gitWorktreeDetached'),
        status: 'idle',
      })
    } catch (err) {
      await showAlert(err instanceof Error ? err.message : t('gitOperationFailed'))
    }
  }, [addToast, agentManager.agent, refreshTitleGitStatus])

  const handleRecreateCurrentWorktree = useCallback(async () => {
    const currentAgent = agentManager.agent
    if (!(currentAgent instanceof ServerAgent)) return
    try {
      const recreated = await currentAgent.recreateWorktree()
      void refreshTitleGitStatus(true)
      addToast({
        sessionId: currentAgent.sessionId,
        title: t('gitWorktreeRecreated'),
        status: 'idle',
        message: recreated?.branch,
      })
    } catch (err) {
      await showAlert(err instanceof Error ? err.message : t('gitWorktreeCreateFailed'))
    }
  }, [addToast, agentManager.agent, refreshTitleGitStatus])

  const handleWorktreeCreated = useCallback((created: GitWorktreeCreateResponse) => {
    setWorktreeCreateDialogOpen(false)
    addToast({
      sessionId: agentManager.currentSessionId ?? '',
      title: t('gitWorktreeCreated'),
      status: 'idle',
      message: created.branch,
    })
    if (agentManager.currentToolProject) {
      const request: SessionWorktreeRequest = {
        mode: 'attach',
        path: created.path,
        branch: created.branch,
        baseBranch: created.baseBranch,
      }
      setPendingWorktreeEntry(null)
      void agentManager.startDeferredSession({
        scope: 'project',
        project: agentManager.currentToolProject,
        worktreeRequest: request,
      })
    }
  }, [addToast, agentManager])

  const handleWorktreeMerged = useCallback((result: GitWorktreeMergeResponse) => {
    setWorktreeMergeTarget(null)
    void refreshTitleGitStatus(true)
    addToast({
      sessionId: agentManager.currentSessionId ?? '',
      title: result.alreadyUpToDate ? t('gitWorktreeMergedUpToDate') : t('gitWorktreeMerged'),
      status: 'idle',
      message: `${result.mergedBranch} → ${result.targetBranch}`,
    })
  }, [addToast, agentManager.currentSessionId, refreshTitleGitStatus])

  const { openLocalFilePathFromChat } = useChatFileOpener({
    currentSessionId: agentManager.currentSessionId,
    currentToolProjectId: agentManager.currentToolProject?.id,
    currentToolProjectPath: agentManager.currentToolProject?.path,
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

  const handleGoalSave = useCallback(async (baselineObjective: string, objective: string, confirmPause: boolean, signal: AbortSignal) => {
    const sessionId = pinnedSummaryGoalSessionId ?? ''
    const goalId = pinnedSummaryGoal?.id ?? ''
    await saveGoalObjective({
      sessionId,
      goalId,
      baselineObjective,
      objective,
      confirmPause,
      signal,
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
    pinnedSummaryGoalSessionId: pinnedSummaryGoalSessionId ?? '',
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
    startDeferredSession: agentManager.startDeferredSession,
    loadSession: loadAgentSession,
    setNeedsModelSetup,
    onStorageReady: setStorage,
  })

  useLanHostSwitch({
    ready,
    storageRef,
    activeModelRef,
    agentAccessModeRef,
    taskMapRef,
    loadProject,
    reloadForHostSwitch,
    initAgentAccessMode,
    startDeferredSession: agentManager.startDeferredSession,
    setNeedsModelSetup,
    addToast,
  })

  const updateCheck = useUpdateCheck(storageRef, ready)
  const startupReady = ready && loadingState.startupSplashDone && Boolean(agentManager.agent || needsModelSetup)

  useAppStartupExit({ ...loadingState, startupReady })

  useEffect(() => {
    if (!ready) return

    for (const projectId of expandedProjectIds) {
      if (!projectLoaded(projectId) && !projectLoading(projectId)) {
        void loadProjectSessions(projectId, 0)
      }
    }
  }, [ready, expandedProjectIds, projectLoaded, projectLoading, loadProjectSessions])

  const handleStopBackgroundTask = useCallback((task: BackgroundTaskView) => {
    const stopSessionId = task.sessionId || agentManager.agent?.sessionId
    if (!stopSessionId || !task.toolCallId) return
    void fetch(`/api/agents/${encodeURIComponent(stopSessionId)}/abort-tool`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ toolCallId: task.toolCallId }),
    })
  }, [agentManager.agent?.sessionId])

  const handleOpenBackgroundTaskLog = useCallback((task: BackgroundTaskView) => {
    if (!task.outputFile) return
    const logSessionId = task.sessionId || agentManager.currentSessionId
    if (!logSessionId) return
    window.dispatchEvent(new CustomEvent('quickforge:view-command-log', {
      detail: { sessionId: logSessionId, path: task.outputFile, label: task.description || task.command },
    }))
  }, [agentManager.currentSessionId])

  return {
    sideChatAgent,
    sideChatInputMemory,
    sideChatRevision,
    clearSideChat,
    openWorkspaceGitChanges,
    activeWorktreePath,
    pendingWorktreeRequest,
    handleChangePendingWorktreeRequest,
    worktreeCreateDialogOpen,
    setWorktreeCreateDialogOpen,
    worktreeMergeTarget,
    setWorktreeMergeTarget,
    handleStartWorktreeSession,
    handleOpenWorktreeSession,
    handleOpenWorktreeMerge,
    handleDetachCurrentWorktree,
    handleRecreateCurrentWorktree,
    handleWorktreeCreated,
    handleWorktreeMerged,
    refreshTitleGitStatus,
    handleCheckoutTitleBranch,
    handleBranchCreated,
    handleGitOperationCompleted,
    openLocalFilePathFromChat,
    openArtifactPreview,
    openFilePreviewFromArtifactCard,
    reviewFileChangesFromArtifactCard,
    revealFileFromArtifactCard,
    openLivePresentedArtifacts,
    rolledBackTurns,
    fileRollbackTarget,
    closeFileRollback,
    rollbackTurnFromArtifactCard,
    completeFileRollback,
    handleGoalSave,
    openSubagentRun,
    ready,
    startupError,
    retryBootstrap,
    updateCheck,
    startupReady,
    handleStopBackgroundTask,
    handleOpenBackgroundTaskLog,
  }
}

export type AppWorkspaceServices = ReturnType<typeof useAppWorkspaceServices>
