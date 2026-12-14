import { useCallback, useEffect, type MutableRefObject } from 'react'
import type { WorkspaceInspectorOpenRequestInput, WorkspaceInspectorRuntimeScope } from '@/components/workspace/workspace-types'
import { useAgentSessionEvents } from '@/hooks/useAgentSessionEvents'
import type { AgentManager } from '@/hooks/useAgentManager'
import { useAppBootstrap } from '@/hooks/useAppBootstrap'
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
    loadSession: loadAgentSession,
    setNeedsModelSetup,
    onStorageReady: setStorage,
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
