import { Copy, Loader2, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { t } from '@/lib/i18n'
import { getActiveLanHost, switchActiveLanHost } from '@/lib/lan-host-context'
import { showConfirm } from '@/components/ui/confirm-dialog'
import { useLanPairingStore } from '@/stores/lan-pairing-store'
import { LanPairingDeviceLists, LanPlatformIcon } from './LanPairingDeviceLists'
import { SettingsSwitch } from './shared'

/** 局域网发现与严格单向配对设置面板（独立于传统静态密码区块）。 */
export function LanPairingSettingsSection({ fallbackLanUrls }: { fallbackLanUrls: string[] }) {
  const config = useLanPairingStore((s) => s.config)
  const discoveredPeers = useLanPairingStore((s) => s.discoveredPeers)
  const connectedHosts = useLanPairingStore((s) => s.connectedHosts)
  const authorizedClients = useLanPairingStore((s) => s.authorizedClients)
  const incomingRequests = useLanPairingStore((s) => s.incomingRequests)
  const outgoingRequests = useLanPairingStore((s) => s.outgoingRequests)
  const mutedPeers = useLanPairingStore((s) => s.mutedPeers)
  const minimizedRequestIds = useLanPairingStore((s) => s.minimizedRequestIds)
  const outgoingFeedback = useLanPairingStore((s) => s.outgoingFeedback)
  const updateConfig = useLanPairingStore((s) => s.updateConfig)
  const scanNow = useLanPairingStore((s) => s.scanNow)
  const initiatePairing = useLanPairingStore((s) => s.initiatePairing)
  const cancelOutgoing = useLanPairingStore((s) => s.cancelOutgoing)
  const unmutePeer = useLanPairingStore((s) => s.unmutePeer)
  const revokeClient = useLanPairingStore((s) => s.revokeClient)
  const removeHost = useLanPairingStore((s) => s.removeHost)
  const restoreIncoming = useLanPairingStore((s) => s.restoreIncoming)
  const clearOutgoingFeedback = useLanPairingStore((s) => s.clearOutgoingFeedback)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [deviceNameEdit, setDeviceNameEdit] = useState<string | null>(null)
  const [showManualInput, setShowManualInput] = useState(false)
  const [manualAddress, setManualAddress] = useState('')
  const [nowMs, setNowMs] = useState(() => Date.now())

  const activeLanHost = useMemo(() => getActiveLanHost(), [])
  const deviceNameValue = deviceNameEdit ?? config?.deviceName ?? ''
  const deviceNameDirty = deviceNameEdit !== null && deviceNameEdit.trim() !== (config?.deviceName ?? '')

  useEffect(() => {
    if (outgoingRequests.length === 0 && incomingRequests.length === 0) return undefined
    const timer = window.setInterval(() => setNowMs(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [outgoingRequests.length, incomingRequests.length])

  const minimizedPending = useMemo(
    () => incomingRequests.filter((item) => item.status === 'pending' && minimizedRequestIds.includes(item.id)),
    [incomingRequests, minimizedRequestIds],
  )
  const activeHostByPeerId = useMemo(
    () => new Map(connectedHosts.filter((h) => h.status === 'active').map((h) => [h.peerInstanceId, h])),
    [connectedHosts],
  )

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    } finally {
      setBusy(false)
    }
  }

  const handleSaveDeviceName = () => {
    const trimmed = deviceNameValue.trim()
    if (!trimmed) return
    void runAction(async () => {
      await updateConfig({ deviceName: trimmed })
      setDeviceNameEdit(null)
      setNotice(t('lanAccessSaved'))
    })
  }

  const handleInitiate = (input: {
    targetBaseUrl: string
    targetInstanceId?: string
    targetName?: string
    targetPlatform?: string
  }) => {
    clearOutgoingFeedback()
    void runAction(async () => {
      await initiatePairing(input)
      setManualAddress('')
    })
  }

  const handleRevokeClient = async (id: string, name: string) => {
    const ok = await showConfirm({
      description: t('lanPairingRevokeClientConfirm', { name }),
      confirmLabel: t('lanPairingRevokeAuth'),
      cancelLabel: t('cancel'),
      variant: 'destructive',
    })
    if (!ok) return
    await runAction(() => revokeClient(id))
  }

  const handleRemoveHost = async (id: string, name: string) => {
    const ok = await showConfirm({
      description: t('lanPairingRemoveHostConfirm', { name }),
      confirmLabel: t('lanPairingRemoveHost'),
      cancelLabel: t('cancel'),
      variant: 'destructive',
    })
    if (!ok) return
    await runAction(async () => {
      await removeHost(id)
      if (activeLanHost?.id === id) switchActiveLanHost(null)
    })
  }

  const displayedUrls = config?.lanUrls?.length ? config.lanUrls : fallbackLanUrls
  const discoverable = Boolean(config?.discoverable)
  const allowRequests = config?.allowRequests !== false
  const standaloneOutgoing = outgoingRequests.filter(
    (req) => req.status === 'pending'
      && !discoveredPeers.some((p) => p.instanceId === req.targetInstanceId || p.baseUrl === req.targetBaseUrl),
  )

  return (
    <>
      {minimizedPending.map((req) => {
        const seconds = Math.max(0, Math.ceil((Date.parse(req.expiresAt) - nowMs) / 1000))
        return (
          <div
            key={req.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200"
          >
            <span>{t('lanPairingMinimizedBanner', { name: req.deviceName, code: req.sasCode, seconds })}</span>
            <button
              type="button"
              onClick={() => restoreIncoming(req.id)}
              className="quickforge-settings-button quickforge-settings-button-primary quickforge-settings-button-compact"
            >
              {t('lanPairingOpenApprovalModal')}
            </button>
          </div>
        )
      })}

      {/* 局域网发现开关与本机标识 */}
      <section className="quickforge-settings-section" aria-label={t('lanPairingSectionTitle')}>
        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">{t('lanPairingDiscoverable')}</div>
            <div className="quickforge-settings-row-description">{t('lanPairingDiscoverableDesc')}</div>
            {displayedUrls.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {displayedUrls.map((url) => (
                  <button
                    key={url}
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(url).catch(() => {})
                      setNotice(`${t('lanPairingCopyUrlSuccess')}: ${url}`)
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border/75 bg-background px-2 py-0.5 font-mono text-[11.5px] text-foreground/85 transition-colors hover:bg-muted"
                  >
                    <span>{url}</span>
                    <Copy className="size-3 text-muted-foreground" />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsSwitch checked={discoverable} onChange={(next) => void runAction(() => updateConfig({ discoverable: next }))} disabled={busy} />
          </div>
        </div>

        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">{t('lanPairingAllowRequests')}</div>
            <div className="quickforge-settings-row-description">{t('lanPairingAllowRequestsDesc')}</div>
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsSwitch
              checked={discoverable && allowRequests}
              onChange={(next) => void runAction(() => updateConfig({ allowRequests: next }))}
              disabled={busy || !discoverable}
            />
          </div>
        </div>

        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">{t('lanPairingDeviceName')}</div>
            <div className="quickforge-settings-row-description">{t('lanPairingDeviceNameDesc')}</div>
          </div>
          <div className="quickforge-settings-row-control quickforge-settings-row-control-wide">
            <input
              className="quickforge-settings-input"
              type="text"
              value={deviceNameValue}
              aria-label={t('lanPairingDeviceName')}
              onChange={(event) => setDeviceNameEdit(event.currentTarget.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') handleSaveDeviceName() }}
            />
            <button
              type="button"
              className="quickforge-settings-button quickforge-settings-button-secondary"
              disabled={busy || !deviceNameDirty || !deviceNameValue.trim()}
              onClick={handleSaveDeviceName}
            >
              {t('save')}
            </button>
          </div>
        </div>

        {mutedPeers.length > 0 ? (
          <div className="border-t border-[color-mix(in_oklab,var(--border)_65%,transparent)] px-5 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-medium text-foreground">{t('lanPairingMutedTitle', { count: mutedPeers.length })}</div>
              <div className="text-[11.5px] text-muted-foreground">{t('lanPairingMutedDesc')}</div>
            </div>
            <div className="mt-2 space-y-1.5">
              {mutedPeers.map((peer) => (
                <div key={peer.key} className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-3 py-1.5 text-xs">
                  <span className="truncate">
                    {peer.deviceName} <span className="font-mono text-muted-foreground">{peer.address}</span>
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void runAction(() => unmutePeer(peer.key))}
                    className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
                  >
                    {t('lanPairingUnmute')}
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {/* 附近的 QuickForge */}
      <section className="quickforge-settings-section" aria-label={t('lanPairingNearbyTitle')}>
        <div className="quickforge-settings-list-header">
          <div className="quickforge-settings-row-title">
            {discoverable ? <span className="inline-block size-2 rounded-full bg-sky-500 animate-pulse" /> : null}
            <span>{t('lanPairingNearbyTitle')}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy || !discoverable}
              onClick={() => void runAction(() => scanNow())}
              className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact inline-flex items-center gap-1.5"
            >
              <RefreshCw className="size-3.5" />
              <span>{t('lanPairingRescan')}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowManualInput((prev) => !prev)}
              className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
            >
              {showManualInput ? t('lanPairingManualCollapse') : t('lanPairingManualToggle')}
            </button>
          </div>
        </div>

        {!discoverable ? (
          <div className="quickforge-settings-empty-row">{t('lanPairingDiscoverDisabledHint')}</div>
        ) : discoveredPeers.length === 0 ? (
          <div className="quickforge-settings-empty-row">{t('lanPairingNoNearby')}</div>
        ) : (
          discoveredPeers.map((peer) => {
            const existingHost = activeHostByPeerId.get(peer.instanceId)
            const pendingOut = outgoingRequests.find(
              (req) => req.status === 'pending' && (req.targetInstanceId === peer.instanceId || req.targetBaseUrl === peer.baseUrl),
            )
            const remainingSec = pendingOut ? Math.max(0, Math.ceil((Date.parse(pendingOut.expiresAt) - nowMs) / 1000)) : 0
            return (
              <div key={peer.instanceId} className="border-b border-[color-mix(in_oklab,var(--border)_55%,transparent)] last:border-b-0">
                <div className="flex items-center justify-between gap-3 px-5 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-background text-foreground/80">
                      <LanPlatformIcon platform={peer.platform} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium text-foreground">{peer.name}</span>
                        <span className="rounded-full border border-border/70 bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground">{peer.platform}</span>
                        {!peer.allowRequests ? (
                          <span className="rounded-full border border-border/70 bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground">{t('lanPairingNotAccepting')}</span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                        {peer.address}:{peer.port}{peer.version ? ` · ${peer.version}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {existingHost ? (
                      <>
                        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                          {t('lanPairingAlreadyAuthorized')}
                        </span>
                        <button
                          type="button"
                          onClick={() => switchActiveLanHost({
                            id: existingHost.id, peerInstanceId: existingHost.peerInstanceId,
                            name: existingHost.name, platform: existingHost.platform, baseUrl: existingHost.baseUrl,
                          })}
                          className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
                        >
                          {t('lanPairingSwitchToHost')}
                        </button>
                      </>
                    ) : pendingOut ? (
                      <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">
                        {t('lanPairingWaitingRemote')}
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy || !peer.allowRequests}
                        onClick={() => handleInitiate({
                          targetBaseUrl: peer.baseUrl, targetInstanceId: peer.instanceId,
                          targetName: peer.name, targetPlatform: peer.platform,
                        })}
                        className="quickforge-settings-button quickforge-settings-button-primary quickforge-settings-button-compact"
                      >
                        {t('lanPairingInitiate')}
                      </button>
                    )}
                  </div>
                </div>
                {pendingOut ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sky-500/20 bg-sky-500/5 px-5 py-2.5">
                    <div className="flex min-w-0 items-center gap-2">
                      <Loader2 className="size-3.5 shrink-0 animate-spin text-sky-600 dark:text-sky-400" />
                      <span className="text-xs text-muted-foreground">{t('lanPairingWaitingDetail', { seconds: remainingSec })}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="rounded-md border border-border bg-background px-2.5 py-0.5 font-mono text-base font-semibold tracking-[0.14em] text-foreground">
                        {pendingOut.sasCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => void runAction(() => cancelOutgoing(pendingOut.id))}
                        className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
                      >
                        {t('cancel')}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            )
          })
        )}

        {standaloneOutgoing.map((req) => {
          const remainingSec = Math.max(0, Math.ceil((Date.parse(req.expiresAt) - nowMs) / 1000))
          return (
            <div key={req.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-sky-500/20 bg-sky-500/5 px-5 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <Loader2 className="size-3.5 shrink-0 animate-spin text-sky-600 dark:text-sky-400" />
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-foreground">
                    {req.targetName} <span className="font-mono text-muted-foreground">({req.targetBaseUrl})</span>
                  </div>
                  <div className="text-[11.5px] text-muted-foreground">{t('lanPairingWaitingDetail', { seconds: remainingSec })}</div>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="rounded-md border border-border bg-background px-2.5 py-0.5 font-mono text-base font-semibold tracking-[0.14em] text-foreground">
                  {req.sasCode}
                </span>
                <button
                  type="button"
                  onClick={() => void runAction(() => cancelOutgoing(req.id))}
                  className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
                >
                  {t('cancel')}
                </button>
              </div>
            </div>
          )
        })}

        {showManualInput ? (
          <div className="flex items-center gap-2 border-t border-[color-mix(in_oklab,var(--border)_65%,transparent)] bg-muted/20 px-5 py-3">
            <input
              type="text"
              className="quickforge-settings-input flex-1 font-mono"
              value={manualAddress}
              onChange={(event) => setManualAddress(event.currentTarget.value)}
              placeholder={t('lanPairingManualPlaceholder')}
              aria-label={t('lanPairingManualToggle')}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && manualAddress.trim()) handleInitiate({ targetBaseUrl: manualAddress.trim() })
              }}
            />
            <button
              type="button"
              disabled={busy || !manualAddress.trim()}
              onClick={() => handleInitiate({ targetBaseUrl: manualAddress.trim() })}
              className="quickforge-settings-button quickforge-settings-button-primary quickforge-settings-button-compact"
            >
              {t('lanPairingInitiate')}
            </button>
          </div>
        ) : null}
      </section>

      {outgoingFeedback ? (
        <div className={outgoingFeedback.kind === 'success' ? 'quickforge-settings-message' : 'quickforge-settings-alert'}>
          {outgoingFeedback.kind === 'success'
            ? t('lanPairingApprovedToast', { name: outgoingFeedback.targetName })
            : outgoingFeedback.message}
        </div>
      ) : null}
      {notice ? <div className="quickforge-settings-message">{notice}</div> : null}
      {error ? <div className="quickforge-settings-alert">{error}</div> : null}

      <LanPairingDeviceLists
        connectedHosts={connectedHosts}
        authorizedClients={authorizedClients}
        busy={busy}
        onRemoveHost={(id, name) => void handleRemoveHost(id, name)}
        onRevokeClient={(id, name) => void handleRevokeClient(id, name)}
      />
    </>
  )
}
