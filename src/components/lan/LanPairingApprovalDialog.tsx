import { ArrowRight, Laptop, Monitor, Terminal } from 'lucide-react'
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
      panelClassName="max-w-[420px] p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/70 bg-muted/40 text-foreground">
            <PlatformIcon platform={request.platform} />
          </div>
          <div className="min-w-0">
            <h2 id={titleId} className="text-sm font-semibold leading-snug text-foreground">
              {t('lanPairingApprovalTitle', { name: request.deviceName })}
            </h2>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {[request.platform, request.version ? `QuickForge ${request.version}` : '', request.address]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center rounded-full border border-amber-500/30 bg-amber-500/12 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
          {t('lanPairingRemainingSeconds', { seconds: secondsLeft })}
        </span>
      </div>

      {/* 4 位确认码居中核对区 */}
      <div className="mt-3.5 flex flex-col items-center rounded-xl border border-border/70 bg-muted/35 px-4 py-3 text-center">
        <div className="text-[11.5px] text-muted-foreground">{t('lanPairingApprovalCodeHint')}</div>
        <div className="mt-1 font-mono text-[26px] font-semibold tracking-[0.2em] text-foreground pl-[0.2em]">
          {request.sasCode}
        </div>
        <div className="mt-0.5 text-[11px] text-muted-foreground">{t('lanPairingApprovalCodeSub')}</div>
      </div>

      {/* 严格单向授权说明 */}
      <div className="mt-3 flex items-start gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
        <ArrowRight className="mt-0.5 size-3.5 shrink-0 text-foreground/70" />
        <span>{t('lanPairingApprovalOneWayNote', { name: request.deviceName })}</span>
      </div>

      {/* 备注名与信任时长 */}
      <div className="mt-3 grid grid-cols-[1fr_118px] gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={aliasInputId} className="text-[11px] text-muted-foreground">
            {t('lanPairingApprovalAliasLabel')}
          </label>
          <input
            id={aliasInputId}
            type="text"
            value={alias}
            onChange={(event) => setAlias(event.currentTarget.value)}
            placeholder={request.deviceName}
            disabled={submitting}
            className="h-8 rounded-lg border border-border bg-background px-2.5 text-xs text-foreground outline-none transition-colors focus:border-foreground/40"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={ttlSelectId} className="text-[11px] text-muted-foreground">
            {t('lanPairingApprovalTtlLabel')}
          </label>
          <select
            id={ttlSelectId}
            value={ttlKey}
            onChange={(event) => setTtlKey(event.currentTarget.value as 'forever' | '168' | '24')}
            disabled={submitting}
            className="h-8 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none transition-colors focus:border-foreground/40"
          >
            <option value="forever">{t('lanPairingForever')}</option>
            <option value="168">{t('lanPairingTtl7d')}</option>
            <option value="24">{t('lanPairingTtl24h')}</option>
          </select>
        </div>
      </div>

      {/* 倒计时进度条 */}
      <div className="mt-3 h-0.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={secondsLeft <= 15 ? 'h-full bg-amber-500 transition-[width] duration-300' : 'h-full bg-foreground transition-[width] duration-300'}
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
          className="rounded-md px-2 py-1 text-[11.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
        >
          {t('lanPairingApprovalMute')}
        </button>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={submitting}
            className="hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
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

      <div className="mt-2.5 flex justify-center">
        <button
          type="button"
          disabled={submitting}
          onClick={() => onMinimize(request.id)}
          className="rounded-md px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          {t('lanPairingApprovalMinimize')}
        </button>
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
