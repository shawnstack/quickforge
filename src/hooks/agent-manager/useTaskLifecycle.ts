import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { ServerAgent } from '@/lib/server-agent'
import type { DeferredSessionAgent } from '@/lib/deferred-session-agent'
import { generateTitle, titleNeedsGeneration } from '@/lib/message-utils'
import type { BackgroundTask, BackgroundTaskStatus, ChatScope, ProjectInfo, SessionWorktree } from '@/lib/types'
import { disposeAgentTask, selectAgentTaskEvictions, touchAgentTask } from '@/lib/agent-task-retention'
import { syncSessionUrl } from './session-loader'

interface TaskLifecycleParams {
  agentRef: MutableRefObject<ServerAgent | DeferredSessionAgent | null>
  taskMapRef: MutableRefObject<Map<string, BackgroundTask>>
  currentChatScopeRef: MutableRefObject<ChatScope>
  currentSessionIdRef: MutableRefObject<string | undefined>
  currentRuntimeScopeIdRef: MutableRefObject<string>
  currentTitleRef: MutableRefObject<string>
  currentCreatedAtRef: MutableRefObject<string | undefined>
  refreshSessions: (opts?: { broadcast?: boolean }) => Promise<void>
  setAgent: Dispatch<SetStateAction<ServerAgent | DeferredSessionAgent | null>>
  setChatScope: Dispatch<SetStateAction<ChatScope>>
  setCurrentSessionId: Dispatch<SetStateAction<string | undefined>>
  setCurrentRuntimeScopeId: Dispatch<SetStateAction<string>>
  setCurrentTitle: Dispatch<SetStateAction<string>>
  setCurrentToolProject: Dispatch<SetStateAction<ProjectInfo | undefined>>
  setCurrentWorktree: Dispatch<SetStateAction<SessionWorktree | null>>
  setTaskStatuses: Dispatch<SetStateAction<Record<string, BackgroundTaskStatus>>>
}

/** Manages task eviction, detached-agent disposal, UI title sync, and attaching tasks to the active view. */
export function useTaskLifecycle(params: TaskLifecycleParams) {
  const {
    agentRef,
    taskMapRef,
    currentChatScopeRef,
    currentSessionIdRef,
    currentRuntimeScopeIdRef,
    currentTitleRef,
    currentCreatedAtRef,
    refreshSessions,
    setAgent,
    setChatScope,
    setCurrentSessionId,
    setCurrentRuntimeScopeId,
    setCurrentTitle,
    setCurrentToolProject,
    setCurrentWorktree,
    setTaskStatuses,
  } = params

  const removeTaskStatuses = useCallback((sessionIds: string[]) => {
    if (sessionIds.length === 0) return
    setTaskStatuses((current) => {
      const next = { ...current }
      let changed = false
      for (const sessionId of sessionIds) {
        if (!Object.prototype.hasOwnProperty.call(next, sessionId)) continue
        delete next[sessionId]
        changed = true
      }
      return changed ? next : current
    })
  }, [setTaskStatuses])

  const pruneIdleTasks = useCallback((currentSessionId?: string) => {
    const sessionIds = selectAgentTaskEvictions(taskMapRef.current.values(), currentSessionId)
    for (const sessionId of sessionIds) disposeAgentTask(taskMapRef.current, sessionId)
    removeTaskStatuses(sessionIds)
  }, [removeTaskStatuses, taskMapRef])

  const disposeDetachedAgent = useCallback((
    currentAgent: ServerAgent | DeferredSessionAgent | null,
    nextAgent?: ServerAgent | DeferredSessionAgent | null,
  ) => {
    if (!currentAgent || currentAgent === nextAgent) return
    const isTrackedTaskAgent = [...taskMapRef.current.values()].some((task) => task.agent === currentAgent)
    if (!isTrackedTaskAgent) currentAgent.dispose()
  }, [taskMapRef])

  const syncSessionUI = useCallback(
    async (task: BackgroundTask) => {
      if (currentSessionIdRef.current === task.sessionId) {
        const messages = task.agent.state.messages
        let title = task.title
        if (titleNeedsGeneration(title)) {
          title = generateTitle(messages)
        }
        currentCreatedAtRef.current = task.createdAt ?? new Date().toISOString()
        currentTitleRef.current = title
        setCurrentTitle(title)
      }
      await refreshSessions({ broadcast: true })
    },
    [currentCreatedAtRef, currentSessionIdRef, currentTitleRef, refreshSessions, setCurrentTitle],
  )

  const attachTaskToView = useCallback((task: BackgroundTask, runtimeScopeId = task.sessionId) => {
    disposeDetachedAgent(agentRef.current, task.agent)
    touchAgentTask(task)
    currentChatScopeRef.current = task.scope
    currentSessionIdRef.current = task.sessionId
    currentRuntimeScopeIdRef.current = runtimeScopeId
    currentCreatedAtRef.current = task.createdAt
    currentTitleRef.current = task.title
    setChatScope(task.scope)
    setCurrentSessionId(task.sessionId)
    setCurrentRuntimeScopeId(runtimeScopeId)
    setCurrentTitle(task.title)
    setCurrentToolProject(task.project)
    setCurrentWorktree(task.worktree ?? task.agent.state.worktree ?? null)
    agentRef.current = task.agent
    setAgent(task.agent)
    syncSessionUrl(task.sessionId)
  }, [
    agentRef,
    currentChatScopeRef,
    currentCreatedAtRef,
    currentRuntimeScopeIdRef,
    currentSessionIdRef,
    currentTitleRef,
    disposeDetachedAgent,
    setAgent,
    setChatScope,
    setCurrentRuntimeScopeId,
    setCurrentSessionId,
    setCurrentTitle,
    setCurrentToolProject,
    setCurrentWorktree,
  ])

  return {
    removeTaskStatuses,
    pruneIdleTasks,
    disposeDetachedAgent,
    syncSessionUI,
    attachTaskToView,
  }
}
