import type { RefObject } from 'react'
import { ChevronDown, Loader2, Maximize2, Minimize2, Plus, SquareTerminal, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { TerminalConnectionState, TerminalConnectionStatus } from './terminal-connection'
import type { TerminalSession, TerminalShellProfile } from './terminal-types'

type TerminalDockHeaderProps = {
  displaySessions: TerminalSession[]
  activeSession?: TerminalSession
  connectionStates: Record<string, TerminalConnectionState>
  singlePanelSession: boolean
  isPanel: boolean
  shellMenuRef: RefObject<HTMLDivElement | null>
  shellMenuOpen: boolean
  shellProfiles: TerminalShellProfile[]
  defaultProfile?: TerminalShellProfile
  creating: boolean
  createDisabled: boolean
  fullscreen: boolean
  onSelectSession: (sessionId: string) => void
  onCloseSession: (sessionId: string) => void
  onCreateSession: (shellProfileId?: string) => void
  onToggleShellMenu: () => void
  onCloseShellMenu: () => void
  onToggleFullscreen: () => void
  onCollapse: () => void
}

type TerminalDockNoticeProps = {
  visibleError?: string
  visibleStatus?: string
  activeSession?: TerminalSession
  activeSessionUnavailable: boolean
  activeConnectionError?: string
  creating: boolean
  onStartNewTerminal: (sessionId: string) => void
  onCloseSession: (sessionId: string) => void
  onRetryConnection: (sessionId: string) => void
}

function connectionDotClassName(session: TerminalSession, status?: TerminalConnectionStatus) {
  if (session.exited || status === 'exited' || status === 'unavailable') return 'bg-muted-foreground/30'
  if (status === 'connected') return 'bg-emerald-500/80'
  if (status === 'connecting' || status === 'reconnecting') return 'bg-amber-500/80'
  return 'bg-muted-foreground/30'
}

/** Renders the terminal dock tab bar, shell launcher menu, and window controls. */
export function TerminalDockHeader({
  displaySessions,
  activeSession,
  connectionStates,
  singlePanelSession,
  isPanel,
  shellMenuRef,
  shellMenuOpen,
  shellProfiles,
  defaultProfile,
  creating,
  createDisabled,
  fullscreen,
  onSelectSession,
  onCloseSession,
  onCreateSession,
  onToggleShellMenu,
  onCloseShellMenu,
  onToggleFullscreen,
  onCollapse,
}: TerminalDockHeaderProps) {
  return (
    <div className="flex h-9 items-center gap-1 border-b border-border px-2">
      <SquareTerminal className="size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {displaySessions.map((session) => {
          const isActive = activeSession?.id === session.id
          const sessionHeaderClassName = cn(
            'flex max-w-44 shrink-0 items-center gap-1 rounded-md text-xs transition-colors',
            isActive
              ? 'bg-muted font-medium text-foreground'
              : 'text-muted-foreground hover:bg-muted hover:text-foreground',
          )
          if (singlePanelSession) {
            return (
              <div key={session.id} className={cn(sessionHeaderClassName, 'px-2 py-1')} title={`${session.name} — ${session.cwd}`}>
                <span className={cn('size-1.5 shrink-0 rounded-full', connectionDotClassName(session, connectionStates[session.id]?.status))} />
                <span className="truncate">{session.name}</span>
              </div>
            )
          }
          return (
            <div
              key={session.id}
              className={sessionHeaderClassName}
              data-active={isActive ? 'true' : 'false'}
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 py-1 pl-2 pr-0.5 text-left"
                onClick={() => onSelectSession(session.id)}
                aria-pressed={isActive}
                title={`${session.name} — ${session.cwd}`}
              >
                <span className={cn('size-1.5 shrink-0 rounded-full', connectionDotClassName(session, connectionStates[session.id]?.status))} />
                <span className="truncate">{session.name}</span>
              </button>
              <button
                type="button"
                className="mr-1 inline-flex shrink-0 cursor-pointer items-center justify-center rounded-sm p-0.5 text-muted-foreground opacity-70 transition-opacity hover:opacity-100 hover:text-foreground"
                onClick={(event) => {
                  event.stopPropagation()
                  onCloseSession(session.id)
                }}
                aria-label={t('terminalCloseSession', { name: session.name })}
              >
                <X className="size-3" />
              </button>
            </div>
          )
        })}
      </div>
      {singlePanelSession ? null : (
        <div className="relative shrink-0" ref={shellMenuRef}>
          <div className="flex items-center overflow-hidden rounded-md border border-border bg-background">
            <button
              type="button"
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
              onClick={() => onCreateSession()}
              disabled={createDisabled}
              title={defaultProfile ? t('terminalNewWithProfile', { name: defaultProfile.name }) : t('terminalNew')}
              aria-label={t('terminalNew')}
            >
              {creating ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
            </button>
            {shellProfiles.length > 0 ? (
              <button
                type="button"
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center border-l border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
                onClick={onToggleShellMenu}
                disabled={createDisabled}
                title={t('terminalSelectShell')}
                aria-label={t('terminalSelectShell')}
                aria-expanded={shellMenuOpen}
              >
                <ChevronDown className="size-3.5" />
              </button>
            ) : null}
          </div>
          {shellMenuOpen ? (
            <div className={cn(
              'quickforge-menu-in absolute right-0 z-30 w-64 overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-quickforge',
              isPanel ? 'top-9 origin-top-right' : 'bottom-9 origin-bottom-right',
            )}>
              <div className="px-2 pb-1.5 pt-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{t('terminalNewWith')}</div>
              {shellProfiles.map((profile) => {
                return (
                  <button
                    key={profile.id}
                    type="button"
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted"
                    onClick={() => {
                      onCloseShellMenu()
                      onCreateSession(profile.id)
                    }}
                  >
                    <span className="inline-flex size-5 shrink-0 items-center justify-center rounded bg-muted text-[10px] font-medium text-muted-foreground">
                      {profile.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-foreground">{profile.name}</span>
                      <span className="block truncate font-mono text-[11px] text-muted-foreground">{profile.command}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>
      )}
      {singlePanelSession ? null : (
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={onToggleFullscreen}
          title={fullscreen ? t('terminalExitFullscreen') : t('terminalFullscreen')}
          aria-label={fullscreen ? t('terminalExitFullscreen') : t('terminalFullscreen')}
        >
          {fullscreen ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
        </Button>
      )}
      <Button variant="ghost" size="icon" className={cn('size-7', isPanel && 'hidden')} onClick={onCollapse} title={t('terminalCollapse')} aria-label={t('terminalCollapse')}>
        <ChevronDown className="size-3.5" />
      </Button>
    </div>
  )
}

/** Renders the terminal connection error banner or transient connection status line. */
export function TerminalDockNotice({
  visibleError,
  visibleStatus,
  activeSession,
  activeSessionUnavailable,
  activeConnectionError,
  creating,
  onStartNewTerminal,
  onCloseSession,
  onRetryConnection,
}: TerminalDockNoticeProps) {
  if (visibleError) {
    return (
      <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-1.5 text-xs text-destructive">
        <span>{visibleError}</span>
        {activeSessionUnavailable && activeSession ? (
          <span className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              className="rounded px-1.5 py-0.5 font-medium"
              onClick={() => onStartNewTerminal(activeSession.id)}
              disabled={creating}
            >
              {t('terminalStartNew')}
            </button>
            <button
              type="button"
              className="rounded px-1.5 py-0.5 font-medium text-muted-foreground"
              onClick={() => onCloseSession(activeSession.id)}
            >
              {t('close')}
            </button>
          </span>
        ) : activeConnectionError && activeSession && !activeSession.exited ? (
          <button
            type="button"
            className="shrink-0 rounded px-1.5 py-0.5 font-medium text-destructive hover:bg-destructive/10"
            onClick={() => onRetryConnection(activeSession.id)}
          >
            {t('retry')}
          </button>
        ) : null}
      </div>
    )
  }

  if (visibleStatus) {
    return <div className="border-b border-border px-3 py-1.5 text-xs">{visibleStatus}</div>
  }

  return null
}
