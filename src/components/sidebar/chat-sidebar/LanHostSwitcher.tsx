import { Check, ChevronDown, Laptop, Monitor, Plus, Terminal } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { switchActiveLanHost, useActiveLanHost } from '@/lib/lan-host-context'
import { t } from '@/lib/i18n'
import { isRemoteQuickForgeClient } from '@/lib/mobile-server'
import { cn } from '@/lib/utils'
import { useLanPairingStore } from '@/stores/lan-pairing-store'
import { useUIStore } from '@/stores/ui-store'

function PlatformIcon({ platform, className = 'size-3.5' }: { platform?: string; className?: string }) {
  const lower = String(platform || '').toLowerCase()
  if (lower.includes('mac') || lower.includes('darwin')) return <Laptop className={className} />
  if (lower.includes('linux')) return <Terminal className={className} />
  return <Monitor className={className} />
}

/** 侧栏折叠态挂在品牌图标右下角的极简远程状态蓝点，避免 SidebarHeaderNav 直接调用 Hook。 */
export function LanHostCollapsedDot() {
  const activeRemoteHost = useActiveLanHost()
  if (!activeRemoteHost) return null
  return (
    <span
      title={activeRemoteHost.name}
      aria-hidden="true"
      className="absolute right-1 bottom-1 size-1.5 rounded-full bg-[var(--info)] ring-2 ring-[var(--quickforge-sidebar-bg)]"
    />
  )
}

/**
 * 侧栏顶行 Logo 旁的轻量电脑切换器（位置 A）。
 * 严格单向：仅展示「本机」与已获对方授权的局域网电脑，菜单经 Portal 定位防止侧栏裁切。
 */
