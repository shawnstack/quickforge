import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { ProjectInfo } from '@/lib/types'
import { createTerminalSession, deleteTerminalSession, getTerminalCapabilities, listTerminalSessions } from './terminal-api'
import type { PendingTerminalCommand } from './terminal-api'
import { TerminalDockHeader, TerminalDockNotice } from './TerminalDockHeader'
import { TerminalPane } from './TerminalPane'
import type { TerminalConnectionState } from './terminal-connection'
import type { TerminalCapabilities, TerminalSession } from './terminal-types'
import { nextTerminalName, profileFromCapabilities, useTerminalPendingCommand } from './useTerminalPendingCommand'

type TerminalDockProps = {
  project?: ProjectInfo
  worktreePath?: string
  onCollapse: () => void
  pendingCommand?: PendingTerminalCommand | null
  onPendingCommandHandled?: (id: number) => void
  variant?: 'dock' | 'panel'
  singleSession?: boolean
  panelInstanceId?: string
  panelSessionId?: string
  onPanelSessionReady?: (sessionId: string) => void
}

const MIN_HEIGHT = 180
const MAX_HEIGHT_RATIO = 0.7
const DEFAULT_HEIGHT = 320

export function TerminalDock({ project, worktreePath, onCollapse, pendingCommand, onPendingCommandHandled, variant = 'dock', singleSession = false, panelInstanceId, panelSessionId, onPanelSessionReady }: TerminalDockProps) {
  const [capabilities, setCapabilities] = useState<TerminalCapabilities | null>(null)
  const [sessions, setSessions] = useState<TerminalSession[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string>()
  const [height, setHeight] = useState(DEFAULT_HEIGHT)
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string>()
  const [connectionErrors, setConnectionErrors] = useState<Record<string, string>>({})
  const [connectionStates, setConnectionStates] = useState<Record<string, TerminalConnectionState>>({})
  const [connectionRetryKeys, setConnectionRetryKeys] = useState<Record<string, number>>({})
  const [shellMenuOpen, setShellMenuOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const creatingRef = useRef(false)
  const createTokenRef = useRef(0)
  const panelSessionCreatedRef = useRef(false)
  const latestPendingCommandRef = useRef<PendingTerminalCommand | null | undefined>(pendingCommand)
  const mountedRef = useRef(true)
  const onPanelSessionReadyRef = useRef(onPanelSessionReady)
  const [readySessionIds, setReadySessionIds] = useState<Set<string>>(() => new Set())
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null)
  const shellMenuRef = useRef<HTMLDivElement | null>(null)
  const projectId = project?.id
  const activeProjectIdRef = useRef<string | undefined>(projectId)
  const projectEpochRef = useRef(0)
  const isPanelInstance = variant === 'panel' && Boolean(panelInstanceId)

  const activeSession = useMemo(
    () => sessions.find((session) => session.id === activeSessionId) ?? sessions[0],
    [activeSessionId, sessions],
  )

  useLayoutEffect(() => {
    if (activeProjectIdRef.current !== projectId) {
      activeProjectIdRef.current = projectId
      projectEpochRef.current += 1
    }
  }, [projectId])

  useEffect(() => {
    latestPendingCommandRef.current = pendingCommand
  }, [pendingCommand])

  useEffect(() => {
    onPanelSessionReadyRef.current = onPanelSessionReady
  }, [onPanelSessionReady])

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const isCurrentProjectRequest = useCallback(
    (requestEpoch: number, requestProjectId: string | undefined) => (
      mountedRef.current
      && projectEpochRef.current === requestEpoch
      && activeProjectIdRef.current === requestProjectId
    ),
    [],
  )

  const refreshSessions = useCallback(async () => {
    const requestProjectId = projectId
    const requestEpoch = projectEpochRef.current
    const payload = await listTerminalSessions(requestProjectId, worktreePath)
    if (!isCurrentProjectRequest(requestEpoch, requestProjectId)) return []
    setSessions(payload.sessions)
    setActiveSessionId((current) => {
      if (current && payload.sessions.some((session) => session.id === current)) return current
      return payload.sessions[0]?.id
    })
    return payload.sessions
  }, [isCurrentProjectRequest, projectId, worktreePath])

  const createSession = useCallback(async (existingSessions: TerminalSession[], shellProfileId?: string) => {
    if (creatingRef.current) return
    const requestProjectId = projectId
    const requestEpoch = projectEpochRef.current
    const requestToken = createTokenRef.current + 1
    createTokenRef.current = requestToken
    const profile = profileFromCapabilities(capabilities, shellProfileId)
    creatingRef.current = true
    setCreating(true)
    setError(undefined)
    try {
      const session = await createTerminalSession({
        projectId: requestProjectId,
        worktreePath,
        name: nextTerminalName(existingSessions, profile),
        cols: 120,
        rows: 30,
        shellProfileId: profile?.id,
        shellProfileName: profile?.name,
      })
      if (!isCurrentProjectRequest(requestEpoch, requestProjectId)) {
        void deleteTerminalSession(session.id).catch(() => {})
        return
      }
      setSessions((current) => [...current, session])
      setActiveSessionId(session.id)
      if (isPanelInstance) onPanelSessionReadyRef.current?.(session.id)
    } catch (err) {
      if (isCurrentProjectRequest(requestEpoch, requestProjectId)) {
        setError(err instanceof Error ? err.message : t('terminalCreateFailed'))
      }
    } finally {
      if (createTokenRef.current === requestToken) {
        creatingRef.current = false
        if (mountedRef.current) setCreating(false)
      }
    }
  }, [capabilities, isCurrentProjectRequest, isPanelInstance, projectId, worktreePath])

  useEffect(() => {
    let disposed = false
    const load = async () => {
      creatingRef.current = false
      setCreating(false)
      setLoading(true)
      setError(undefined)
      try {
        const [nextCapabilities, payload] = await Promise.all([getTerminalCapabilities(), listTerminalSessions(projectId, worktreePath)])
        if (disposed) return
        setCapabilities(nextCapabilities)
        if (nextCapabilities.enabled && isPanelInstance && panelSessionId && payload.sessions.some((session) => session.id === panelSessionId)) {
          panelSessionCreatedRef.current = true
          setSessions(payload.sessions)
          setActiveSessionId(panelSessionId)
          return
        }
        if (nextCapabilities.enabled && isPanelInstance && !panelSessionCreatedRef.current) {
          panelSessionCreatedRef.current = true
          const defaultProfile = profileFromCapabilities(nextCapabilities)
          try {
            const session = await createTerminalSession({
              projectId,
              worktreePath,
              name: nextTerminalName(payload.sessions, defaultProfile),
              cols: 120,
              rows: 30,
              shellProfileId: defaultProfile?.id,
              shellProfileName: defaultProfile?.name,
            })
            if (disposed) {
              void deleteTerminalSession(session.id).catch(() => {})
              return
            }
            setSessions([...payload.sessions, session])
            setActiveSessionId(session.id)
            onPanelSessionReadyRef.current?.(session.id)
            return
          } catch (err) {
            if (!disposed) setError(err instanceof Error ? err.message : t('terminalCreateFailed'))
          }
        }
        setSessions(payload.sessions)
        setActiveSessionId(payload.sessions[0]?.id)
        if (nextCapabilities.enabled && payload.sessions.length === 0 && !latestPendingCommandRef.current) {
          const defaultProfile = profileFromCapabilities(nextCapabilities)
          createTerminalSession({
            projectId,
            worktreePath,
            name: nextTerminalName([], defaultProfile),
            cols: 120,
            rows: 30,
            shellProfileId: defaultProfile?.id,
            shellProfileName: defaultProfile?.name,
          }).then((session) => {
            if (disposed) {
              void deleteTerminalSession(session.id).catch(() => {})
              return
            }
            setSessions([session])
            setActiveSessionId(session.id)
          }).catch((err) => {
            if (!disposed) setError(err instanceof Error ? err.message : t('terminalCreateFailed'))
          })
        }
      } catch (err) {
        if (!disposed) setError(err instanceof Error ? err.message : t('terminalUnavailable'))
      } finally {
        if (!disposed) setLoading(false)
      }
    }

    void load()

    return () => { disposed = true }
  }, [isPanelInstance, panelSessionId, projectId, worktreePath])

  useEffect(() => {
    if (!shellMenuOpen) return undefined
    const handlePointerDown = (event: PointerEvent) => {
      if (!shellMenuRef.current?.contains(event.target as Node)) setShellMenuOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShellMenuOpen(false)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [shellMenuOpen])

  useEffect(() => {
    if (!fullscreen) return undefined
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setFullscreen(false)
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [fullscreen])

  useTerminalPendingCommand({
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
  })

  const closeSession = async (sessionId: string) => {
    const requestProjectId = projectId
    const requestEpoch = projectEpochRef.current
    setError(undefined)
    setConnectionErrors((current) => {
      if (!current[sessionId]) return current
      const next = { ...current }
      delete next[sessionId]
      return next
    })
    setConnectionStates((current) => {
      if (!current[sessionId]) return current
      const next = { ...current }
      delete next[sessionId]
      return next
    })
    setConnectionRetryKeys((current) => {
      if (current[sessionId] === undefined) return current
      const next = { ...current }
      delete next[sessionId]
      return next
    })
    const remaining = sessions.filter((session) => session.id !== sessionId)
    setSessions(remaining)
    if (activeSessionId === sessionId) setActiveSessionId(remaining[0]?.id)
    try {
      await deleteTerminalSession(sessionId)
    } catch (err) {
      if (!isCurrentProjectRequest(requestEpoch, requestProjectId)) return
      setError(err instanceof Error ? err.message : t('terminalCloseFailed'))
      void refreshSessions().catch(() => {})
    }
  }

  const markExited = useCallback((sessionId: string) => {
    setSessions((current) => current.map((session) => (
      session.id === sessionId ? { ...session, exited: true } : session
    )))
    setReadySessionIds((current) => {
      if (!current.has(sessionId)) return current
      const next = new Set(current)
      next.delete(sessionId)
      return next
    })
  }, [])

  const handleTerminalReady = useCallback((sessionId: string) => {
    setReadySessionIds((current) => {
      if (current.has(sessionId)) return current
      const next = new Set(current)
      next.add(sessionId)
      return next
    })
  }, [])

  const handleConnectionError = useCallback((sessionId: string, message?: string) => {
    setConnectionErrors((current) => {
      if (!message) {
        if (!current[sessionId]) return current
        const next = { ...current }
        delete next[sessionId]
        return next
      }
      if (current[sessionId] === message) return current
      return { ...current, [sessionId]: message }
    })
  }, [])

  const handleConnectionState = useCallback((sessionId: string, state: TerminalConnectionState) => {
    setConnectionStates((current) => {
      const existing = current[sessionId]
      if (existing?.status === state.status && existing.reconnectAttempt === state.reconnectAttempt) return current
      return { ...current, [sessionId]: state }
    })
  }, [])

  const retryConnection = useCallback((sessionId: string) => {
    setConnectionErrors((current) => {
      if (!current[sessionId]) return current
      const next = { ...current }
      delete next[sessionId]
      return next
    })
    setConnectionRetryKeys((current) => ({ ...current, [sessionId]: (current[sessionId] || 0) + 1 }))
  }, [])

  const startNewTerminal = async (sessionId: string) => {
    const requestProjectId = projectId
    const requestEpoch = projectEpochRef.current
    const remaining = sessions.filter((session) => session.id !== sessionId)
    await closeSession(sessionId)
    if (!isCurrentProjectRequest(requestEpoch, requestProjectId)) return
    await createSession(remaining)
  }

  const startDragging = (event: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = { startY: event.clientY, startHeight: height }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const drag = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = dragRef.current
    if (!start) return
    const maxHeight = Math.max(MIN_HEIGHT, Math.floor(window.innerHeight * MAX_HEIGHT_RATIO))
    const nextHeight = Math.min(maxHeight, Math.max(MIN_HEIGHT, start.startHeight + start.startY - event.clientY))
    setHeight(nextHeight)
  }

  const stopDragging = (event: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = null
    try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { return }
  }

  const shellProfiles = capabilities?.terminalShellProfiles || []
  const defaultProfileId = capabilities?.defaultTerminalShellProfileId || ''
  const defaultProfile = shellProfiles.find((profile) => profile.id === defaultProfileId) || shellProfiles[0]
  const maxSessionsReached = Boolean(capabilities && sessions.length >= capabilities.maxSessions)
  const createDisabled = creating || maxSessionsReached
  const activeConnectionError = activeSession ? connectionErrors[activeSession.id] : undefined
  const activeConnectionState = activeSession ? connectionStates[activeSession.id] : undefined
  const activeSessionUnavailable = activeConnectionState?.status === 'unavailable'
  const activeConnectionStatusText = activeConnectionState?.status === 'connecting'
    ? t('terminalConnecting')
    : activeConnectionState?.status === 'reconnecting'
      ? t('terminalReconnecting', { attempt: activeConnectionState.reconnectAttempt || 1, max: 3 })
      : undefined
  const displaySessions = isPanelInstance && activeSession ? [activeSession] : sessions
  const visibleError = error ?? activeConnectionError
  const visibleStatus = visibleError ? undefined : activeConnectionStatusText
  const connectionNoticeVisible = Boolean(visibleError || visibleStatus)
  const isPanel = variant === 'panel'
  const singlePanelSession = isPanel && singleSession
  const terminalBodyHeight = isPanel
    ? undefined
    : fullscreen
      ? connectionNoticeVisible ? 'calc(100% - 4.25rem)' : 'calc(100% - 2.25rem)'
      : connectionNoticeVisible ? height - 72 : height - 45

  return (
    <div
      className={cn(
        isPanel ? 'flex min-h-0 flex-1 flex-col bg-background' : 'shrink-0 border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background',
        fullscreen && 'quickforge-terminal-fullscreen z-40 flex flex-col border-t-0',
      )}
      style={fullscreen || isPanel ? undefined : { height }}
    >
      {!fullscreen && !isPanel ? (
        <div
          className="h-1 cursor-row-resize bg-transparent"
          onPointerDown={startDragging}
          onPointerMove={drag}
          onPointerUp={stopDragging}
          onPointerCancel={stopDragging}
        />
      ) : null}
      <TerminalDockHeader
        displaySessions={displaySessions}
        activeSession={activeSession}
        connectionStates={connectionStates}
        singlePanelSession={singlePanelSession}
        isPanel={isPanel}
        shellMenuRef={shellMenuRef}
        shellMenuOpen={shellMenuOpen}
        shellProfiles={shellProfiles}
        defaultProfile={defaultProfile}
        creating={creating}
        createDisabled={createDisabled}
        fullscreen={fullscreen}
        onSelectSession={setActiveSessionId}
        onCloseSession={(sessionId) => void closeSession(sessionId)}
        onCreateSession={(shellProfileId) => void createSession(sessions, shellProfileId)}
        onToggleShellMenu={() => setShellMenuOpen((open) => !open)}
        onCloseShellMenu={() => setShellMenuOpen(false)}
        onToggleFullscreen={() => setFullscreen((value) => !value)}
        onCollapse={onCollapse}
      />
      <TerminalDockNotice
        visibleError={visibleError}
        visibleStatus={visibleStatus}
        activeSession={activeSession}
        activeSessionUnavailable={activeSessionUnavailable}
        activeConnectionError={activeConnectionError}
        creating={creating}
        onStartNewTerminal={(sessionId) => void startNewTerminal(sessionId)}
        onCloseSession={(sessionId) => void closeSession(sessionId)}
        onRetryConnection={retryConnection}
      />
      <div className={cn('min-h-0 bg-background', isPanel && 'flex-1')} style={terminalBodyHeight === undefined ? undefined : { height: terminalBodyHeight }}>
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs">
            <Loader2 className="size-4 animate-spin" /> {t('terminalStarting')}
          </div>
        ) : capabilities && !capabilities.enabled ? (
          <div className="flex h-full items-center justify-center px-4 text-center text-xs">
            {capabilities.reason || t('terminalUnavailable')}
          </div>
        ) : sessions.length === 0 ? (
          <div className="flex h-full items-center justify-center text-xs">
            {t('terminalNoSessions')}
          </div>
        ) : (
          sessions.map((session) => (
            <TerminalPane
              key={session.id}
              session={session}
              active={session.id === activeSession?.id}
              height={fullscreen ? window.innerHeight - 36 : isPanel ? 0 : height}
              retryKey={connectionRetryKeys[session.id] || 0}
              onReady={handleTerminalReady}
              onExited={markExited}
              onConnectionError={handleConnectionError}
              onConnectionState={handleConnectionState}
            />
          ))
        )}
      </div>
    </div>
  )
}
