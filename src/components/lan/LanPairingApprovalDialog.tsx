import { Laptop, Monitor, Terminal, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { t } from '@/lib/i18n'
import type { LanIncomingPairRequest } from '@/lib/lan-pairing-api'
import { useLanPairingStore } from '@/stores/lan-pairing-store'

function PlatformIcon({ platform }: { platform?: string }) {
  const lower = String(platform || '').toLowerCase()
  if (lower.includes('mac') || lower.includes('darwin')) return <Laptop className="size-4" />
  if (lower.includes('linux')) return <Terminal className="size-4" />
  return <Monitor className="size-4" />
}

function remainingSecondsOf(expiresAt: string, nowMs: number): number {
  const diff = Math.ceil((Date.parse(expiresAt) - nowMs) / 1000)
  return Number.isFinite(diff) ? Math.max(0, diff) : 0
}

type ApprovalDialogBodyProps = {
  request: LanIncomingPairRequest
  onApprove: (id: string, options: { deviceName?: string; ttlHours?: number | null }) => Promise<void>
  onReject: (id: string, options?: { muteMinutes?: number }) => Promise<void>
  onMinimize: (id: string) => void
}

function LanPairingApprovalDialogBody({
  request,
  onApprove,
  onReject,
  onMinimize,
}: ApprovalDialogBodyProps) {
  const titleId = useId()
  const aliasInputId = useId()
  const ttlSelectId = useId()
  const [alias, setAlias] = useState(request.deviceName)
  const [ttlKey, setTtlKey] = useState<'forever' | '168' | '24'>('forever')
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    const timer = window.setInterval(() => setNowMs(Date.now()), 500)
    return () => {
      mountedRef.current = false
      window.clearInterval(timer)
    }
  }, [])

  const totalSeconds = useMemo(() => {
    const start = Date.parse(request.createdAt)
    const end = Date.parse(request.expiresAt)
    const span = Math.round((end - start) / 1000)
    return Number.isFinite(span) && span > 0 ? span : 60
  }, [request.createdAt, request.expiresAt])

  const secondsLeft = remainingSecondsOf(request.expiresAt, nowMs)
  const pct = Math.max(0, Math.min(100, (secondsLeft / totalSeconds) * 100))

  const handleApprove = async () => {
    if (submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const ttlHours = ttlKey === 'forever' ? null : Number(ttlKey)
      await onApprove(request.id, {
        deviceName: alias.trim() || request.deviceName,
        ttlHours,
      })
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mountedRef.current) setSubmitting(false)
    }
  }

  const handleReject = async (muteMinutes?: number) => {
    if (submitting) return
    setSubmitting(true)
    setError(null)
    try {
      await onReject(request.id, muteMinutes ? { muteMinutes } : undefined)
    } catch (err) {
      if (mountedRef.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mountedRef.current) setSubmitting(false)
    }
  }

  return (
    <Dialog
      open
      portal
      closeOnBackdrop={false}
      closeOnEscape={false}
      closeDisabled={submitting}
      ariaLabelledBy={titleId}
      panelClassName="max-w-[396px] p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-foreground">
            <PlatformIcon platform={request.platform} />
          </div>
          <div className="min-w-0">
            <h2 id={titleId} className="truncate text-sm font-semibold leading-snug text-foreground">
              {t('lanPairingApprovalTitle', { name: request.deviceName })}
            </h2>
            <p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
              {[request.platform, request.address].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span
            className={
              secondsLeft <= 15
                ? 'text-xs font-medium tabular-nums text-[var(--warning)]'
                : 'text-xs tabular-nums text-muted-foreground'
            }
          >
            {t('lanPairingRemainingSeconds', { seconds: secondsLeft })}
          </span>
          <button
            type="button"
            disabled={submitting}
            onClick={() => onMinimize(request.id)}
            aria-label={t('lanPairingApprovalLater')}
            title={t('lanPairingApprovalLater')}
            className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-muted hover:text-foreground disabled:opacity-45"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>

      {/* 4 位确认码居中核对区 */}
      <div className="mt-4 flex flex-col items-center rounded-xl bg-muted/60 px-4 py-3.5 text-center">
        <div className="text-[11.5px] text-muted-foreground">{t('lanPairingApprovalCodeHint')}</div>
        <div className="mt-1 pl-[0.24em] font-mono text-[28px] font-semibold leading-tight tracking-[0.24em] text-foreground">
          {request.sasCode}
        </div>
      </div>

      {/* 备注名与有效期 */}
      <div className="mt-3.5 grid grid-cols-[1fr_112px] gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={aliasInputId} className="text-[11.5px] text-muted-foreground">
            {t('lanPairingApprovalAliasLabel')}
          </label>
          <input
            id={aliasInputId}
            type="text"
            value={alias}
            onChange={(event) => setAlias(event.currentTarget.value)}
            placeholder={request.deviceName}
            disabled={submitting}
            className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none transition-colors focus-visible:border-ring"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={ttlSelectId} className="text-[11.5px] text-muted-foreground">
            {t('lanPairingApprovalTtlLabel')}
          </label>
          <select
            id={ttlSelectId}
            value={ttlKey}
            onChange={(event) => setTtlKey(event.currentTarget.value as 'forever' | '168' | '24')}
            disabled={submitting}
            className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none transition-colors focus-visible:border-ring"
          >
            <option value="forever">{t('lanPairingForever')}</option>
            <option value="168">{t('lanPairingTtl7d')}</option>
            <option value="24">{t('lanPairingTtl24h')}</option>
          </select>
        </div>
      </div>

      <p className="mt-3 text-[11.5px] leading-relaxed text-muted-foreground">
        {t('lanPairingApprovalOneWayNote', { name: request.deviceName })}
      </p>

      {/* 倒计时进度条 */}
      <div className="mt-2.5 h-0.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={
            secondsLeft <= 15
              ? 'h-full bg-[var(--warning)] transition-[width] duration-(--quickforge-dur-slow)'
              : 'h-full bg-foreground transition-[width] duration-(--quickforge-dur-slow)'
          }
          style={{ width: `${pct}%` }}
        />
      </div>

      {error ? (
        <div role="alert" className="mt-3 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      ) : null}

      <div className="mt-4 flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handleReject(10)}
          className="rounded-lg px-2 py-1 text-xs text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-muted hover:text-foreground disabled:opacity-50"
        >
          {t('lanPairingApprovalMute')}
        </button>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={submitting}
            className="hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive"
            onClick={() => void handleReject()}
          >
            {t('lanPairingApprovalReject')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={submitting || secondsLeft <= 0}
            onClick={() => void handleApprove()}
          >
            {t('lanPairingApprovalApprove')}
          </Button>
        </div>
      </div>
    </Dialog>
  )
}

/** 全局居中局域网配对授权确认弹窗：无论停留在对话页还是设置页，收到配对请求均立即弹出。 */
export function LanPairingApprovalDialog() {
  const incomingRequests = useLanPairingStore((s) => s.incomingRequests)
  const minimizedRequestIds = useLanPairingStore((s) => s.minimizedRequestIds)
  const approveIncoming = useLanPairingStore((s) => s.approveIncoming)
  const rejectIncoming = useLanPairingStore((s) => s.rejectIncoming)
  const minimizeIncoming = useLanPairingStore((s) => s.minimizeIncoming)

  const activeRequest = useMemo(
    () => incomingRequests.find((item) => item.status === 'pending' && !minimizedRequestIds.includes(item.id)) ?? null,
    [incomingRequests, minimizedRequestIds],
  )

  if (!activeRequest) return null

  return (
    <LanPairingApprovalDialogBody
      key={activeRequest.id}
      request={activeRequest}
      onApprove={approveIncoming}
      onReject={rejectIncoming}
      onMinimize={minimizeIncoming}
    />
  )
}