export function LanHostSwitcher({
  sidebarOpen,
  variant = 'header',
}: {
  sidebarOpen: boolean
  variant?: 'header' | 'mobile'
}) {
  const isExternalRemote = isRemoteQuickForgeClient()
  const activeRemoteHost = useActiveLanHost()
  const config = useLanPairingStore((s) => s.config)
  const connectedHosts = useLanPairingStore((s) => s.connectedHosts)
  const incomingRequests = useLanPairingStore((s) => s.incomingRequests)
  const minimizedRequestIds = useLanPairingStore((s) => s.minimizedRequestIds)
  const restoreIncoming = useLanPairingStore((s) => s.restoreIncoming)
  const [open, setOpen] = useState(false)
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)

  const activeConnectedHosts = useMemo(
    () => connectedHosts.filter((host) => host.status === 'active'),
    [connectedHosts],
  )
  const minimizedPending = useMemo(
    () => incomingRequests.filter((item) => item.status === 'pending' && minimizedRequestIds.includes(item.id)),
    [incomingRequests, minimizedRequestIds],
  )

  const reposition = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const desiredWidth = variant === 'mobile' ? Math.max(rect.width, 232) : 232
    const width = Math.min(desiredWidth, window.innerWidth - 16)
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
    const top = Math.min(rect.bottom + 6, window.innerHeight - 16)
    setMenuPos({ top: Math.round(top), left: Math.round(left), width: Math.round(width) })
  }, [variant])

  useLayoutEffect(() => {
    if (!open) return undefined
    reposition()
    return undefined
  }, [open, reposition, activeConnectedHosts.length])

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', reposition)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', reposition)
    }
  }, [open, reposition])

  if (isExternalRemote || !sidebarOpen) return null

  const localName = config?.deviceName || t('lanPairingLocalComputer')
  const isViewingRemote = Boolean(activeRemoteHost)
  const displayName = isViewingRemote ? activeRemoteHost!.name : localName

  const openNetworkSettings = () => {
    setOpen(false)
    if (variant === 'mobile') useUIStore.getState().setMobileSidebarOpen(false)
    useUIStore.getState().requestSettingsTab('network')
  }

  const handleSelectHost = (next: Parameters<typeof switchActiveLanHost>[0]) => {
    setOpen(false)
    if (next === null) {
      if (isViewingRemote) switchActiveLanHost(null)
      return
    }
    if (activeRemoteHost?.id === next.id) return
    switchActiveLanHost(next)
  }

  const menuNode = open && menuPos ? createPortal(
    <div
      ref={popoverRef}
      role="menu"
      aria-label={t('lanPairingSwitcherTitle')}
      style={{ top: menuPos.top, left: menuPos.left, width: menuPos.width }}
      className="quickforge-menu-in fixed z-[80] origin-top-left rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-quickforge"
    >
      <button
        type="button"
        role="menuitemradio"
        aria-checked={!isViewingRemote}
        onClick={() => handleSelectHost(null)}
        className={cn(
          'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors duration-(--quickforge-dur-fast) hover:bg-muted',
          !isViewingRemote ? 'bg-muted/60 text-foreground' : 'text-foreground',
        )}
      >
        <Monitor className={cn('size-3.5 shrink-0', !isViewingRemote ? 'text-foreground' : 'text-muted-foreground')} />
        <span className={cn('min-w-0 flex-1 truncate', !isViewingRemote && 'font-medium')}>{localName}</span>
        <span className="shrink-0 text-[11px] text-muted-foreground">{t('lanPairingLocalComputer')}</span>
        {!isViewingRemote ? <Check className="size-3.5 shrink-0 text-foreground" /> : null}
      </button>

      {activeConnectedHosts.length > 0 ? (
        <>
          <div className="my-1 h-px bg-[color-mix(in_oklab,var(--border)_60%,transparent)]" />
          <div className="space-y-0.5">
            {activeConnectedHosts.map((host) => {
              const selected = activeRemoteHost?.id === host.id
              return (
                <button
                  key={host.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  onClick={() => handleSelectHost({
                    id: host.id,
                    peerInstanceId: host.peerInstanceId,
                    name: host.name,
                    platform: host.platform,
                    baseUrl: host.baseUrl,
                  })}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors duration-(--quickforge-dur-fast) hover:bg-muted',
                    selected ? 'bg-muted/60 text-foreground' : 'text-foreground',
                    !host.online && !selected && 'opacity-70',
                  )}
                >
                  <span className={cn('shrink-0', selected ? 'text-foreground' : 'text-muted-foreground')}>
                    <PlatformIcon platform={host.platform} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn('block truncate leading-tight', selected && 'font-medium')}>{host.name}</span>
                    <span className="mt-0.5 block truncate font-mono text-[10.5px] leading-tight text-muted-foreground">
                      {host.baseUrl.replace(/^https?:\/\//, '')}
                    </span>
                  </span>
                  {selected ? (
                    <Check className="size-3.5 shrink-0 text-[var(--info)]" />
                  ) : host.online ? (
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-[var(--success)]"
                      title={t('lanPairingOnline')}
                      aria-label={t('lanPairingOnline')}
                    />
                  ) : (
                    <span className="shrink-0 text-[11px] text-muted-foreground">{t('lanPairingOffline')}</span>
                  )}
                </button>
              )
            })}
          </div>
        </>
      ) : null}

      <div className="my-1 h-px bg-[color-mix(in_oklab,var(--border)_60%,transparent)]" />

      <button
        type="button"
        role="menuitem"
        onClick={openNetworkSettings}
        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-muted hover:text-foreground"
      >
        <Plus className="size-3.5 shrink-0" />
        <span>
          {activeConnectedHosts.length > 0
            ? t('lanPairingSwitcherManageAction')
            : t('lanPairingSwitcherPairAction')}
        </span>
      </button>
    </div>,
    document.body,
  ) : null

  return (
    <div className={cn('flex min-w-0 items-center gap-1', variant === 'mobile' ? 'w-full' : 'flex-1')}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`${t('lanPairingSwitcherTitle')}: ${displayName}`}
        title={isViewingRemote ? `${activeRemoteHost!.name} (${activeRemoteHost!.baseUrl.replace(/^https?:\/\//, '')})` : t('lanPairingSwitcherTitle')}
        className={cn(
          'inline-flex min-w-0 items-center gap-1.5 rounded-lg border border-transparent transition-[background-color,color,border-color,transform] duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out) active:scale-[0.97]',
          variant === 'mobile'
            ? 'min-h-[44px] flex-1 px-3 text-sm font-medium'
            : 'h-7 max-w-full px-1.5 text-[12.5px] font-medium',
          isViewingRemote
            ? 'border-[color-mix(in_oklab,var(--info)_22%,transparent)] bg-[color-mix(in_oklab,var(--info)_9%,transparent)] text-foreground hover:bg-[color-mix(in_oklab,var(--info)_14%,transparent)]'
            : cn(
                'text-[color-mix(in_oklab,var(--foreground)_78%,transparent)] hover:bg-[var(--quickforge-sidebar-hover-bg)] hover:text-foreground',
                open && 'bg-[var(--quickforge-sidebar-hover-bg)] text-foreground',
              ),
        )}
      >
        {isViewingRemote ? (
          <span className="size-1.5 shrink-0 rounded-full bg-[var(--info)]" aria-hidden="true" />
        ) : variant === 'mobile' ? (
          <Monitor className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        ) : null}
        <span className={cn('truncate', variant === 'mobile' && 'flex-1 text-left')}>{displayName}</span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform duration-(--quickforge-dur-fast)',
            open && 'rotate-180',
          )}
        />
      </button>

      {minimizedPending.length > 0 ? (
        <button
          type="button"
          onClick={() => restoreIncoming(minimizedPending[0].id)}
          title={t('lanPairingOpenApprovalModal')}
          aria-label={t('lanPairingOpenApprovalModal')}
          className={cn(
            'inline-flex shrink-0 items-center justify-center rounded-full bg-[color-mix(in_oklab,var(--warning)_18%,transparent)] text-[11px] font-semibold text-[color-mix(in_oklab,var(--warning)_85%,var(--foreground))] transition-colors duration-(--quickforge-dur-fast) hover:bg-[color-mix(in_oklab,var(--warning)_26%,transparent)] active:scale-[0.97]',
            variant === 'mobile' ? 'size-[44px] text-xs' : 'h-5 min-w-5 px-1.5',
          )}
        >
          {minimizedPending.length}
        </button>
      ) : null}

      {menuNode}
    </div>
  )
}
