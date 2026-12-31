import { Check, Laptop, Monitor, Pencil, RefreshCw, Terminal, Trash2, X } from 'lucide-react'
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
import { LanPairingNearbyTab } from './LanPairingNearbyTab'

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

const subtleIconBtnClass =
  'inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-muted hover:text-foreground disabled:opacity-45'

const subtleDangerBtnClass =
  'inline-flex h-7 items-center justify-center rounded-lg px-2 text-xs text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-destructive/10 hover:text-destructive disabled:opacity-45'

const subtleDangerIconBtnClass =
  'inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-destructive/10 hover:text-destructive disabled:opacity-45'

type EditingAliasTarget = {
  kind: 'host' | 'client'
  id: string
  originalName: string
}

function AliasEditInput({
  value,
  disabled,
  onChange,
  onSubmit,
  onCancel,
}: {
  value: string
  disabled: boolean
  onChange: (next: string) => void
  onSubmit: () => void
  onCancel: () => void
}) {
  return (
    <input
      type="text"
      maxLength={64}
      autoFocus
      autoComplete="off"
      spellCheck={false}
      value={value}
      disabled={disabled}
      placeholder={t('lanPairingAliasPlaceholder')}
      aria-label={t('lanPairingEditAlias')}
      onChange={(event) => onChange(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') onSubmit()
        else if (event.key === 'Escape') onCancel()
      }}
      className="quickforge-settings-input h-7 w-full max-w-[220px] px-2 text-xs"
    />
  )
}

