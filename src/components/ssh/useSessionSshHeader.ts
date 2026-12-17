import { useCallback } from 'react'
import { updateSessionExecutionTargetApi } from '@/lib/ssh-api'
import type { SshExecutionTarget, SshRemoteInfo } from '@/lib/ssh-types'
import type { ProjectInfo } from '@/lib/types'

type SessionSshAgentLike = {
  currentSessionId?: string
  agent?: { state?: unknown } | null
}

/** Derive ConversationHeader SSH props and target switcher callback from the active agent session. */
export function useSessionSshHeader(
  agentManager: SessionSshAgentLike,
  headerProject: ProjectInfo | undefined,
  isCurrentBotSession: boolean,
) {
  const currentSessionId = agentManager.currentSessionId
  const state = agentManager.agent?.state as
    | { executionTarget?: SshExecutionTarget | null; remote?: SshRemoteInfo | null }
    | undefined
  const sshRemote = state?.remote ?? null
  const sshExecutionTarget = state?.executionTarget ?? headerProject?.remote ?? null
  const handleChangeSshExecutionTarget = useCallback(async (target: SshExecutionTarget | null) => {
    if (!currentSessionId) return
    await updateSessionExecutionTargetApi(currentSessionId, target)
  }, [currentSessionId])

  return {
    sshRemote,
    sshExecutionTarget,
    onChangeSshExecutionTarget: currentSessionId && !isCurrentBotSession ? handleChangeSshExecutionTarget : undefined,
  }
}
