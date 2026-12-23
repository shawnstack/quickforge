import type { Dispatch, MutableRefObject, SetStateAction } from 'react'
import type { Api, Model } from '@earendil-works/pi-ai'
import { logger } from '@/lib/logger'
import { drainStoredMessageQueue, pauseStoredMessageQueue } from '@/lib/message-queue-drainer'
import type { ServerAgent } from '@/lib/server-agent'
import type { DeferredSessionAgent } from '@/lib/deferred-session-agent'
import type { BackgroundTask, BackgroundTaskStatus, ChatScope, SessionWorktree } from '@/lib/types'
import { touchAgentTask } from '@/lib/agent-task-retention'
import type { AgentManager, AgentManagerDeps } from './types'

export interface SubscribeServerAgentTaskParams {
  task: BackgroundTask
  agent: ServerAgent
  agentRef: MutableRefObject<ServerAgent | DeferredSessionAgent | null>
  activeModelRef: MutableRefObject<Model<Api>>
  currentSessionIdRef: MutableRefObject<string | undefined>
  currentTitleRef: MutableRefObject<string>
  loadSessionRef: MutableRefObject<AgentManager['loadSession'] | null>
  onTaskCompleteRef: MutableRefObject<AgentManagerDeps['onTaskComplete']>
  setTaskStatuses: Dispatch<SetStateAction<Record<string, BackgroundTaskStatus>>>
  setCurrentTitle: Dispatch<SetStateAction<string>>
  setCurrentWorktree: Dispatch<SetStateAction<SessionWorktree | null>>
  setChatPanelRevision: Dispatch<SetStateAction<number>>
  syncSessionUI: (task: BackgroundTask) => Promise<void>
  pruneIdleTasks: (currentSessionId?: string) => void
  updateSessionTitle: (sessionId: string, title: string) => void
  refreshSessions: (opts?: { broadcast?: boolean }) => Promise<void>
}

/** Derives initial background task status for a freshly created server agent. */
export function deriveCreatedTaskStatus(agent: ServerAgent): BackgroundTaskStatus {
  if (agent.state.isStreaming) return 'running'
  if (agent.state.errorMessage) return 'error'
  return 'idle'
}

/** Derives background task status from a restored server snapshot and agent state. */
export function deriveRestoredTaskStatus(
  snapshotStatus: string | undefined,
  agent: ServerAgent,
): BackgroundTaskStatus {
  if (snapshotStatus === 'running' || agent.state.isStreaming) return 'running'
  if (agent.state.errorMessage) return 'error'
  if (snapshotStatus === 'aborted') return 'aborted'
  return 'idle'
}

/** Subscribes a BackgroundTask to server agent lifecycle, title, fork, and model state events. */
export function subscribeServerAgentTask(params: SubscribeServerAgentTaskParams): () => void {
  const {
    task,
    agent,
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
  } = params

  return agent.subscribe((event) => {
    if (event.type === 'agent_start') {
      task.status = 'running'
      task.startedAt = task.startedAt ?? new Date().toISOString()
      task.finishedAt = undefined
      setTaskStatuses((current) => ({ ...current, [task.sessionId]: task.status }))
    }

    if (event.type === 'message_end') {
      agent.state.messages = [...agent.state.messages]
    }

    if (event.type === 'agent_end') {
      const wasRunning = task.status === 'running'
      const endEvent = event as { status?: unknown; errorMessage?: unknown }
      task.status = endEvent.status === 'aborted'
        ? 'aborted'
        : endEvent.status === 'error' || endEvent.errorMessage || agent.state.errorMessage
          ? 'error'
          : 'idle'
      task.finishedAt = new Date().toISOString()
      touchAgentTask(task)
      setTaskStatuses((current) => ({ ...current, [task.sessionId]: task.status }))
      syncSessionUI(task).catch((err) => logger.error('Failed to sync session UI:', err))
      if (wasRunning) {
        onTaskCompleteRef.current?.(task.sessionId, task.title, task.status)
      }
      pruneIdleTasks(currentSessionIdRef.current)
      if (task.agent !== agentRef.current) {
        if (task.status === 'aborted' || task.status === 'error') pauseStoredMessageQueue(task.sessionId, task.status)
        else void drainStoredMessageQueue(task.sessionId, task.agent)
      }
    }

    if ((event as { type: string }).type === 'title_updated') {
      const titleEvent = event as unknown as { type: 'title_updated'; title: string }
      if (titleEvent.title) task.title = titleEvent.title
      if (task.sessionId === currentSessionIdRef.current && titleEvent.title) {
        currentTitleRef.current = titleEvent.title
        setCurrentTitle(titleEvent.title)
      }
      if (titleEvent.title) updateSessionTitle(task.sessionId, titleEvent.title)
    }

    if ((event as { type: string }).type === 'session_forked') {
      const forkEvent = event as unknown as {
        type: 'session_forked'
        targetSessionId?: string
        title?: string
        createdAt?: string
        scope?: ChatScope
        projectId?: string | null
      }
      if (!forkEvent.targetSessionId) return
      refreshSessions({ broadcast: true }).catch((err) => logger.error('Failed to refresh sessions:', err))
      void loadSessionRef.current?.(forkEvent.targetSessionId, {
        title: forkEvent.title,
        createdAt: forkEvent.createdAt,
        scope: forkEvent.scope,
        projectId: forkEvent.projectId ?? undefined,
      })
    }

    if ((event as { type: string }).type === 'worktree_updated') {
      const wtEvent = event as unknown as { type: 'worktree_updated'; worktree: SessionWorktree | null }
      task.worktree = wtEvent.worktree ?? null
      if (task.sessionId === currentSessionIdRef.current) {
        setCurrentWorktree(task.worktree)
      }
      refreshSessions({ broadcast: true }).catch((err) => logger.error('Failed to refresh sessions:', err))
    }

    if ((event as { type: string }).type === 'state') {
      const stateEvent = event as unknown as { type: 'state'; model?: Model<Api> | null; worktree?: SessionWorktree | null }
      if (stateEvent.worktree !== undefined) {
        task.worktree = stateEvent.worktree ?? null
        if (task.sessionId === currentSessionIdRef.current) setCurrentWorktree(task.worktree)
      }
      if (stateEvent.model && agentRef.current === agent) {
        const changed = JSON.stringify(activeModelRef.current ?? null) !== JSON.stringify(stateEvent.model)
        activeModelRef.current = stateEvent.model
        if (changed) setChatPanelRevision((current) => current + 1)
      }
    }
  })
}
