import { Laptop, Monitor, Terminal } from 'lucide-react'
import { getDateLocale, t } from '@/lib/i18n'
import { switchActiveLanHost } from '@/lib/lan-host-context'
import type { LanAuthorizedClient, LanConnectedHost } from '@/lib/lan-pairing-api'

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

/** 严格单向拆分为两张清单：「我可连接的电脑」（出站）与「已授权接入本机」（入站）。 */
export function LanPairingDeviceLists({
  connectedHosts,
  authorizedClients,
  busy,
  onRemoveHost,
  onRevokeClient,
}: {
  connectedHosts: LanConnectedHost[]
  authorizedClients: LanAuthorizedClient[]
  busy: boolean
  onRemoveHost: (id: string, name: string) => void
  onRevokeClient: (id: string, name: string) => void
}) {
  return (
    <>
      <section className="quickforge-settings-section" aria-label={t('lanPairingConnectableTitle', { count: connectedHosts.length })}>
        <div className="quickforge-settings-list-header">
          <div>
            <div className="quickforge-settings-row-title">{t('lanPairingConnectableTitle', { count: connectedHosts.length })}</div>
            <div className="quickforge-settings-row-description">{t('lanPairingConnectableDesc')}</div>
          </div>
        </div>
        {connectedHosts.length === 0 ? (
          <div className="quickforge-settings-empty-row">{t('lanPairingNoConnectable')}</div>
        ) : (
          connectedHosts.map((host) => (
            <div key={host.id} className="flex items-center justify-between gap-3 border-b border-[color-mix(in_oklab,var(--border)_55%,transparent)] px-5 py-3 last:border-b-0">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-background text-sky-600 dark:text-sky-400">
                  <LanPlatformIcon platform={host.platform} />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-sm font-medium text-foreground">{host.name}</span>
                    {host.status === 'active' ? (
                      <span className={host.online
                        ? 'rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300'
                        : 'rounded-full border border-border/70 bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground'}
                      >
                        {host.online ? t('lanPairingOnline') : t('lanPairingOffline')}
                      </span>
                    ) : (
                      <span className="rounded-full border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-[11px] font-medium text-destructive">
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
              <div className="flex shrink-0 items-center gap-2">
                {host.status === 'active' ? (
                  <button
                    type="button"
                    onClick={() => switchActiveLanHost({
                      id: host.id, peerInstanceId: host.peerInstanceId,
                      name: host.name, platform: host.platform, baseUrl: host.baseUrl,
                    })}
                    className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
                  >
                    {t('lanPairingSwitchToHost')}
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onRemoveHost(host.id, host.name)}
                  className="quickforge-settings-button quickforge-settings-button-danger quickforge-settings-button-compact"
                >
                  {t('lanPairingRemoveHost')}
                </button>
              </div>
            </div>
          ))
        )}
      </section>

      <section className="quickforge-settings-section" aria-label={t('lanPairingAuthorizedTitle', { count: authorizedClients.length })}>
        <div className="quickforge-settings-list-header">
          <div>
            <div className="quickforge-settings-row-title">{t('lanPairingAuthorizedTitle', { count: authorizedClients.length })}</div>
            <div className="quickforge-settings-row-description">{t('lanPairingAuthorizedDesc')}</div>
          </div>
        </div>
        {authorizedClients.length === 0 ? (
          <div className="quickforge-settings-empty-row">{t('lanPairingNoAuthorized')}</div>
        ) : (
          authorizedClients.map((client) => (
            <div key={client.id} className="flex items-center justify-between gap-3 border-b border-[color-mix(in_oklab,var(--border)_55%,transparent)] px-5 py-3 last:border-b-0">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-background text-foreground/80">
                  <LanPlatformIcon platform={client.platform} />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-sm font-medium text-foreground">{client.deviceName}</span>
                    <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">
                      {t('lanPairingOneWayBadge')}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-xs text-muted-foreground">
                    <span className="font-mono">{client.address || t('lanAccessUnknownAddress')}</span>
                    {' · '}
                    <span>{t('lanAccessSignedInAt', { time: formatDate(client.issuedAt) })}</span>
                    {' · '}
                    <span>{client.expiresAt ? t('lanAccessExpiresAt', { time: formatDate(client.expiresAt) }) : t('lanPairingForever')}</span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => onRevokeClient(client.id, client.deviceName)}
                className="quickforge-settings-button quickforge-settings-button-danger quickforge-settings-button-compact shrink-0"
              >
                {t('lanPairingRevokeAuth')}
              </button>
            </div>
          ))
        )}
      </section>
    </>
  )
}
