import { Copy } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { showConfirm } from '@/components/ui/confirm-dialog'
import { InfoTip } from '@/components/ui/info-tip'
import { t } from '@/lib/i18n'
import { switchActiveLanHost, useActiveLanHost } from '@/lib/lan-host-context'
import { useLanPairingStore } from '@/stores/lan-pairing-store'
import { LanPairingDeviceLists, type LanDevicesTab } from './LanPairingDeviceLists'
import { SettingsSwitch } from './shared'

/** 局域网发现与电脑配对设置面板：2 张轻量卡片（本机发现配置 + 分段设备管理）。 */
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
  const renameClient = useLanPairingStore((s) => s.renameClient)
  const removeHost = useLanPairingStore((s) => s.removeHost)
  const renameHost = useLanPairingStore((s) => s.renameHost)
  const restoreIncoming = useLanPairingStore((s) => s.restoreIncoming)
  const clearOutgoingFeedback = useLanPairingStore((s) => s.clearOutgoingFeedback)

  const [busy, setBusy] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [deviceNameEdit, setDeviceNameEdit] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<LanDevicesTab>('connectable')
  const [nowMs, setNowMs] = useState(() => Date.now())

  const activeLanHost = useActiveLanHost()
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

  const runAction = async (fn: () => Promise<void>): Promise<boolean> => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await fn()
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
      return false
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

  const handleScanNow = () => {
    setScanning(true)
    void runAction(async () => {
      try {
        await scanNow()
      } finally {
        setScanning(false)
      }
    })
  }

  const handleInitiate = (input: {
    targetBaseUrl: string
    targetInstanceId?: string
    targetName?: string
    targetPlatform?: string
  }) => {
    clearOutgoingFeedback()
    setActiveTab('nearby')
    void runAction(async () => {
      await initiatePairing(input)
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

  const handleRenameHost = (id: string, name: string) =>
    runAction(async () => {
      await renameHost(id, name)
      setNotice(t('lanPairingAliasSaved'))
    })

  const handleRenameClient = (id: string, deviceName: string) =>
    runAction(async () => {
      await renameClient(id, deviceName)
      setNotice(t('lanPairingAliasSaved'))
    })

  const displayedUrls = config?.lanUrls?.length ? config.lanUrls : fallbackLanUrls
  const discoverable = Boolean(config?.discoverable)
  const allowRequests = config?.allowRequests !== false

  return (
    <>
      {minimizedPending.map((req) => {
        const seconds = Math.max(0, Math.ceil((Date.parse(req.expiresAt) - nowMs) / 1000))
        return (
          <div
            key={req.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[color-mix(in_oklab,var(--warning)_35%,transparent)] bg-[color-mix(in_oklab,var(--warning)_8%,transparent)] px-4 py-2.5 text-xs text-foreground"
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

      {/* 卡片 1：本机发现与身份（零平铺长说明，解释收进 ? 浮层） */}
      <section className="quickforge-settings-section" aria-label={t('lanPairingSectionTitle')}>
        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              <span>{t('lanPairingDiscoverable')}</span>
              <InfoTip label={t('lanPairingDiscoverableDesc')} />
            </div>
            {displayedUrls.length > 0 ? (
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                {displayedUrls.map((url) => {
                  const displayAddr = url.replace(/^https?:\/\//, '')
                  return (
                    <button
                      key={url}
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(url).catch(() => {})
                        setNotice(`${t('lanPairingCopyUrlSuccess')}: ${displayAddr}`)
                      }}
                      title={url}
                      className="-ml-1.5 inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 font-mono text-xs text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-muted hover:text-foreground"
                    >
                      <span>{displayAddr}</span>
                      <Copy className="size-3 shrink-0" />
                    </button>
                  )
                })}
              </div>
            ) : null}
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsSwitch
              checked={discoverable}
              onChange={(next) => void runAction(() => updateConfig({ discoverable: next }))}
              disabled={busy}
            />
          </div>
        </div>

        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">{t('lanPairingDeviceName')}</div>
          </div>
          <div className="quickforge-settings-row-control">
            <input
              className="quickforge-settings-input w-full md:w-48"
              type="text"
              maxLength={64}
              value={deviceNameValue}
              aria-label={t('lanPairingDeviceName')}
              onChange={(event) => setDeviceNameEdit(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && deviceNameDirty && deviceNameValue.trim()) handleSaveDeviceName()
              }}
            />
            {deviceNameDirty && deviceNameValue.trim() ? (
              <button
                type="button"
                className="quickforge-settings-button quickforge-settings-button-primary quickforge-settings-button-compact"
                disabled={busy}
                onClick={handleSaveDeviceName}
              >
                {t('save')}
              </button>
            ) : null}
          </div>
        </div>

        {discoverable ? (
          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">
                <span>{t('lanPairingAllowRequests')}</span>
                <InfoTip label={t('lanPairingAllowRequestsDesc')} />
              </div>
            </div>
            <div className="quickforge-settings-row-control">
              <SettingsSwitch
                checked={allowRequests}
                onChange={(next) => void runAction(() => updateConfig({ allowRequests: next }))}
                disabled={busy}
              />
            </div>
          </div>
        ) : null}

        {mutedPeers.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-5 py-2.5 text-xs text-muted-foreground">
            <span className="truncate">
              {t('lanPairingMutedSummary', {
                names: mutedPeers.map((peer) => peer.deviceName).join('、'),
              })}
            </span>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {mutedPeers.map((peer) => (
                <button
                  key={peer.key}
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(() => unmutePeer(peer.key))}
                  className="rounded-md px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45"
                >
                  {mutedPeers.length > 1 ? `${t('lanPairingUnmute')} ${peer.deviceName}` : t('lanPairingUnmute')}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      {/* 卡片 2：局域网电脑（分段切换：可连接 / 附近 / 已授权本机） */}
      <LanPairingDeviceLists
        activeTab={activeTab}
        onTabChange={setActiveTab}
        discoverable={discoverable}
        discoveredPeers={discoveredPeers}
        connectedHosts={connectedHosts}
        authorizedClients={authorizedClients}
        outgoingRequests={outgoingRequests}
        nowMs={nowMs}
        busy={busy}
        scanning={scanning}
        onScanNow={handleScanNow}
        onInitiate={handleInitiate}
        onCancelOutgoing={(id) => void runAction(() => cancelOutgoing(id))}
        onRemoveHost={(id, name) => void handleRemoveHost(id, name)}
        onRenameHost={handleRenameHost}
        onRevokeClient={(id, name) => void handleRevokeClient(id, name)}
        onRenameClient={handleRenameClient}
      />

      {outgoingFeedback ? (
        <div
          role={outgoingFeedback.kind === 'error' ? 'alert' : 'status'}
          className={outgoingFeedback.kind === 'success' ? 'quickforge-settings-message' : 'quickforge-settings-alert'}
        >
          {outgoingFeedback.kind === 'success'
            ? t('lanPairingApprovedToast', { name: outgoingFeedback.targetName })
            : outgoingFeedback.message}
        </div>
      ) : null}
      {notice ? <div role="status" className="quickforge-settings-message">{notice}</div> : null}
      {error ? <div role="alert" className="quickforge-settings-alert">{error}</div> : null}
    </>
  )
}
