import { useEffect, useLayoutEffect, useRef } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { t } from '@/lib/i18n'
import { createTerminalSession, deleteTerminalSession, sendTerminalInput } from './terminal-api'
import type { PendingTerminalCommand } from './terminal-api'
import type { TerminalCapabilities, TerminalSession, TerminalShellProfile } from './terminal-types'

type UseTerminalPendingCommandOptions = {
  pendingCommand?: PendingTerminalCommand | null
  onPendingCommandHandled?: (id: number) => void
  projectId?: string
  worktreePath?: string
  capabilities: TerminalCapabilities | null
  sessions: TerminalSession[]
  activeSession?: TerminalSession
  readySessionIds: Set<string>
  loading: boolean
  creating: boolean
  mountedRef: RefObject<boolean>
  setSessions: Dispatch<SetStateAction<TerminalSession[]>>
  setActiveSessionId: Dispatch<SetStateAction<string | undefined>>
  setError: Dispatch<SetStateAction<string | undefined>>
}

/** Generate a unique display name for a newly created terminal session. */
export function nextTerminalName(sessions: TerminalSession[], profile?: TerminalShellProfile) {
  const baseName = profile ? profile.name : 'Terminal'
  const used = new Set(sessions.map((session) => session.name))
  if (baseName !== 'Terminal' && !used.has(baseName)) return baseName
  let index = 1
  while (used.has(`${baseName} ${index}`)) index += 1
  return `${baseName} ${index}`
}

/** Resolve the requested or default shell profile from terminal capabilities. */
export function profileFromCapabilities(capabilities: TerminalCapabilities | null, profileId?: string) {
  const profiles = capabilities?.terminalShellProfiles || []
  const selectedId = profileId || capabilities?.defaultTerminalShellProfileId || ''
  return profiles.find((profile) => profile.id === selectedId) || profiles[0]
}

