import { Laptop, Loader2, Monitor, RefreshCw, Terminal, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { getDateLocale, t } from '@/lib/i18n'
import { switchActiveLanHost, useActiveLanHost } from '@/lib/lan-host-context'
import type {
  LanAuthorizedClient,
  LanConnectedHost,
  LanDiscoveredPeer,
  LanOutgoingPairRequest,
} from '@/lib/lan-pairing-api'
import { cn } from '@/lib/utils'
import { useUIStore } from '@/stores/ui-store'

export type LanDevicesTab = 'connectable' | 'nearby' | 'authorized'

function formatDate(value?: string | null) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return new Intl.DateTimeFormat(getDateLocale(), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

export function LanPlatformIcon({ platform }: { platform?: string }) {
  const lower = String(platform || '').toLowerCase()
  if (lower.includes('mac') || lower.includes('darwin')) return <Laptop className="size-4" />
  if (lower.includes('linux')) return <Terminal className="size-4" />
  return <Monitor className="size-4" />
}

const deviceRowClass =
  'flex items-center justify-between gap-3 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-5 py-3 transition-colors duration-(--quickforge-dur-fast) last:border-b-0 hover:bg-accent/50'

const subtleDangerBtnClass =
  'inline-flex h-7 items-center justify-center rounded-lg px-2 text-xs text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-destructive/10 hover:text-destructive disabled:opacity-45'

const subtleDangerIconBtnClass =
  'inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-destructive/10 hover:text-destructive disabled:opacity-45'

/** 局域网电脑统一管理卡片：用 Segmented 分段承接「可连接 / 附近 / 已授权本机」三个视图。 */
export function LanPairingDeviceLists({
  activeTab,
  onTabChange,
  discoverable,
  discoveredPeers,
  connectedHosts,
  authorizedClients,
  outgoingRequests,
  nowMs,
  busy,
  scanning,
  onScanNow,
  onInitiate,
  onCancelOutgoing,
  onRemoveHost,
  onRevokeClient,
}: {
  activeTab: LanDevicesTab
  onTabChange: (tab: LanDevicesTab) => void
  discoverable: boolean
  discoveredPeers: LanDiscoveredPeer[]
  connectedHosts: LanConnectedHost[]
  authorizedClients: LanAuthorizedClient[]
  outgoingRequests: LanOutgoingPairRequest[]
  nowMs: number
  busy: boolean
  scanning: boolean
  onScanNow: () => void
  onInitiate: (input: {
    targetBaseUrl: string
    targetInstanceId?: string
    targetName?: string
    targetPlatform?: string
  }) => void
  onCancelOutgoing: (id: string) => void
  onRemoveHost: (id: string, name: string) => void
  onRevokeClient: (id: string, name: string) => void
}) {
  const activeLanHost = useActiveLanHost()
  const [showManualInput, setShowManualInput] = useState(false)
  const [manualAddress, setManualAddress] = useState('')

  const activeHostByPeerId = new Map(
    connectedHosts.filter((h) => h.status === 'active').map((h) => [h.peerInstanceId, h]),
  )
  const standaloneOutgoing = outgoingRequests.filter(
    (req) => req.status === 'pending'
      && !discoveredPeers.some((p) => p.instanceId === req.targetInstanceId || p.baseUrl === req.targetBaseUrl),
  )
  const nearbyCount = discoverable ? discoveredPeers.length : 0

  const handleSwitchHost = (host: LanConnectedHost) => {
    switchActiveLanHost({
      id: host.id,
      peerInstanceId: host.peerInstanceId,
      name: host.name,
      platform: host.platform,
      baseUrl: host.baseUrl,
    })
    useUIStore.getState().setSettingsDialogOpen(false)
  }

  const submitManual = () => {
    const trimmed = manualAddress.trim()
    if (!trimmed) return
    onInitiate({ targetBaseUrl: trimmed })
    setManualAddress('')
  }

  return (
    <section className="quickforge-settings-section" aria-label={t('lanPairingGroupTitle')}>
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-4 py-2.5">
        <div className="quickforge-settings-segmented" role="tablist" aria-label={t('lanPairingGroupTitle')}>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'connectable'}
            onClick={() => onTabChange('connectable')}
            className={cn(
              'quickforge-settings-segmented-option inline-flex items-center gap-1.5',
              activeTab === 'connectable' && 'quickforge-settings-segmented-option-active',
            )}
          >
            <span>{t('lanPairingTabConnectable')}</span>
            <span className="text-[11px] tabular-nums text-muted-foreground">{connectedHosts.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'nearby'}
            onClick={() => onTabChange('nearby')}
            className={cn(
              'quickforge-settings-segmented-option inline-flex items-center gap-1.5',
              activeTab === 'nearby' && 'quickforge-settings-segmented-option-active',
            )}
          >
            <span>{t('lanPairingTabNearby')}</span>
            <span className="text-[11px] tabular-nums text-muted-foreground">{nearbyCount}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'authorized'}
            onClick={() => onTabChange('authorized')}
            className={cn(
              'quickforge-settings-segmented-option inline-flex items-center gap-1.5',
              activeTab === 'authorized' && 'quickforge-settings-segmented-option-active',
            )}
          >
            <span>{t('lanPairingTabAuthorized')}</span>
            <span className="text-[11px] tabular-nums text-muted-foreground">{authorizedClients.length}</span>
          </button>
        </div>

        {activeTab === 'nearby' ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy || !discoverable}
              onClick={onScanNow}
              aria-label={t('lanPairingRescan')}
              title={t('lanPairingRescan')}
              className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-muted hover:text-foreground disabled:opacity-45"
            >
              <RefreshCw className={cn('size-3.5', scanning && 'animate-spin motion-reduce:animate-none')} />
            </button>
            <button
              type="button"
              onClick={() => setShowManualInput((prev) => !prev)}
              className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
            >
              {showManualInput ? t('lanPairingManualCollapse') : t('lanPairingManualToggle')}
            </button>
          </div>
        ) : null}
      </div>

      {activeTab === 'connectable' ? (
        connectedHosts.length === 0 ? (
          <div className="px-5 py-7 text-center text-xs text-muted-foreground">
            <span>{t('lanPairingNoConnectable')}</span>
            <button
              type="button"
              onClick={() => onTabChange('nearby')}
              className="ml-2 text-foreground underline underline-offset-4 transition-opacity hover:opacity-80"
            >
              {t('lanPairingViewNearby')}
            </button>
          </div>
        ) : (
          <div>
            {connectedHosts.map((host) => {
              const isCurrent = activeLanHost?.id === host.id
              return (
                <div key={host.id} className={deviceRowClass}>
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-foreground">
                      <LanPlatformIcon platform={host.platform} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-foreground">{host.name}</span>
                        {host.status === 'active' ? (
                          <span
                            className={cn(
                              'size-1.5 shrink-0 rounded-full',
                              host.online ? 'bg-[var(--success)]' : 'bg-muted-foreground/30',
                            )}
                            title={host.online ? t('lanPairingOnline') : t('lanPairingOffline')}
                            aria-label={host.online ? t('lanPairingOnline') : t('lanPairingOffline')}
                          />
                        ) : (
                          <span className="text-[11.5px] text-destructive">
                            {host.status === 'revoked' ? t('lanPairingRevokedStatus') : t('lanPairingExpiredStatus')}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">
                        <span className="font-mono">{host.baseUrl.replace(/^https?:\/\//, '')}</span>
                        {' · '}
                        <span>{host.expiresAt ? t('lanAccessExpiresAt', { time: formatDate(host.expiresAt) }) : t('lanPairingForever')}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {isCurrent ? (
                      <span className="px-2 text-xs text-muted-foreground">{t('lanPairingCurrentHost')}</span>
                    ) : host.status === 'active' ? (
                      <button
                        type="button"
                        onClick={() => handleSwitchHost(host)}
                        className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
                      >
                        {t('lanPairingSwitchToHost')}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onRemoveHost(host.id, host.name)}
                      title={t('lanPairingRemoveHost')}
                      aria-label={`${t('lanPairingRemoveHost')} ${host.name}`}
                      className={subtleDangerIconBtnClass}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )
      ) : null}

      {activeTab === 'nearby' ? (
        <div>
          {showManualInput ? (
            <div className="flex items-center gap-2 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-muted/25 px-5 py-2.5">
              <input
                type="text"
                className="quickforge-settings-input flex-1 font-mono"
                value={manualAddress}
                onChange={(event) => setManualAddress(event.currentTarget.value)}
                placeholder={t('lanPairingManualPlaceholder')}
                aria-label={t('lanPairingManualToggle')}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') submitManual()
                }}
              />
              <button
                type="button"
                disabled={busy || !manualAddress.trim()}
                onClick={submitManual}
                className="quickforge-settings-button quickforge-settings-button-primary quickforge-settings-button-compact"
              >
                {t('lanPairingInitiate')}
              </button>
            </div>
          ) : null}

          {standaloneOutgoing.map((req) => {
            const remainingSec = Math.max(0, Math.ceil((Date.parse(req.expiresAt) - nowMs) / 1000))
            return (
              <div key={req.id} className={deviceRowClass}>
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-foreground">
                    <LanPlatformIcon platform={req.targetPlatform} />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium text-foreground">{req.targetName}</div>
                    <div className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                      {req.targetBaseUrl.replace(/^https?:\/\//, '')}
                    </div>
                  </div>
                </div>
                <div className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-[color-mix(in_oklab,var(--info)_24%,transparent)] bg-[color-mix(in_oklab,var(--info)_7%,transparent)] py-1 pr-1.5 pl-2.5">
                  <Loader2 className="size-3.5 shrink-0 animate-spin text-[var(--info)] motion-reduce:animate-none" />
                  <span className="font-mono text-sm font-semibold tracking-[0.14em] text-foreground">{req.sasCode}</span>
                  <span className="text-xs tabular-nums text-[var(--info)]">{remainingSec}s</span>
                  <button
                    type="button"
                    onClick={() => onCancelOutgoing(req.id)}
                    className="rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    {t('cancel')}
                  </button>
                </div>
              </div>
            )
          })}

          {!discoverable ? (
            <div className="px-5 py-7 text-center text-xs text-muted-foreground">
              {t('lanPairingDiscoverDisabledHint')}
            </div>
          ) : discoveredPeers.length === 0 && standaloneOutgoing.length === 0 ? (
            <div className="px-5 py-7 text-center text-xs text-muted-foreground">
              {t('lanPairingNoNearby')}
            </div>
          ) : (
            discoveredPeers.map((peer) => {
              const existingHost = activeHostByPeerId.get(peer.instanceId)
              const isCurrent = Boolean(existingHost && activeLanHost?.id === existingHost.id)
              const pendingOut = outgoingRequests.find(
                (req) => req.status === 'pending' && (req.targetInstanceId === peer.instanceId || req.targetBaseUrl === peer.baseUrl),
              )
              const remainingSec = pendingOut ? Math.max(0, Math.ceil((Date.parse(pendingOut.expiresAt) - nowMs) / 1000)) : 0
              return (
                <div key={peer.instanceId} className={deviceRowClass}>
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-foreground">
                      <LanPlatformIcon platform={peer.platform} />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium text-foreground">{peer.name}</div>
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">
                        <span className="font-mono">{peer.address}:{peer.port}</span>
                        {peer.platform ? ` · ${peer.platform}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {isCurrent ? (
                      <span className="px-2 text-xs text-muted-foreground">{t('lanPairingCurrentHost')}</span>
                    ) : existingHost ? (
                      <button
                        type="button"
                        onClick={() => handleSwitchHost(existingHost)}
                        className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
                      >
                        {t('lanPairingSwitchToHost')}
                      </button>
                    ) : pendingOut ? (
                      <div className="inline-flex items-center gap-2 rounded-lg border border-[color-mix(in_oklab,var(--info)_24%,transparent)] bg-[color-mix(in_oklab,var(--info)_7%,transparent)] py-1 pr-1.5 pl-2.5">
                        <Loader2 className="size-3.5 shrink-0 animate-spin text-[var(--info)] motion-reduce:animate-none" />
                        <span className="font-mono text-sm font-semibold tracking-[0.14em] text-foreground">{pendingOut.sasCode}</span>
                        <span className="text-xs tabular-nums text-[var(--info)]">{remainingSec}s</span>
                        <button
                          type="button"
                          onClick={() => onCancelOutgoing(pendingOut.id)}
                          className="rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          {t('cancel')}
                        </button>
                      </div>
                    ) : !peer.allowRequests ? (
                      <span className="px-1.5 text-xs text-muted-foreground">{t('lanPairingNotAccepting')}</span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onInitiate({
                          targetBaseUrl: peer.baseUrl,
                          targetInstanceId: peer.instanceId,
                          targetName: peer.name,
                          targetPlatform: peer.platform,
                        })}
                        className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
                      >
                        {t('lanPairingInitiate')}
                      </button>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      ) : null}

      {activeTab === 'authorized' ? (
        authorizedClients.length === 0 ? (
          <div className="px-5 py-7 text-center text-xs text-muted-foreground">
            {t('lanPairingNoAuthorized')}
          </div>
        ) : (
          <div>
            {authorizedClients.map((client) => (
              <div key={client.id} className={deviceRowClass}>
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-foreground">
                    <LanPlatformIcon platform={client.platform} />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium text-foreground">{client.deviceName}</div>
                    <div className="mt-0.5 truncate text-xs text-muted-foreground">
                      <span className="font-mono">{client.address || t('lanAccessUnknownAddress')}</span>
                      {' · '}
                      <span>{client.expiresAt ? t('lanAccessExpiresAt', { time: formatDate(client.expiresAt) }) : t('lanPairingForever')}</span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onRevokeClient(client.id, client.deviceName)}
                  className={subtleDangerBtnClass}
                >
                  {t('lanPairingRevokeAuth')}
                </button>
              </div>
            ))}
          </div>
        )
      ) : null}
    </section>
  )
}
