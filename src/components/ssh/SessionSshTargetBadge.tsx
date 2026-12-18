import { ChevronDown, Laptop, PlugZap, RefreshCw, Server, Shield, Unplug } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { useSshSettings } from '@/lib/ssh-settings'
import { useSshStore } from '@/stores/ssh-store'
import { useUIStore } from '@/stores/ui-store'
import type { SshConnectionState, SshExecutionTarget, SshRemoteInfo } from '@/lib/ssh-types'
import { SshRemoteDirectoryDialog } from './SshRemoteDirectoryDialog'
import { t } from '@/lib/i18n'

type SessionSshTargetBadgeProps = {
  remote?: SshRemoteInfo | null
  executionTarget?: SshExecutionTarget | null
  canSwitch?: boolean
  onChangeTarget?: (target: SshExecutionTarget | null) => Promise<void> | void
}

function statusDotClass(status?: SshConnectionState): string {
  if (status === 'ready') return 'bg-emerald-500'
  if (status === 'connecting' || status === 'bootstrapping' || status === 'reconnecting' || status === 'verifying_host_key') {
    return 'bg-amber-500 animate-pulse'
  }
  if (status === 'error') return 'bg-destructive'
  return 'bg-muted-foreground/30'
}

/** Header capsule displaying the active SSH host, live daemon state, and session target switcher. */
export function SessionSshTargetBadge({
  remote,
  executionTarget,
  canSwitch = false,
  onChangeTarget,
}: SessionSshTargetBadgeProps) {
  const { enabled: sshEnabled } = useSshSettings()
  const hosts = useSshStore((s) => s.hosts)
  const statuses = useSshStore((s) => s.statuses)
  const loaded = useSshStore((s) => s.loaded)
  const loadHosts = useSshStore((s) => s.loadHosts)
  const connectHost = useSshStore((s) => s.connectHost)
  const disconnectHost = useSshStore((s) => s.disconnectHost)
  const requestSettingsTab = useUIStore((s) => s.requestSettingsTab)

  const [menuOpen, setMenuOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!loaded && (menuOpen || remote || executionTarget)) {
      void loadHosts()
    }
  }, [loaded, menuOpen, remote, executionTarget, loadHosts])

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (ev: MouseEvent) => {
      if (!rootRef.current?.contains(ev.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [menuOpen])

  const activeHostId = remote?.hostId || executionTarget?.hostId || null
  const activeHost = activeHostId ? hosts.find((h) => h.id === activeHostId) : null
  const activeStatus = activeHostId ? statuses[activeHostId] : null
  const activePath = remote?.remotePath || executionTarget?.remotePath || ''

  useEffect(() => {
    if (!activeHostId) return undefined
    return useSshStore.getState().startEventStream()
  }, [activeHostId])

  const [prevScope, setPrevScope] = useState({
    hostId: activeHostId,
    path: activePath,
    onChangeTarget,
    sshEnabled,
  })
  if (
    prevScope.hostId !== activeHostId
    || prevScope.path !== activePath
    || prevScope.onChangeTarget !== onChangeTarget
    || prevScope.sshEnabled !== sshEnabled
  ) {
    setPrevScope({ hostId: activeHostId, path: activePath, onChangeTarget, sshEnabled })
    if (!sshEnabled && pickerOpen) setPickerOpen(false)
    if (
      prevScope.hostId !== activeHostId
      || prevScope.path !== activePath
      || prevScope.onChangeTarget !== onChangeTarget
      || (!sshEnabled && !activeHostId)
    ) {
      if (menuOpen) setMenuOpen(false)
      if (actionError !== null) setActionError(null)
    }
  }

  if (!activeHostId && (!sshEnabled || !canSwitch)) return null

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

  return (
    <div ref={rootRef} className="relative flex items-center">
      {activeHostId ? (
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          className={cn(
            'inline-flex h-7 max-w-[260px] items-center gap-1.5 rounded-md border border-border bg-muted/30 px-2 text-xs text-foreground transition-colors hover:bg-muted',
            activeStatus?.status === 'error' && 'border-destructive/50 text-destructive',
          )}
          title={`SSH: ${remote?.hostName || activeHost?.name || activeHostId} (${activePath})`}
        >
          <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', statusDotClass(activeStatus?.status))} />
          <Server className="h-3 w-3 shrink-0 text-muted-foreground" />
          <span className="truncate font-medium">
            {remote?.hostName || activeHost?.name || activeHostId}
          </span>
          {activePath && (
            <span className="hidden truncate font-mono text-[11px] text-muted-foreground sm:inline">
              :{activePath}
            </span>
          )}
          {(remote?.readOnly || activeHost?.readOnly) && (
            <span className="rounded bg-amber-500/15 px-1 text-[10px] font-medium text-amber-600 dark:text-amber-400">
              RO
            </span>
          )}
          <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          title={t('sshSwitchExecutionTarget')}
        >
          <Server className="h-3.5 w-3.5" />
          <span className="hidden md:inline">SSH</span>
        </button>
      )}

      {menuOpen && (
        <div className="absolute left-0 top-full z-40 mt-1.5 w-72 rounded-lg border border-border bg-popover p-2 text-xs shadow-md">
          {activeHostId && (
            <div className="mb-2 rounded-md bg-muted/50 p-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                  <span className={cn('h-2 w-2 shrink-0 rounded-full', statusDotClass(activeStatus?.status))} />
                  <span className="truncate">{remote?.hostName || activeHost?.name || activeHostId}</span>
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
              {(remote?.readOnly || remote?.disallowYolo) && (
                <div className="mt-1.5 flex items-center gap-1.5 text-[10px] text-amber-600 dark:text-amber-400">
                  <Shield className="h-3 w-3" />
                  <span>
                    {[remote?.readOnly ? t('sshReadOnlyBadge') : null, remote?.disallowYolo ? t('sshNoYoloBadge') : null]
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
          )}

          {canSwitch && onChangeTarget && (sshEnabled || activeHostId) && (
            <div className="space-y-1">
              {sshEnabled && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setMenuOpen(false)
                    setPickerOpen(true)
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-foreground hover:bg-muted"
                >
                  <PlugZap className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>{activeHostId ? t('sshChangeSessionTarget') : t('sshRunOnRemoteHost')}</span>
                </button>
              )}
              {activeHostId && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(async () => {
                    await onChangeTarget(null)
                    setMenuOpen(false)
                  })}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-foreground hover:bg-muted"
                >
                  <Laptop className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>{t('sshSwitchBackToLocal')}</span>
                </button>
              )}
            </div>
          )}

          <div className="mt-1.5 border-t border-border pt-1.5">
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

      <SshRemoteDirectoryDialog
        open={sshEnabled && pickerOpen}
        mode="session"
        initialHostId={activeHostId || undefined}
        initialRemotePath={activePath || undefined}
        onClose={() => setPickerOpen(false)}
        onConfirm={async (selection) => {
          await onChangeTarget?.({
            type: 'ssh',
            hostId: selection.hostId,
            remotePath: selection.remotePath,
          })
        }}
      />
    </div>
  )
}
