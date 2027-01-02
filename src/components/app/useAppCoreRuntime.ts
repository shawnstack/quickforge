import { useCallback, useEffect, useRef, useState } from 'react'
import type { Api, Model } from '@earendil-works/pi-ai'
import type { ContextUsageDisplayInfo } from '@/components/chat/context-usage'
import { isSameContextUsageDisplayInfo } from '@/components/chat/context-usage'
import type { WorkspaceInspectorRuntimeScope } from '@/components/workspace/workspace-types'
import { useAgentAccessMode } from '@/hooks/useAgentAccessMode'
import { useAgentManager } from '@/hooks/useAgentManager'
import { useAppGitState } from '@/hooks/useAppGit'
import { useAppLoadingState, useAppStartupMinimum } from '@/hooks/useAppLoadingTransitions'
import { useAppTerminalState } from '@/hooks/useAppTerminal'
import type { useCrossTabSync } from '@/hooks/useCrossTabSync'
import { useProject } from '@/hooks/useProject'
import { useSessionPagination } from '@/hooks/useSessionPagination'
import { useSidebarOrdering } from '@/hooks/useSidebarOrdering'
import { useTaskToasts } from '@/hooks/useTaskToasts'
import { useUIState } from '@/hooks/useUIState'
import type { HttpStorageBackend } from '@/lib/http-storage-backend'
import {
  isMobileShell,
  isRemoteQuickForgeClient,
  openMobileServerPicker,
  readMobileServerAliasFromUrl,
} from '@/lib/mobile-server'
import {
  buildConnectionModel,
  DEFAULT_CONNECTION,
  type initializePiStorage,
} from '@/lib/pi-chat'
import { initializeSystemNotifications, showTaskSystemNotification } from '@/lib/system-notifications'
import type { AiTurnArtifact } from '@/lib/tool-artifacts'
import type { AgentAccessMode, BackgroundTaskStatus, ProjectInfo, RestoredDraft } from '@/lib/types'

export type SessionArtifactsState = {
  projectId?: string
  sessionId?: string
  artifacts: AiTurnArtifact[]
}

/**
 * 汇总主应用在跨标签页同步与 Agent 初始化前的基础状态、Ref 与分页数据源。
 */
export function useAppCoreState() {
  const remoteClient = isRemoteQuickForgeClient()
  const mobileShell = isMobileShell()
  const mobileServerUrl = mobileShell ? window.location.origin : undefined
  const mobileServerAlias = mobileShell ? readMobileServerAliasFromUrl() : undefined
  const openServerPicker = () => openMobileServerPicker('servers')
  const storageRef = useRef<Awaited<ReturnType<typeof initializePiStorage>> | null>(null)
  const activeModelRef = useRef<Model<Api>>(buildConnectionModel(DEFAULT_CONNECTION))
  const agentAccessModeRef = useRef<AgentAccessMode>('default')
  const activeProjectRef = useRef<ProjectInfo | undefined>(undefined)
  const defaultWorkspaceRef = useRef<ProjectInfo | undefined>(undefined)

  const projectState = useProject()
  const { agentAccessMode, setAgentAccessMode, initialize: initAgentAccessMode } = useAgentAccessMode()
  const ui = useUIState()

  const [needsModelSetup, setNeedsModelSetup] = useState(false)
  const [restoredDraft, setRestoredDraft] = useState<RestoredDraft>()
  const terminalState = useAppTerminalState()
  const [workspaceInspectorFullscreen, setWorkspaceInspectorFullscreen] = useState(false)
  const [currentSessionArtifactsState, setCurrentSessionArtifactsState] = useState<SessionArtifactsState>({
    artifacts: [],
  })
  const { sidebarSessionViewMode, sidebarSessionSortMode } = useSidebarOrdering()
  const [currentSessionHoverInfo, setCurrentSessionHoverInfo] = useState<
    (ContextUsageDisplayInfo & { sessionId?: string }) | undefined
  >()
  const gitState = useAppGitState()
  const workspaceInspectorScopeRef = useRef<WorkspaceInspectorRuntimeScope>({
    projectId: 'global-workspace',
    runtimeScopeId: '',
  })
  const workspaceInspectorRequestIdRef = useRef(0)
  const loadingState = useAppLoadingState()
  const [storage, setStorage] = useState<Awaited<ReturnType<typeof initializePiStorage>> | null>(null)
  const { toasts, handleTaskComplete: addTaskCompletionToast, addToast, dismissToast, clearToasts } = useTaskToasts()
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

  const pagination = useSessionPagination({
    backendRef,
    expandedProjectIds: projectState.expandedProjectIds,
    viewMode: sidebarSessionViewMode,
    sortMode: sidebarSessionSortMode,
    onBroadcastSessionsChanged: notifySessionsChanged,
  })

  return {
    remoteClient,
    mobileShell,
    mobileServerUrl,
    mobileServerAlias,
    openServerPicker,
    storageRef,
    activeModelRef,
    agentAccessModeRef,
    activeProjectRef,
    defaultWorkspaceRef,
    projectState,
    agentAccessMode,
    setAgentAccessMode,
    initAgentAccessMode,
    ui,
    needsModelSetup,
    setNeedsModelSetup,
    restoredDraft,
    setRestoredDraft,
    terminalState,
    workspaceInspectorFullscreen,
    setWorkspaceInspectorFullscreen,
    currentSessionArtifactsState,
    setCurrentSessionArtifactsState,
    currentSessionHoverInfo,
    setCurrentSessionHoverInfo,
    gitState,
    workspaceInspectorScopeRef,
    workspaceInspectorRequestIdRef,
    loadingState,
    storage,
    setStorage,
    toasts,
    addToast,
    dismissToast,
    clearToasts,
    handleTaskComplete,
    closeWorkspacePage,
    crossTabRef,
    backendRef,
    notifySessionsChanged,
    pagination,
  }
}

