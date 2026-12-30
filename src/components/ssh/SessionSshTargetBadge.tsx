import { ChevronDown, RefreshCw, Shield, Unplug } from 'lucide-react'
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
  if (status === 'ready') return 'bg-[var(--success)]'
  if (status === 'connecting' || status === 'bootstrapping' || status === 'reconnecting' || status === 'verifying_host_key') {
    return 'bg-[var(--warning)] animate-pulse motion-reduce:animate-none'
  }
  if (status === 'error') return 'bg-destructive'
  return 'bg-muted-foreground/35'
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
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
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
        aria-expanded={menuOpen}
        aria-haspopup="menu"
        className={cn(
          'inline-flex h-7 max-w-[220px] items-center gap-1.5 rounded-full border border-[color-mix(in_oklab,var(--border)_85%,transparent)] bg-muted/45 px-2.5 text-xs text-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-muted',
          activeStatus?.status === 'error' && 'border-destructive/45 bg-destructive/10 text-destructive',
        )}
        title={`SSH: ${hostDisplayName}${activePath ? ` (${activePath})` : ''}`}
      >
        <span className={cn('size-1.5 shrink-0 rounded-full', statusDotClass(activeStatus?.status))} />
        <span className="truncate font-medium">{hostDisplayName}</span>
        {isReadOnly && (
          <span className="rounded-full bg-[color-mix(in_oklab,var(--warning)_15%,transparent)] px-1.5 py-0.5 text-[10px] font-medium leading-none text-[color-mix(in_oklab,var(--warning)_84%,var(--foreground))]">
            RO
          </span>
        )}
        <ChevronDown className={cn('size-3 shrink-0 text-muted-foreground transition-transform duration-(--quickforge-dur-fast)', menuOpen && 'rotate-180')} />
      </button>

      {menuOpen && (
        <div
          role="menu"
          className="quickforge-menu-in absolute left-0 top-full z-40 mt-1.5 w-72 origin-top-left rounded-xl border border-border bg-popover p-2 text-xs text-popover-foreground shadow-quickforge"
        >
          <div className="mb-1.5 rounded-lg bg-muted/45 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                <span className={cn('size-1.5 shrink-0 rounded-full', statusDotClass(activeStatus?.status))} />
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
              <div className="mt-1 text-[10.5px] text-muted-foreground">
                qf-remote #{activeStatus.daemon.hash.slice(0, 8)} · {activeStatus.daemon.transport} · pid {activeStatus.daemon.pid ?? '-'}
              </div>
            )}
            {activeStatus?.phase && activeStatus.status !== 'ready' && (
              <div className="mt-1 text-[11px] text-[color-mix(in_oklab,var(--warning)_84%,var(--foreground))]">
                {activeStatus.phase}
              </div>
            )}
            {(isReadOnly || isDisallowYolo) && (
              <div className="mt-1.5 flex items-center gap-1.5 text-[10.5px] text-[color-mix(in_oklab,var(--warning)_84%,var(--foreground))]">
                <Shield className="size-3 shrink-0" />
                <span>
                  {[isReadOnly ? t('sshReadOnlyBadge') : null, isDisallowYolo ? t('sshNoYoloBadge') : null]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
            )}
            <div className="mt-2.5 flex items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction(() => connectHost(activeHostId, { forceReconnect: activeStatus?.status === 'ready' }))}
                className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-lg border border-border bg-background px-2 text-[11.5px] transition-colors hover:bg-muted"
              >
                <RefreshCw className={cn('size-3', busy && 'animate-spin motion-reduce:animate-none')} />
                {activeStatus?.status === 'ready' ? t('sshReconnect') : t('sshConnect')}
              </button>
              {activeStatus?.status === 'ready' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(() => disconnectHost(activeHostId))}
                  className="inline-flex h-7 items-center justify-center gap-1 rounded-lg border border-border bg-background px-2 text-[11.5px] transition-colors hover:bg-muted"
                >
                  <Unplug className="size-3" />
                  {t('sshDisconnect')}
                </button>
              )}
            </div>
          </div>

          <div className="border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] pt-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false)
                requestSettingsTab('sshHosts')
              }}
              className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <span>{t('sshManageHosts')}</span>
            </button>
          </div>

          {actionError && (
            <div role="alert" className="mt-1.5 rounded-lg bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
              {actionError}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
