import { useCallback, useEffect, useRef, useState } from 'react'
import type { AgentState } from '@earendil-works/pi-agent-core'
import type { Api, Model } from '@earendil-works/pi-ai'
import { logger } from '@/lib/logger'
import { ServerAgent } from '@/lib/server-agent'
import { DeferredSessionAgent } from '@/lib/deferred-session-agent'
import type { BackgroundTask, ChatScope, SessionWorktree, SessionWorktreeRequest } from '@/lib/types'
import { agentAccessModeToYoloMode, normalizeAgentAccessMode } from '@/lib/types'
import { randomId } from '@/lib/random-id'
import { useAgentSessionStore } from '@/stores/agent-session-store'
import { shouldSkipSessionReload } from '@/lib/session-reload-guard'
import { drainStoredMessageQueue, pauseStoredMessageQueue } from '@/lib/message-queue-drainer'
import type {
  AgentManager,
  AgentManagerDeps,
  CreateAgentInitialState,
  CreateAgentInternalOptions,
  LoadSessionHints,
  StartDeferredSessionOptions,
} from './agent-manager/types'
import {
  loadOrRestoreServerAgent,
  resolveRestoredSessionProject,
  resolveSessionModelAndThinking,
  syncSessionUrl,
} from './agent-manager/session-loader'
import {
  deriveCreatedTaskStatus,
  deriveRestoredTaskStatus,
  subscribeServerAgentTask,
} from './agent-manager/task-subscription'
import { useTaskLifecycle } from './agent-manager/useTaskLifecycle'

export type { AgentManager } from './agent-manager/types'

