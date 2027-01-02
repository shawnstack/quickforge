import { Laptop, Loader2, Monitor, Terminal } from 'lucide-react'
import { t } from '@/lib/i18n'
import type {
  LanConnectedHost,
  LanDiscoveredPeer,
  LanOutgoingPairRequest,
} from '@/lib/lan-pairing-api'

export function LanPlatformIcon({ platform }: { platform?: string }) {
  const lower = String(platform || '').toLowerCase()
  if (lower.includes('mac') || lower.includes('darwin')) return <Laptop className="size-4" />
  if (lower.includes('linux')) return <Terminal className="size-4" />
  return <Monitor className="size-4" />
}

const deviceRowClass =
  'quickforge-lan-device-row flex items-center justify-between gap-3 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-5 py-3 transition-colors duration-(--quickforge-dur-fast) last:border-b-0 hover:bg-accent/50'

/** 「附近」分段内容：手动输入地址、独立出站配对中条目与自动发现的附近 QuickForge 列表。 */
export function LanPairingNearbyTab({
  discoverable,
  discoveredPeers,
  outgoingRequests,
  activeHostByPeerId,
  activeLanHostId,
  showManualInput,
  manualAddress,
  onManualAddressChange,
  onSubmitManual,
  nowMs,
  busy,
  onInitiate,
  onCancelOutgoing,
  onSwitchHost,
}: {
  discoverable: boolean
  discoveredPeers: LanDiscoveredPeer[]
  outgoingRequests: LanOutgoingPairRequest[]
  activeHostByPeerId: Map<string, LanConnectedHost>
  activeLanHostId: string | undefined
  showManualInput: boolean
  manualAddress: string
  onManualAddressChange: (value: string) => void
  onSubmitManual: () => void
  nowMs: number
  busy: boolean
  onInitiate: (input: {
    targetBaseUrl: string
    targetInstanceId?: string
    targetName?: string
    targetPlatform?: string
  }) => void
  onCancelOutgoing: (id: string) => void
  onSwitchHost: (host: LanConnectedHost) => void
}) {
  const standaloneOutgoing = outgoingRequests.filter(
    (req) => req.status === 'pending'
      && !discoveredPeers.some((p) => p.instanceId === req.targetInstanceId || p.baseUrl === req.targetBaseUrl),
  )

  return (
    <div>
      {showManualInput ? (
        <div className="flex items-center gap-2 border-b border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-muted/25 px-5 py-2.5">
          <input
            type="text"
            className="quickforge-settings-input flex-1 font-mono"
            value={manualAddress}
            onChange={(event) => onManualAddressChange(event.currentTarget.value)}
            placeholder={t('lanPairingManualPlaceholder')}
            aria-label={t('lanPairingManualToggle')}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onSubmitManual()
            }}
          />
          <button
            type="button"
            disabled={busy || !manualAddress.trim()}
            onClick={onSubmitManual}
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
          const isCurrent = Boolean(existingHost && activeLanHostId === existingHost.id)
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
                  <div className="truncate text-[13px] font-medium text-foreground">{existingHost?.name || peer.name}</div>
                  <div className="mt-0.5 truncate text-xs text-muted-foreground">
                    <span className="font-mono">{peer.address}:{peer.port}</span>
                    {peer.platform ? ` · ${peer.platform}` : ''}
                  </div>
                </div>
              </div>
              <div className="quickforge-lan-device-actions flex shrink-0 items-center gap-1.5">
                {isCurrent ? (
                  <span className="px-2 text-xs text-muted-foreground">{t('lanPairingCurrentHost')}</span>
                ) : existingHost ? (
                  <button
                    type="button"
                    onClick={() => onSwitchHost(existingHost)}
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
  )
}
