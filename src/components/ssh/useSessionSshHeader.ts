import { useCallback, useEffect, useRef, useState } from 'react'
import { agentAccessModeFromYoloMode, agentAccessModeToYoloMode, normalizeAgentAccessMode, type AgentAccessMode } from '@/lib/agent-access-mode'
import { updateSessionExecutionTargetApi } from '@/lib/ssh-api'
import type { SshExecutionTarget, SshRemoteInfo } from '@/lib/ssh-types'
import type { ProjectInfo } from '@/lib/types'
import { useAgentAccessModeStore } from '@/stores/agent-access-mode-store'

type SessionSshAgentState = {
  executionTarget?: SshExecutionTarget | null
  remote?: SshRemoteInfo | null
  accessMode?: AgentAccessMode
  yoloMode?: boolean
}

type SessionSshAgentLike = {
  currentSessionId?: string
  agent?: {
    state?: unknown
    subscribe?: (listener: (event: unknown) => void) => () => void
    subscribeEvents?: (listener: (event: unknown) => void) => () => void
  } | null
}

type ExecutionTargetUpdatedEvent = {
  type?: unknown
  executionTarget?: SshExecutionTarget | null
  remote?: SshRemoteInfo | null
  accessMode?: unknown
  yoloMode?: unknown
}

type SyncedSessionSshState = {
  sessionId: string | undefined
  agent: SessionSshAgentLike['agent']
  executionTarget: SshExecutionTarget | null
  remote: SshRemoteInfo | null
}

/** Derive ConversationHeader SSH props and target switcher callback from the active agent session. */
export function useSessionSshHeader(
  agentManager: SessionSshAgentLike,
  headerProject: ProjectInfo | undefined,
  isCurrentBotSession: boolean,
) {
  const currentSessionId = agentManager.currentSessionId
  const agent = agentManager.agent ?? null
  const state = agent?.state as SessionSshAgentState | undefined

  const [syncedState, setSyncedState] = useState<SyncedSessionSshState | null>(null)
  const latestSessionIdRef = useRef(currentSessionId)
  const latestAgentRef = useRef(agent)
  const requestSeqRef = useRef(0)

  useEffect(() => {
    latestSessionIdRef.current = currentSessionId
    latestAgentRef.current = agent
  }, [agent, currentSessionId])

  useEffect(() => {
    if (!agent) return
    const handleEvent = (rawEvent: unknown) => {
      const event = rawEvent as ExecutionTargetUpdatedEvent | null
      if (!event || event.type !== 'execution_target_updated') return
      const nextExecutionTarget = event.executionTarget ?? null
      const nextRemote = event.remote ?? null
      setSyncedState({
        sessionId: currentSessionId,
        agent,
        executionTarget: nextExecutionTarget,
        remote: nextRemote,
      })
      if (event.accessMode !== undefined || event.yoloMode !== undefined) {
        const nextAccessMode = normalizeAgentAccessMode(event.accessMode, agentAccessModeFromYoloMode(event.yoloMode))
        useAgentAccessModeStore.getState().setAgentAccessMode(nextAccessMode)
      }
    }
    if (typeof agent.subscribeEvents === 'function') {
      return agent.subscribeEvents(handleEvent)
    }
    if (typeof agent.subscribe === 'function') {
      return agent.subscribe(handleEvent)
    }
    return undefined
  }, [agent, currentSessionId])

  const hasSynced = syncedState !== null
    && syncedState.sessionId === currentSessionId
    && syncedState.agent === agent
  const sshRemote = hasSynced ? syncedState.remote : (state?.remote ?? null)
  const sshExecutionTarget = hasSynced
    ? syncedState.executionTarget
    : (state?.executionTarget ?? headerProject?.remote ?? null)

  const handleChangeSshExecutionTarget = useCallback(async (target: SshExecutionTarget | null) => {
    if (!currentSessionId) return
    const requestSeq = ++requestSeqRef.current
    const res = await updateSessionExecutionTargetApi(currentSessionId, target)
    if (requestSeq !== requestSeqRef.current || latestSessionIdRef.current !== currentSessionId) {
      return
    }
    const nextExecutionTarget = res.executionTarget ?? null
    const nextRemote = (res.remote as SshRemoteInfo | null) ?? null
    const nextAccessMode = normalizeAgentAccessMode(res.accessMode, agentAccessModeFromYoloMode(res.yoloMode))
    const activeAgent = latestAgentRef.current
    if (activeAgent?.state && typeof activeAgent.state === 'object') {
      const mutableState = activeAgent.state as SessionSshAgentState
      mutableState.executionTarget = nextExecutionTarget
      mutableState.remote = nextRemote
      mutableState.accessMode = nextAccessMode
      mutableState.yoloMode = agentAccessModeToYoloMode(nextAccessMode)
    }
    useAgentAccessModeStore.getState().setAgentAccessMode(nextAccessMode)
    setSyncedState({
      sessionId: currentSessionId,
      agent: activeAgent,
      executionTarget: nextExecutionTarget,
      remote: nextRemote,
    })
  }, [currentSessionId])

  return {
    sshRemote,
    sshExecutionTarget,
    onChangeSshExecutionTarget: currentSessionId && !isCurrentBotSession ? handleChangeSshExecutionTarget : undefined,
  }
}
