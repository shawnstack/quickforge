import { Check, ChevronDown, Monitor, Plus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { getActiveLanHost, switchActiveLanHost } from '@/lib/lan-host-context'
import { t } from '@/lib/i18n'
import { isRemoteQuickForgeClient } from '@/lib/mobile-server'
import { cn } from '@/lib/utils'
import { useLanPairingStore } from '@/stores/lan-pairing-store'
import { useUIStore } from '@/stores/ui-store'
import { sidebarHoverBgClass } from './sidebar-classes'

/**
 * 侧栏「项目」分组正上方的小电脑标识与局域网电脑切换器。
 * 严格单向：仅展示「本机」与已获得对方单向授权的局域网电脑列表。
 */
export function LanHostSwitcher({ sidebarOpen }: { sidebarOpen: boolean }) {
  const isExternalRemote = isRemoteQuickForgeClient()
  const activeRemoteHost = useMemo(() => getActiveLanHost(), [])
  const config = useLanPairingStore((s) => s.config)
  const connectedHosts = useLanPairingStore((s) => s.connectedHosts)
  const incomingRequests = useLanPairingStore((s) => s.incomingRequests)
  const minimizedRequestIds = useLanPairingStore((s) => s.minimizedRequestIds)
  const restoreIncoming = useLanPairingStore((s) => s.restoreIncoming)
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  const activeConnectedHosts = useMemo(
    () => connectedHosts.filter((host) => host.status === 'active'),
    [connectedHosts],
  )
  const minimizedPending = useMemo(
    () => incomingRequests.filter((item) => item.status === 'pending' && minimizedRequestIds.includes(item.id)),
    [incomingRequests, minimizedRequestIds],
  )

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  if (isExternalRemote || !sidebarOpen) return null

  const localName = config?.deviceName || t('lanPairingLocalComputer')
  const isViewingRemote = Boolean(activeRemoteHost)
  const displayName = isViewingRemote
    ? activeRemoteHost!.name
    : config?.deviceName
      ? `${t('lanPairingLocalComputer')} · ${config.deviceName}`
      : t('lanPairingLocalComputer')

  const openNetworkSettings = () => {
    setOpen(false)
    useUIStore.getState().requestSettingsTab('network')
  }

  return (
    <div ref={containerRef} className="relative mb-1.5">
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          aria-haspopup="menu"
          title={t('lanPairingSwitcherTitle')}
          className={cn(
            'group flex min-w-0 flex-1 items-center justify-between gap-1.5 rounded-lg border px-2 py-1.5 text-left text-[12.5px] leading-4 transition-[background-color,color,border-color] duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out)',
            isViewingRemote
              ? 'border-sky-500/30 bg-sky-500/10 font-medium text-foreground hover:bg-sky-500/15'
              : cn(
                  'border-transparent text-[color-mix(in_oklab,var(--foreground)_78%,transparent)] hover:text-foreground',
                  sidebarHoverBgClass,
                  open && 'border-[color-mix(in_oklab,var(--border)_75%,transparent)] bg-[var(--quickforge-sidebar-active-bg)] text-foreground',
                ),
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className={cn('relative inline-flex size-4 shrink-0 items-center justify-center', isViewingRemote ? 'text-sky-600 dark:text-sky-400' : 'text-muted-foreground group-hover:text-foreground')}>
              <Monitor className="size-4" />
              <span
                className={cn(
                  'absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-1 ring-[var(--quickforge-sidebar-bg)]',
                  isViewingRemote ? 'bg-sky-500' : 'bg-emerald-500',
                )}
              />
            </span>
            <span className="truncate">{displayName}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
            {!isViewingRemote && activeConnectedHosts.length > 0 ? (
              <span>+{activeConnectedHosts.length}</span>
            ) : null}
            <ChevronDown className={cn('size-3.5 transition-transform duration-(--quickforge-dur-fast)', open && 'rotate-180')} />
          </span>
        </button>

        {minimizedPending.length > 0 ? (
          <button
            type="button"
            onClick={() => restoreIncoming(minimizedPending[0].id)}
            title={t('lanPairingOpenApprovalModal')}
            className="inline-flex h-7 shrink-0 items-center rounded-lg border border-amber-500/35 bg-amber-500/12 px-1.5 text-[11px] font-medium text-amber-700 transition-colors hover:bg-amber-500/20 dark:text-amber-300"
          >
            {minimizedPending.length}
          </button>
        ) : null}
      </div>

      {open ? (
        <div
          role="menu"
          aria-label={t('lanPairingSwitcherTitle')}
          className="quickforge-menu-in absolute left-0 right-0 top-[calc(100%+4px)] z-40 origin-top rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-quickforge"
        >
          <div className="px-2 pb-1 pt-0.5 text-[11px] font-normal text-muted-foreground/80">
            {t('lanPairingSwitcherLocalGroup')}
          </div>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={!isViewingRemote}
            onClick={() => {
              setOpen(false)
              if (isViewingRemote) switchActiveLanHost(null)
            }}
            className={cn(
              'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted',
              !isViewingRemote && 'bg-muted/70 font-medium text-foreground',
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              <Monitor className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate">{t('lanPairingLocalComputer')} · {localName}</span>
            </span>
            {!isViewingRemote ? <Check className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" /> : null}
          </button>

          <div className="mt-1.5 px-2 pb-1 pt-0.5 text-[11px] font-normal text-muted-foreground/80">
            {t('lanPairingSwitcherRemoteGroup')}
          </div>

          {activeConnectedHosts.length > 0 ? (
            <div className="space-y-0.5">
              {activeConnectedHosts.map((host) => {
                const selected = activeRemoteHost?.id === host.id
                return (
                  <button
                    key={host.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    onClick={() => {
                      setOpen(false)
                      if (selected) return
                      switchActiveLanHost({
                        id: host.id,
                        peerInstanceId: host.peerInstanceId,
                        name: host.name,
                        platform: host.platform,
                        baseUrl: host.baseUrl,
                      })
                    }}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted',
                      selected && 'bg-muted/70 font-medium text-foreground',
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Monitor className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                      <span className="min-w-0">
                        <span className="block truncate leading-tight">{host.name}</span>
                        <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                          {host.baseUrl.replace(/^https?:\/\//, '')}
                        </span>
                      </span>
                    </span>
                    {selected ? (
                      <Check className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                    ) : (
                      <span
                        className={cn('size-2 shrink-0 rounded-full', host.online ? 'bg-emerald-500' : 'bg-muted-foreground/40')}
                        title={host.online ? t('lanPairingOnline') : t('lanPairingOffline')}
                      />
                    )}
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="px-2 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
              {t('lanPairingSwitcherEmptyHint')}
            </div>
          )}

          <div className="my-1.5 h-px bg-[color-mix(in_oklab,var(--border)_60%,transparent)]" />

          <button
            type="button"
            role="menuitem"
            onClick={openNetworkSettings}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Plus className="size-3.5 shrink-0" />
            <span>{t('lanPairingSwitcherPairAction')}</span>
          </button>
        </div>
      ) : null}
    </div>
  )
}