/** Manages agent creation, deferred sessions, session restoration, and background task lifecycles. */
export function useAgentManager(deps: AgentManagerDeps): AgentManager {
  const {
    storageRef,
    activeModelRef,
    agentAccessModeRef,
    activeProjectRef,
    defaultWorkspaceRef,
    setAgentAccessMode,
    switchActiveProject,
    refreshSessions,
    updateSessionTitle,
  } = deps

  const agentRef = useRef<ServerAgent | DeferredSessionAgent | null>(null)
  const taskMapRef = useRef<Map<string, BackgroundTask>>(new Map())
  const currentChatScopeRef = useRef<ChatScope>('global')
  const currentSessionIdRef = useRef<string | undefined>(undefined)
  const currentRuntimeScopeIdRef = useRef(useAgentSessionStore.getState().currentRuntimeScopeId)
  const currentTitleRef = useRef('New chat')
  const currentCreatedAtRef = useRef<string | undefined>(undefined)
  const loadSessionRef = useRef<AgentManager['loadSession'] | null>(null)
  const sessionTransitionSeqRef = useRef(0)
  const loadSessionAbortRef = useRef<AbortController | null>(null)
  const loadSessionInflightRef = useRef<{ sessionId: string; promise: Promise<boolean> } | null>(null)
  const onTaskCompleteRef = useRef(deps.onTaskComplete)

  useEffect(() => {
    onTaskCompleteRef.current = deps.onTaskComplete
  })

  useEffect(() => () => {
    loadSessionAbortRef.current?.abort()
  }, [])

  const [agent, setAgent] = useState<ServerAgent | DeferredSessionAgent | null>(null)
  const currentSessionId = useAgentSessionStore((s) => s.currentSessionId)
  const currentRuntimeScopeId = useAgentSessionStore((s) => s.currentRuntimeScopeId)
  const currentTitle = useAgentSessionStore((s) => s.currentTitle)
  const chatScope = useAgentSessionStore((s) => s.chatScope)
  const currentToolProject = useAgentSessionStore((s) => s.currentToolProject)
  const currentWorktree = useAgentSessionStore((s) => s.currentWorktree)
  const taskStatuses = useAgentSessionStore((s) => s.taskStatuses)
  const chatPanelRevision = useAgentSessionStore((s) => s.chatPanelRevision)
  const loadingSessionId = useAgentSessionStore((s) => s.loadingSessionId)
  const {
    setCurrentSessionId,
    setCurrentRuntimeScopeId,
    setCurrentTitle,
    setChatScope,
    setCurrentToolProject,
    setCurrentWorktree,
    setTaskStatuses,
    setChatPanelRevision,
    setLoadingSessionId,
  } = useAgentSessionStore.getState()

  const {
    pruneIdleTasks,
    disposeDetachedAgent,
    syncSessionUI,
    attachTaskToView,
  } = useTaskLifecycle({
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
  })

  const createAgent = useCallback(
    async (
      initialState?: CreateAgentInitialState,
      sessionId: string = randomId(),
      options?: CreateAgentInternalOptions,
    ) => {
      const previousAgent = agentRef.current
      const existingTask = taskMapRef.current.get(sessionId)
      if (existingTask) {
        if (options?.attachToView !== false && options?.shouldAttachToView?.() !== false) {
          disposeDetachedAgent(previousAgent, existingTask.agent)
          attachTaskToView(existingTask)
        }
        return existingTask.agent
      }

      const scope = options?.scope ?? currentChatScopeRef.current
      const project = scope === 'project'
        ? (options?.project ?? activeProjectRef.current)
        : (options?.project ?? defaultWorkspaceRef.current)
      if (scope === 'project' && !project?.id) {
        throw new Error('Cannot create project chat without an active project.')
      }
      const startedAt = new Date().toISOString()

      const {
        model: requestedModel,
        thinkingLevel: requestedThinkingLevel,
        tools: _requestedTools,
        ...restInitialState
      } = initialState ?? {}
      void _requestedTools
      const { model: resolvedModel, thinkingLevel: resolvedThinkingLevel } = await resolveSessionModelAndThinking({
        storage: storageRef.current,
        requestedModel: requestedModel as Model<Api> | undefined,
        requestedThinkingLevel,
        fallbackModel: activeModelRef.current,
        preservesBoundModel: requestedModel !== undefined && Boolean(restInitialState.messages?.length),
      })
      activeModelRef.current = resolvedModel
      const resolvedAccessMode = normalizeAgentAccessMode(options?.accessMode, options?.yoloMode ?? agentAccessModeRef.current)
      agentAccessModeRef.current = resolvedAccessMode
      setAgentAccessMode(resolvedAccessMode)

      const nextAgent = await ServerAgent.create(sessionId, {
        scope,
        projectId: scope === 'project' ? project?.id : undefined,
        worktree: scope === 'project' ? options?.worktree : undefined,
        source: options?.source,
        accessMode: resolvedAccessMode,
        yoloMode: agentAccessModeToYoloMode(resolvedAccessMode),
        model: resolvedModel,
        thinkingLevel: resolvedThinkingLevel,
        messages: (restInitialState as { messages?: AgentState['messages'] }).messages ?? [],
        title: options?.title,
        contextCompaction: restInitialState.contextCompaction,
      })

      if (restInitialState.contextCompaction && !nextAgent.state.contextCompaction) {
        nextAgent.state.contextCompaction = restInitialState.contextCompaction
      }

      if (options?.handoffMessages?.length) {
        nextAgent.state.messages = [...nextAgent.state.messages, ...options.handoffMessages]
      }

      const task: BackgroundTask = {
        sessionId: nextAgent.sessionId,
        agent: nextAgent,
        scope,
        project,
        worktree: nextAgent.state.worktree ?? null,
        title: options?.title ?? 'New chat',
        createdAt: options?.createdAt ?? startedAt,
        status: deriveCreatedTaskStatus(nextAgent),
        startedAt,
        lastAccessedAt: Date.now(),
        unsubscribe: () => undefined,
      }

      task.unsubscribe = subscribeServerAgentTask({
        task,
        agent: nextAgent,
        agentRef,
        activeModelRef,
        currentSessionIdRef,
        currentTitleRef,
        loadSessionRef,
        onTaskCompleteRef,
        setTaskStatuses,
        setCurrentTitle,
        setCurrentWorktree,
        setChatPanelRevision,
        syncSessionUI,
        pruneIdleTasks,
        updateSessionTitle,
        refreshSessions,
      })

      taskMapRef.current.set(sessionId, task)
      if (task.status !== 'idle') {
        setTaskStatuses((current) => ({ ...current, [task.sessionId]: task.status }))
      }

      const shouldAttachToView = options?.attachToView !== false
        && options?.shouldAttachToView?.() !== false
        && (!(previousAgent instanceof DeferredSessionAgent) || agentRef.current === previousAgent)
      if (shouldAttachToView) {
        if (previousAgent instanceof DeferredSessionAgent) {
          previousAgent.promoteTo(task.agent)
          attachTaskToView(task, previousAgent.sessionId)
        } else {
          if (agentRef.current === previousAgent) disposeDetachedAgent(previousAgent, task.agent)
          attachTaskToView(task)
        }
      }
      pruneIdleTasks(currentSessionIdRef.current)
      if (options?.refreshSessions !== false && nextAgent.state.messages.length > 0) {
        await refreshSessions({ broadcast: true })
      }
      return nextAgent
    },
    [attachTaskToView, disposeDetachedAgent, pruneIdleTasks, refreshSessions, syncSessionUI, updateSessionTitle, storageRef, activeModelRef, agentAccessModeRef, activeProjectRef, defaultWorkspaceRef, setAgentAccessMode, setChatPanelRevision, setCurrentTitle, setCurrentWorktree, setTaskStatuses],
  )

  const worktreePreviewFromRequest = (req?: SessionWorktreeRequest | null): SessionWorktree | null => {
    if (!req) return null
    if (req.mode === 'attach') {
      return {
        path: req.path,
        branch: req.branch,
        baseBranch: req.baseBranch,
        status: 'active',
      }
    }
    return null
  }

  const startDeferredSession = useCallback(async (options: StartDeferredSessionOptions) => {
    const transitionId = ++sessionTransitionSeqRef.current
    loadSessionAbortRef.current?.abort()
    loadSessionAbortRef.current = null
    loadSessionInflightRef.current = null
    setLoadingSessionId(undefined)
    const { model: resolvedModel, thinkingLevel: resolvedThinkingLevel } = await resolveSessionModelAndThinking({
      storage: storageRef.current,
      fallbackModel: activeModelRef.current,
      preservesBoundModel: false,
    })

    const scope = options.scope
    const project = scope === 'project' ? options.project : (options.project ?? defaultWorkspaceRef.current)
    const worktreeRequest = scope === 'project' ? (options.worktreeRequest ?? null) : null
    const deferredAgent = new DeferredSessionAgent({
      scope,
      project,
      worktreeRequest,
      model: resolvedModel,
      thinkingLevel: resolvedThinkingLevel,
      accessMode: agentAccessModeRef.current,
      yoloMode: agentAccessModeToYoloMode(agentAccessModeRef.current),
      createAgent,
    })
    if (transitionId !== sessionTransitionSeqRef.current || options.shouldAttachToView?.() === false) {
      deferredAgent.dispose()
      return deferredAgent
    }

    activeModelRef.current = resolvedModel
    deferredAgent.subscribe((event) => {
      if (agentRef.current !== deferredAgent) return
      if (event.type === 'message_start' || event.type === 'agent_end') {
        setChatPanelRevision((current) => current + 1)
      }
    })

    disposeDetachedAgent(agentRef.current)
    const runtimeScopeId = deferredAgent.sessionId
    currentChatScopeRef.current = scope
    currentSessionIdRef.current = undefined
    currentRuntimeScopeIdRef.current = runtimeScopeId
    currentCreatedAtRef.current = undefined
    currentTitleRef.current = 'New chat'
    setChatScope(scope)
    setCurrentSessionId(undefined)
    setCurrentRuntimeScopeId(runtimeScopeId)
    setCurrentTitle('New chat')
    setCurrentToolProject(project)
    setCurrentWorktree(worktreePreviewFromRequest(worktreeRequest))
    agentRef.current = deferredAgent
    setAgent(deferredAgent)
    syncSessionUrl(undefined)
    pruneIdleTasks(undefined)
    return deferredAgent
  }, [activeModelRef, createAgent, defaultWorkspaceRef, disposeDetachedAgent, pruneIdleTasks, storageRef, agentAccessModeRef, setChatPanelRevision, setChatScope, setCurrentRuntimeScopeId, setCurrentSessionId, setCurrentTitle, setCurrentToolProject, setCurrentWorktree, setLoadingSessionId])

  const setDeferredWorktreeRequest = useCallback((request: SessionWorktreeRequest | null) => {
    const current = agentRef.current
    if (current instanceof DeferredSessionAgent) {
      current.worktreeRequest = current.scope === 'project' ? request : null
      setCurrentWorktree(current.scope === 'project' ? worktreePreviewFromRequest(request) : null)
    }
  }, [setCurrentWorktree])

  const performLoadSession = useCallback(
    async (sessionId: string, hints?: LoadSessionHints) => {
      const transitionId = ++sessionTransitionSeqRef.current
      loadSessionAbortRef.current?.abort()
      const controller = new AbortController()
      loadSessionAbortRef.current = controller
      const isLatestRequest = () => sessionTransitionSeqRef.current === transitionId && !controller.signal.aborted
      setLoadingSessionId(sessionId)

      try {
        if (!isLatestRequest()) return false

        const runningTask = taskMapRef.current.get(sessionId)
        if (shouldSkipSessionReload({ sessionId, runningTask, currentSessionId: currentSessionIdRef.current, viewAgent: agentRef.current })) {
          return true
        }
        if (runningTask) {
          if (runningTask.scope === 'project' && runningTask.project?.id && activeProjectRef.current?.id !== runningTask.project.id) {
            try {
              await switchActiveProject(runningTask.project.id)
            } catch (error) {
              logger.error('Failed to switch project for running session:', error)
            }
          }
          if (isLatestRequest()) {
            attachTaskToView(runningTask)
            pruneIdleTasks(runningTask.sessionId)
            return true
          }
          return false
        }

        const loaded = await loadOrRestoreServerAgent(sessionId, controller.signal, isLatestRequest)
        if (!loaded) return false
        if (!isLatestRequest()) {
          loaded.agent.dispose()
          return false
        }
        const { agent: restoredAgent, snapshot, loadedViaView } = loaded

        const scope = hints?.scope ?? snapshot.scope ?? 'global'
        const scopedProjectId = hints?.projectId ?? snapshot.projectId ?? undefined
        const projectResult = await resolveRestoredSessionProject({
          scope,
          scopedProjectId,
          restoredAgent,
          activeProjectRef,
          switchActiveProject,
          isLatestRequest,
        })
        if (!projectResult.ok) return false

        activeModelRef.current = restoredAgent.state.model
        const sessionAccessMode = normalizeAgentAccessMode(restoredAgent.state.accessMode, restoredAgent.state.yoloMode)
        agentAccessModeRef.current = sessionAccessMode
        setAgentAccessMode(sessionAccessMode)

        const task: BackgroundTask = {
          sessionId,
          agent: restoredAgent,
          scope,
          project: scope === 'project' ? projectResult.project : defaultWorkspaceRef.current,
          worktree: restoredAgent.state.worktree ?? snapshot.worktree ?? null,
          title: restoredAgent.title ?? snapshot.title ?? hints?.title ?? 'New chat',
          createdAt: snapshot.createdAt ?? hints?.createdAt ?? new Date().toISOString(),
          status: deriveRestoredTaskStatus(snapshot.status, restoredAgent),
          startedAt: snapshot.startedAt ?? undefined,
          finishedAt: snapshot.finishedAt ?? undefined,
          lastAccessedAt: Date.now(),
          unsubscribe: () => undefined,
        }

        task.unsubscribe = subscribeServerAgentTask({
          task,
          agent: restoredAgent,
          agentRef,
          activeModelRef,
          currentSessionIdRef,
          currentTitleRef,
          loadSessionRef,
          onTaskCompleteRef,
          setTaskStatuses,
          setCurrentTitle,
          setCurrentWorktree,
          setChatPanelRevision,
          syncSessionUI,
          pruneIdleTasks,
          updateSessionTitle,
          refreshSessions,
          onAgentEnd: (endedStatus) => {
            if (task.agent !== agentRef.current) {
              if (endedStatus === 'aborted' || endedStatus === 'error') pauseStoredMessageQueue(sessionId)
              else void drainStoredMessageQueue(sessionId, task.agent)
            }
          },
        })

        taskMapRef.current.set(sessionId, task)
        if (task.status !== 'idle') setTaskStatuses((current) => ({ ...current, [task.sessionId]: task.status }))
        attachTaskToView(task)
        pruneIdleTasks(sessionId)
        if (loadedViaView) {
          void restoredAgent.syncState()
            .then(() => {
              task.worktree = restoredAgent.state.worktree ?? null
              if (isLatestRequest()) {
                setCurrentWorktree(task.worktree)
                setChatPanelRevision((current) => current + 1)
              }
            })
            .catch((error) => logger.debug('Background state calibration failed:', error))
        }
        return true
      } finally {
        if (loadSessionAbortRef.current === controller) loadSessionAbortRef.current = null
        if (sessionTransitionSeqRef.current === transitionId) setLoadingSessionId(undefined)
      }
    },
    [activeModelRef, activeProjectRef, agentAccessModeRef, attachTaskToView, defaultWorkspaceRef, pruneIdleTasks, refreshSessions, setAgentAccessMode, switchActiveProject, syncSessionUI, updateSessionTitle, setChatPanelRevision, setCurrentTitle, setCurrentWorktree, setLoadingSessionId, setTaskStatuses],
  )

  const loadSession = useCallback<AgentManager['loadSession']>((sessionId, hints) => {
    const inflight = loadSessionInflightRef.current
    if (inflight?.sessionId === sessionId) return inflight.promise

    const promise = performLoadSession(sessionId, hints)
    loadSessionInflightRef.current = { sessionId, promise }
    void promise.then(
      () => {
        if (loadSessionInflightRef.current?.promise === promise) loadSessionInflightRef.current = null
      },
      () => {
        if (loadSessionInflightRef.current?.promise === promise) loadSessionInflightRef.current = null
      },
    )
    return promise
  }, [performLoadSession])

  useEffect(() => {
    loadSessionRef.current = loadSession
  }, [loadSession])

  const updateCurrentAgentModel = useCallback((model: Model<Api>) => {
    if (agentRef.current) {
      agentRef.current.state.model = model
      void agentRef.current.updateModel(model).catch((error) => {
        logger.error('Failed to sync model to server:', error)
      })
    }
  }, [])

  const setCurrentTitleRef = useCallback((title: string) => {
    currentTitleRef.current = title
    setCurrentTitle(title)
  }, [setCurrentTitle])

  return {
    agentRef,
    taskMapRef,
    currentSessionIdRef,
    currentRuntimeScopeIdRef,
    currentChatScopeRef,

    agent,
    currentSessionId,
    currentRuntimeScopeId,
    currentTitle,
    chatScope,
    currentToolProject,
    currentWorktree,
    taskStatuses,
    chatPanelRevision,
    loadingSessionId,

    createAgent,
    startDeferredSession,
    setDeferredWorktreeRequest,
    loadSession,
    syncSessionUI,
    setChatPanelRevision,

    updateCurrentAgentModel,
    setCurrentTitleRef,
  }
}