export type AppCoreState = ReturnType<typeof useAppCoreState>

/**
 * 同步核心 Ref、初始化系统通知与启动最短展示时长，并装配 AgentManager。
 */
export function useAppAgentRuntime(
  core: AppCoreState,
  crossTab: ReturnType<typeof useCrossTabSync>,
) {
  const {
    storageRef,
    activeModelRef,
    agentAccessModeRef,
    activeProjectRef,
    defaultWorkspaceRef,
    agentAccessMode,
    setAgentAccessMode,
    projectState,
    crossTabRef,
    loadingState,
    setCurrentSessionHoverInfo,
    pagination,
    handleTaskComplete,
  } = core

  useEffect(() => {
    agentAccessModeRef.current = agentAccessMode
  }, [agentAccessMode, agentAccessModeRef])

  useEffect(() => {
    activeProjectRef.current = projectState.activeProject
  }, [activeProjectRef, projectState.activeProject])

  useEffect(() => {
    defaultWorkspaceRef.current = projectState.defaultWorkspace
  }, [defaultWorkspaceRef, projectState.defaultWorkspace])

  useEffect(() => {
    crossTabRef.current = crossTab
  }, [crossTab, crossTabRef])

  useEffect(() => {
    void initializeSystemNotifications()
  }, [])

  useAppStartupMinimum(loadingState)

  const handleContextUsageDisplayChange = useCallback((sessionId: string, info: ContextUsageDisplayInfo) => {
    setCurrentSessionHoverInfo((current) => {
      if (current?.sessionId === sessionId && isSameContextUsageDisplayInfo(current, info)) return current
      return { sessionId, ...info }
    })
  }, [setCurrentSessionHoverInfo])

  const agentManager = useAgentManager({
    storageRef,
    activeModelRef,
    agentAccessModeRef,
    activeProjectRef,
    defaultWorkspaceRef,
    setAgentAccessMode,
    switchActiveProject: projectState.switchActiveProject,
    sessions: pagination.allLoadedSessions,
    refreshSessions: pagination.refreshSessions,
    updateSessionTitle: pagination.updateSessionTitle,
    onTaskComplete: handleTaskComplete,
  })

  return {
    agentManager,
    handleContextUsageDisplayChange,
  }
}
