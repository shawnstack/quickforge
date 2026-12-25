import { ChevronDown, RefreshCw, Server, Shield, Unplug } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { useSshStore } from '@/stores/ssh-store'
import { useUIStore } from '@/stores/ui-store'
import type { SshConnectionState, SshExecutionTarget, SshRemoteInfo } from '@/lib/ssh-types'
import { t } from '@/lib/i18n'

type SessionSshTargetBadgeProps = {
  remote?: SshRemoteInfo | null
  projectRemote?: SshExecutionTarget | null
}

function statusDotClass(status?: SshConnectionState): string {
  if (status === 'ready') return 'bg-emerald-500'
  if (status === 'connecting' || status === 'bootstrapping' || status === 'reconnecting' || status === 'verifying_host_key') {
    return 'bg-amber-500 animate-pulse'
  }
  if (status === 'error') return 'bg-destructive'
  return 'bg-muted-foreground/30'
}

/** Header capsule displaying the active SSH remote project host and live daemon state. */
export function SessionSshTargetBadge({
  remote,
  projectRemote,
}: SessionSshTargetBadgeProps) {
  const hosts = useSshStore((s) => s.hosts)
  const statuses = useSshStore((s) => s.statuses)
  const loaded = useSshStore((s) => s.loaded)
  const loadHosts = useSshStore((s) => s.loadHosts)
  const connectHost = useSshStore((s) => s.connectHost)
  const disconnectHost = useSshStore((s) => s.disconnectHost)
  const requestSettingsTab = useUIStore((s) => s.requestSettingsTab)

  const [menuOpen, setMenuOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const activeHostId = remote?.hostId || projectRemote?.hostId || null
  const activeHost = activeHostId ? hosts.find((h) => h.id === activeHostId) : null
  const activeStatus = activeHostId ? statuses[activeHostId] : null
  const activePath = remote?.remotePath || projectRemote?.remotePath || ''

  useEffect(() => {
    if (!loaded && activeHostId) {
      void loadHosts()
    }
  }, [loaded, activeHostId, loadHosts])

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (ev: MouseEvent) => {
      if (!rootRef.current?.contains(ev.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [menuOpen])

  useEffect(() => {
    if (!activeHostId) return undefined
    return useSshStore.getState().startEventStream()
  }, [activeHostId])

  const [prevScope, setPrevScope] = useState({ hostId: activeHostId, path: activePath })
  if (prevScope.hostId !== activeHostId || prevScope.path !== activePath) {
    setPrevScope({ hostId: activeHostId, path: activePath })
    if (menuOpen) setMenuOpen(false)
    if (actionError !== null) setActionError(null)
  }

  if (!activeHostId) return null

  const runAction = async (fn: () => Promise<void> | void) => {
    setBusy(true)
    setActionError(null)
    try {
      await fn()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const hostDisplayName = remote?.hostName || activeHost?.name || activeHostId
  const isReadOnly = Boolean(remote?.readOnly || activeHost?.readOnly)
  const isDisallowYolo = Boolean(remote?.disallowYolo || activeHost?.disallowYolo)

  return (
    <div ref={rootRef} className="relative flex items-center">
      <button
        type="button"
        onClick={() => setMenuOpen((v) => !v)}
        className={cn(
          'inline-flex h-7 max-w-[260px] items-center gap-1.5 rounded-md border border-border bg-muted/30 px-2 text-xs text-foreground transition-colors hover:bg-muted',
          activeStatus?.status === 'error' && 'border-destructive/50 text-destructive',
        )}
        title={`SSH: ${hostDisplayName} (${activePath})`}
      >
        <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', statusDotClass(activeStatus?.status))} />
        <Server className="h-3 w-3 shrink-0 text-muted-foreground" />
        <span className="truncate font-medium">{hostDisplayName}</span>
        {activePath && (
          <span className="hidden truncate font-mono text-[11px] text-muted-foreground sm:inline">
            :{activePath}
          </span>
        )}
        {isReadOnly && (
          <span className="rounded bg-amber-500/15 px-1 text-[10px] font-medium text-amber-600 dark:text-amber-400">
            RO
          </span>
        )}
        <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
      </button>

      {menuOpen && (
        <div className="absolute left-0 top-full z-40 mt-1.5 w-72 rounded-lg border border-border bg-popover p-2 text-xs shadow-md">
          <div className="mb-2 rounded-md bg-muted/50 p-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                <span className={cn('h-2 w-2 shrink-0 rounded-full', statusDotClass(activeStatus?.status))} />
                <span className="truncate">{hostDisplayName}</span>
              </div>
              <span className="text-[11px] text-muted-foreground">
                {activeStatus?.status || 'disconnected'}
              </span>
            </div>
            <div className="mt-1 truncate font-mono text-[11px] text-muted-foreground">
              {remote?.username || activeHost?.username}@{remote?.host || activeHost?.host}:{activePath}
            </div>
            {activeStatus?.daemon && (
              <div className="mt-1 text-[10px] text-muted-foreground">
                qf-remote #{activeStatus.daemon.hash.slice(0, 8)} · {activeStatus.daemon.transport} · pid {activeStatus.daemon.pid ?? '-'}
              </div>
            )}
            {activeStatus?.phase && activeStatus.status !== 'ready' && (
              <div className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                {activeStatus.phase}
              </div>
            )}
            {(isReadOnly || isDisallowYolo) && (
              <div className="mt-1.5 flex items-center gap-1.5 text-[10px] text-amber-600 dark:text-amber-400">
                <Shield className="h-3 w-3" />
                <span>
                  {[isReadOnly ? t('sshReadOnlyBadge') : null, isDisallowYolo ? t('sshNoYoloBadge') : null]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
            )}
            <div className="mt-2 flex items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction(() => connectHost(activeHostId, { forceReconnect: activeStatus?.status === 'ready' }))}
                className="inline-flex flex-1 items-center justify-center gap-1 rounded border border-border bg-background px-2 py-1 text-[11px] hover:bg-muted"
              >
                <RefreshCw className={cn('h-3 w-3', busy && 'animate-spin')} />
                {activeStatus?.status === 'ready' ? t('sshReconnect') : t('sshConnect')}
              </button>
              {activeStatus?.status === 'ready' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(() => disconnectHost(activeHostId))}
                  className="inline-flex items-center justify-center gap-1 rounded border border-border bg-background px-2 py-1 text-[11px] hover:bg-muted"
                >
                  <Unplug className="h-3 w-3" />
                  {t('sshDisconnect')}
                </button>
              )}
            </div>
          </div>

          <div className="border-t border-border pt-1.5">
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false)
                requestSettingsTab('sshHosts')
              }}
              className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <span>{t('sshManageHosts')}</span>
            </button>
          </div>

          {actionError && (
            <div className="mt-1.5 rounded bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
              {actionError}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