/** Coordinates session selection, creation, and input dispatch for queued terminal commands. */
export function useTerminalPendingCommand({
  pendingCommand,
  onPendingCommandHandled,
  projectId,
  worktreePath,
  capabilities,
  sessions,
  activeSession,
  readySessionIds,
  loading,
  creating,
  mountedRef,
  setSessions,
  setActiveSessionId,
  setError,
}: UseTerminalPendingCommandOptions) {
  const handledPendingCommandIdsRef = useRef<Set<number>>(new Set())
  const pendingCommandCreationIdsRef = useRef<Set<number>>(new Set())
  const pendingCommandSendingIdsRef = useRef<Set<number>>(new Set())
  const pendingCommandSessionIdsRef = useRef<Map<number, string>>(new Map())
  const activeProjectIdRef = useRef<string | undefined>(projectId)
  const projectEpochRef = useRef(0)

  useLayoutEffect(() => {
    if (activeProjectIdRef.current !== projectId) {
      activeProjectIdRef.current = projectId
      projectEpochRef.current += 1
    }
  }, [projectId])

  useEffect(() => {
    if (!pendingCommand) return
    if (handledPendingCommandIdsRef.current.has(pendingCommand.id)) return
    if (pendingCommandSessionIdsRef.current.has(pendingCommand.id)) return
    if (pendingCommandCreationIdsRef.current.has(pendingCommand.id)) return
    if (loading || creating || !capabilities) return
    const requestProjectId = projectId
    const requestEpoch = projectEpochRef.current
    const isCurrentProject = () => (
      mountedRef.current
      && projectEpochRef.current === requestEpoch
      && activeProjectIdRef.current === requestProjectId
    )
    if (!capabilities.enabled) {
      handledPendingCommandIdsRef.current.add(pendingCommand.id)
      window.setTimeout(() => {
        if (!isCurrentProject()) return
        setError(capabilities.reason || t('terminalUnavailable'))
        onPendingCommandHandled?.(pendingCommand.id)
      }, 0)
      return
    }

    const target = activeSession && !activeSession.exited ? activeSession : sessions.find((session) => !session.exited)
    if (target) {
      pendingCommandSessionIdsRef.current.set(pendingCommand.id, target.id)
      window.setTimeout(() => {
        if (isCurrentProject()) setActiveSessionId(target.id)
      }, 0)
      return
    }

    pendingCommandCreationIdsRef.current.add(pendingCommand.id)
    window.setTimeout(() => {
      if (isCurrentProject()) setError(undefined)
    }, 0)
    const profile = profileFromCapabilities(capabilities)
    createTerminalSession({
      projectId: requestProjectId,
      worktreePath,
      name: nextTerminalName(sessions, profile),
      cols: 120,
      rows: 30,
      shellProfileId: profile?.id,
      shellProfileName: profile?.name,
    }).then((session) => {
      if (!isCurrentProject()) {
        void deleteTerminalSession(session.id).catch(() => {})
        return
      }
      pendingCommandSessionIdsRef.current.set(pendingCommand.id, session.id)
      setSessions((current) => current.some((item) => item.id === session.id) ? current : [...current, session])
      setActiveSessionId(session.id)
    }).catch((err) => {
      if (!isCurrentProject()) return
      setError(err instanceof Error ? err.message : t('terminalCommandExecuteFailed'))
      handledPendingCommandIdsRef.current.add(pendingCommand.id)
      onPendingCommandHandled?.(pendingCommand.id)
    }).finally(() => {
      pendingCommandCreationIdsRef.current.delete(pendingCommand.id)
    })
  }, [activeSession, capabilities, creating, loading, mountedRef, onPendingCommandHandled, pendingCommand, projectId, sessions, setActiveSessionId, setError, setSessions, worktreePath])

  useEffect(() => {
    if (!pendingCommand) return
    if (handledPendingCommandIdsRef.current.has(pendingCommand.id)) return
    if (pendingCommandSendingIdsRef.current.has(pendingCommand.id)) return

    const targetSessionId = pendingCommandSessionIdsRef.current.get(pendingCommand.id)
    const target = targetSessionId
      ? sessions.find((session) => session.id === targetSessionId)
      : activeSession && !activeSession.exited ? activeSession : sessions.find((session) => !session.exited)
    if (!target || target.exited || !readySessionIds.has(target.id)) return

    const requestProjectId = projectId
    const requestEpoch = projectEpochRef.current
    const isCurrentProject = () => (
      mountedRef.current
      && projectEpochRef.current === requestEpoch
      && activeProjectIdRef.current === requestProjectId
    )
    pendingCommandSendingIdsRef.current.add(pendingCommand.id)
    window.setTimeout(() => {
      if (isCurrentProject()) {
        setActiveSessionId(target.id)
        setError(undefined)
      }
    }, 0)

    const sendCommand = async () => {
      try {
        if (pendingCommand.execute) {
          const lines = pendingCommand.command.split('\n')
          const parts = lines.flatMap((line, i) => i < lines.length - 1 ? [line, '\r'] : [line])
          parts.push('\r')
          await sendTerminalInput(target.id, parts.join(''))
        } else {
          await sendTerminalInput(target.id, pendingCommand.command)
        }
      } catch (err) {
        if (isCurrentProject()) setError(err instanceof Error ? err.message : t('terminalCommandExecuteFailed'))
      } finally {
        handledPendingCommandIdsRef.current.add(pendingCommand.id)
        pendingCommandSendingIdsRef.current.delete(pendingCommand.id)
        pendingCommandSessionIdsRef.current.delete(pendingCommand.id)
        if (mountedRef.current) onPendingCommandHandled?.(pendingCommand.id)
      }
    }

    void sendCommand()
  }, [activeSession, mountedRef, onPendingCommandHandled, pendingCommand, projectId, readySessionIds, sessions, setActiveSessionId, setError])
}