function AliasEditActions({
  busy,
  canSave,
  onSave,
  onCancel,
}: {
  busy: boolean
  canSave: boolean
  onSave: () => void
  onCancel: () => void
}) {
  return (
    <>
      <button
        type="button"
        disabled={busy || !canSave}
        onClick={onSave}
        title={t('lanPairingSaveAlias')}
        aria-label={t('lanPairingSaveAlias')}
        className="inline-flex size-7 items-center justify-center rounded-lg bg-foreground text-background transition-opacity duration-(--quickforge-dur-fast) hover:opacity-90 disabled:opacity-45"
      >
        <Check className="size-3.5" />
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={onCancel}
        title={t('lanPairingCancelEdit')}
        aria-label={t('lanPairingCancelEdit')}
        className={subtleIconBtnClass}
      >
        <X className="size-3.5" />
      </button>
    </>
  )
}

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
  onRenameHost,
  onRevokeClient,
  onRenameClient,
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
  onRenameHost: (id: string, name: string) => Promise<boolean>
  onRevokeClient: (id: string, name: string) => void
  onRenameClient: (id: string, deviceName: string) => Promise<boolean>
}) {
  const activeLanHost = useActiveLanHost()
  const [showManualInput, setShowManualInput] = useState(false)
  const [manualAddress, setManualAddress] = useState('')
  const [editingTarget, setEditingTarget] = useState<EditingAliasTarget | null>(null)
  const [editingValue, setEditingValue] = useState('')

  const startEditing = (kind: 'host' | 'client', id: string, currentName: string) => {
    setEditingTarget({ kind, id, originalName: currentName })
    setEditingValue(currentName)
  }

  const cancelEditing = () => {
    setEditingTarget(null)
    setEditingValue('')
  }

  const submitEditing = async () => {
    if (!editingTarget || busy) return
    const trimmed = editingValue.trim()
    if (!trimmed) return
    if (trimmed === editingTarget.originalName.trim()) {
      cancelEditing()
      return
    }
    const ok = editingTarget.kind === 'host'
      ? await onRenameHost(editingTarget.id, trimmed)
      : await onRenameClient(editingTarget.id, trimmed)
    if (ok) cancelEditing()
  }

  const handleTabChange = (tab: LanDevicesTab) => {
    cancelEditing()
    onTabChange(tab)
  }

  const activeHostByPeerId = new Map(
    connectedHosts.filter((h) => h.status === 'active').map((h) => [h.peerInstanceId, h]),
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
            onClick={() => handleTabChange('connectable')}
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
            onClick={() => handleTabChange('nearby')}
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
            onClick={() => handleTabChange('authorized')}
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
              className={subtleIconBtnClass}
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
              onClick={() => handleTabChange('nearby')}
              className="ml-2 text-foreground underline underline-offset-4 transition-opacity hover:opacity-80"
            >
              {t('lanPairingViewNearby')}
            </button>
          </div>
        ) : (
          <div>
            {connectedHosts.map((host) => {
              const isCurrent = activeLanHost?.id === host.id
              const isEditing = editingTarget?.kind === 'host' && editingTarget.id === host.id
              return (
                <div key={host.id} className={deviceRowClass}>
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-foreground">
                      <LanPlatformIcon platform={host.platform} />
                    </div>
                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <AliasEditInput
                          value={editingValue}
                          disabled={busy}
                          onChange={setEditingValue}
                          onSubmit={() => void submitEditing()}
                          onCancel={cancelEditing}
                        />
                      ) : (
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
                      )}
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">
                        <span className="font-mono">{host.baseUrl.replace(/^https?:\/\//, '')}</span>
                        {' · '}
                        <span>{host.expiresAt ? t('lanAccessExpiresAt', { time: formatDate(host.expiresAt) }) : t('lanPairingForever')}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {isEditing ? (
                      <AliasEditActions
                        busy={busy}
                        canSave={Boolean(editingValue.trim())}
                        onSave={() => void submitEditing()}
                        onCancel={cancelEditing}
                      />
                    ) : (
                      <>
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
                          onClick={() => startEditing('host', host.id, host.name)}
                          title={t('lanPairingEditAlias')}
                          aria-label={`${t('lanPairingEditAlias')} ${host.name}`}
                          className={subtleIconBtnClass}
                        >
                          <Pencil className="size-3.5" />
                        </button>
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
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )
      ) : null}

      {activeTab === 'nearby' ? (
        <LanPairingNearbyTab
          discoverable={discoverable}
          discoveredPeers={discoveredPeers}
          outgoingRequests={outgoingRequests}
          activeHostByPeerId={activeHostByPeerId}
          activeLanHostId={activeLanHost?.id}
          showManualInput={showManualInput}
          manualAddress={manualAddress}
          onManualAddressChange={setManualAddress}
          onSubmitManual={submitManual}
          nowMs={nowMs}
          busy={busy}
          onInitiate={onInitiate}
          onCancelOutgoing={onCancelOutgoing}
          onSwitchHost={handleSwitchHost}
        />
      ) : null}

      {activeTab === 'authorized' ? (
        authorizedClients.length === 0 ? (
          <div className="px-5 py-7 text-center text-xs text-muted-foreground">
            {t('lanPairingNoAuthorized')}
          </div>
        ) : (
          <div>
            {authorizedClients.map((client) => {
              const isEditing = editingTarget?.kind === 'client' && editingTarget.id === client.id
              return (
                <div key={client.id} className={deviceRowClass}>
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-foreground">
                      <LanPlatformIcon platform={client.platform} />
                    </div>
                    <div className="min-w-0 flex-1">
                      {isEditing ? (
                        <AliasEditInput
                          value={editingValue}
                          disabled={busy}
                          onChange={setEditingValue}
                          onSubmit={() => void submitEditing()}
                          onCancel={cancelEditing}
                        />
                      ) : (
                        <div className="truncate text-[13px] font-medium text-foreground">{client.deviceName}</div>
                      )}
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">
                        <span className="font-mono">{client.address || t('lanAccessUnknownAddress')}</span>
                        {' · '}
                        <span>{client.expiresAt ? t('lanAccessExpiresAt', { time: formatDate(client.expiresAt) }) : t('lanPairingForever')}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {isEditing ? (
                      <AliasEditActions
                        busy={busy}
                        canSave={Boolean(editingValue.trim())}
                        onSave={() => void submitEditing()}
                        onCancel={cancelEditing}
                      />
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => startEditing('client', client.id, client.deviceName)}
                          title={t('lanPairingEditAlias')}
                          aria-label={`${t('lanPairingEditAlias')} ${client.deviceName}`}
                          className={subtleIconBtnClass}
                        >
                          <Pencil className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onRevokeClient(client.id, client.deviceName)}
                          className={subtleDangerBtnClass}
                        >
                          {t('lanPairingRevokeAuth')}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )
      ) : null}
    </section>
  )
}
