import { useEffect, useRef, useState } from 'react'
import { AlarmClock, Loader2, RotateCcw } from 'lucide-react'
import { cn } from '@/lib/utils'
import { t } from '@/lib/i18n'
import {
  fetchBotHeartbeatTemplate,
  formatBotIdleReason,
  resetBotHeartbeatTemplate,
  saveBotHeartbeatTemplate,
  wakeBot,
  type BotHeartbeat,
} from './bots-data'
import { DIALOG_FIELD, DIALOG_GHOST } from './bot-dialog-styles'

function formatHeartbeatDateTime(value: string | null | undefined) {
  if (!value) return '—'
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return '—'
  return new Date(ms).toLocaleString(undefined, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** 心跳诊断摘要：展示上次/下次唤醒、最近判活、错误原文并提供立即催醒按钮。 */
export function BotHeartbeatStatusSummary({
  botId,
  heartbeat,
  busy,
  onError,
  onWoke,
}: {
  botId: string
  heartbeat: BotHeartbeat | undefined
  busy?: boolean
  onError: (message: string | null) => void
  onWoke?: () => void
}) {
  const [waking, setWaking] = useState(false)
  const [wakeNote, setWakeNote] = useState<string | null>(null)
  const failures = heartbeat?.consecutiveFailures ?? 0

  return (
    <div className="mt-3 rounded-lg border border-border bg-muted/50 px-3 py-2.5 text-xs">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-muted-foreground">{t('botHeartbeatStatus')}</span>
        <button
          type="button"
          className={cn(DIALOG_GHOST, 'h-6 gap-1 px-2 text-[11px]')}
          disabled={waking || busy}
          onClick={async () => {
            if (!botId) return
            setWaking(true)
            setWakeNote(null)
            onError(null)
            try {
              const result = await wakeBot(botId)
              setWakeNote(
                result.woke
                  ? t('botWakeTriggered')
                  : t('botWakeSkipped', { reason: formatBotIdleReason(result.reason) }),
              )
              onWoke?.()
            } catch (err) {
              onError(err instanceof Error ? err.message : String(err))
            } finally {
              setWaking(false)
            }
          }}
        >
          {waking ? <Loader2 className="size-3 animate-spin" /> : <AlarmClock className="size-3" />}
          <span>{t('botWake')}</span>
        </button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px] leading-4">
        <dt className="text-muted-foreground">{t('botHeartbeatLastWake')}</dt>
        <dd className="font-mono text-foreground">{formatHeartbeatDateTime(heartbeat?.lastWakeAt)}</dd>
        <dt className="text-muted-foreground">{t('botHeartbeatNextWake')}</dt>
        <dd className="font-mono text-foreground">{formatHeartbeatDateTime(heartbeat?.nextRunAt)}</dd>
        <dt className="text-muted-foreground">{t('botHeartbeatLastIdle')}</dt>
        <dd className="text-foreground">{formatBotIdleReason(heartbeat?.lastIdleReason)}</dd>
        {failures > 0 ? (
          <>
            <dt className="text-muted-foreground">{t('botHeartbeatFailures')}</dt>
            <dd className="font-mono text-destructive">{failures}</dd>
          </>
        ) : null}
        {heartbeat?.lastError ? (
          <>
            <dt className="text-muted-foreground">{t('botHeartbeatLastError')}</dt>
            <dd className="break-words text-destructive" data-bot-heartbeat-last-error>
              {heartbeat.lastError}
            </dd>
          </>
        ) : null}
      </dl>
      {wakeNote ? <div className="mt-1.5 text-[11px] leading-4 text-muted-foreground">{wakeNote}</div> : null}
    </div>
  )
}

/** 心跳操作模板分区：查看、编辑或重置 .bot/heartbeat.md。 */
export function BotHeartbeatTemplateSection({
  botId,
  onError,
}: {
  botId: string
  onError: (message: string | null) => void
}) {
  const [content, setContent] = useState('')
  const [isDefault, setIsDefault] = useState(true)
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [failedKey, setFailedKey] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [saving, setSaving] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const onErrorRef = useRef(onError)

  useEffect(() => {
    onErrorRef.current = onError
  }, [onError])

  const requestKey = `${botId}:${reloadNonce}`
  const loading = Boolean(botId) && loadedKey !== requestKey
  const loadFailed = Boolean(botId) && failedKey === requestKey

  useEffect(() => {
    if (!botId) return
    let cancelled = false
    fetchBotHeartbeatTemplate(botId)
      .then((payload) => {
        if (cancelled) return
        setContent(payload.content ?? '')
        setIsDefault(Boolean(payload.isDefault))
        setFailedKey(null)
        setStatusMessage(null)
        setLoadedKey(requestKey)
      })
      .catch((err) => {
        if (cancelled) return
        setFailedKey(requestKey)
        setStatusMessage(null)
        setLoadedKey(requestKey)
        onErrorRef.current(err instanceof Error ? err.message : String(err))
      })
    return () => { cancelled = true }
  }, [botId, requestKey])

  return (
    <section className="mb-5">
      <details className="group rounded-lg border border-border px-3 py-2">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-medium text-foreground">
          <span>{t('botHeartbeatTemplate')}</span>
          <span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-normal text-muted-foreground">
            {isDefault ? t('botHeartbeatTemplateDefault') : t('botHeartbeatTemplateCustom')}
          </span>
        </summary>
        <div className="mt-2.5">
          {loading ? (
            <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />{t('loading')}
            </div>
          ) : loadFailed ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2.5 text-xs text-muted-foreground">
              <span>{t('requestFailed')}</span>
              <button
                type="button"
                className={cn(DIALOG_GHOST, 'h-6 px-2 text-[11px]')}
                onClick={() => {
                  onError(null)
                  setReloadNonce((count) => count + 1)
                }}
              >
                {t('retry')}
              </button>
            </div>
          ) : (
            <textarea
              className={cn(DIALOG_FIELD, 'min-h-40 resize-y font-mono text-xs leading-5')}
              value={content}
              spellCheck={false}
              onChange={(event) => {
                setContent(event.target.value)
                setStatusMessage(null)
              }}
              aria-label={t('botHeartbeatTemplate')}
            />
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={DIALOG_GHOST}
              disabled={saving || resetting || loading || loadFailed || !botId}
              onClick={async () => {
                if (!botId) return
                setSaving(true)
                onError(null)
                try {
                  const saved = await saveBotHeartbeatTemplate(botId, content)
                  setIsDefault(saved.isDefault)
                  setStatusMessage(t('saved'))
                } catch (err) {
                  onError(err instanceof Error ? err.message : String(err))
                } finally {
                  setSaving(false)
                }
              }}
            >
              {saving ? <Loader2 className="size-4 animate-spin" /> : t('save')}
            </button>
            <button
              type="button"
              className={cn(DIALOG_GHOST, 'gap-1')}
              disabled={saving || resetting || loading || loadFailed || isDefault || !botId}
              onClick={async () => {
                if (!botId) return
                setResetting(true)
                onError(null)
                try {
                  const reset = await resetBotHeartbeatTemplate(botId)
                  setContent(reset.content)
                  setIsDefault(reset.isDefault)
                  setStatusMessage(t('botHeartbeatTemplateResetDone'))
                } catch (err) {
                  onError(err instanceof Error ? err.message : String(err))
                } finally {
                  setResetting(false)
                }
              }}
            >
              {resetting ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
              <span>{t('botHeartbeatTemplateReset')}</span>
            </button>
            {statusMessage ? <span className="text-[11px] text-muted-foreground">{statusMessage}</span> : null}
          </div>
          <div className="mt-1 text-[11px] leading-4 text-muted-foreground">{t('botHeartbeatTemplateHint')}</div>
        </div>
      </details>
    </section>
  )
}
