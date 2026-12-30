import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronRight, Info, Loader2, MoonStar, ShieldCheck } from 'lucide-react'
import { getDateLocale, t } from '@/lib/i18n'
import { emitReadingIntent } from '../scroll-sync'
import type { ReflectionEvent } from './bot-reflection-events'
import { reflectionLabels, reflectionStages } from './bot-reflection-labels'

type Props = { event: ReflectionEvent }

function Elapsed({ event, label }: Props & { label: string }) {
  const [now, setNow] = useState(Date.now)
  const running = event.status === 'running'
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running])
  const end = running ? now : Date.parse(event.endedAt ?? '')
  const seconds = Math.max(0, Math.floor((end - Date.parse(event.startedAt)) / 1000))
  if (!Number.isFinite(seconds)) return null
  return (
    <span className="tabular-nums" title={label}>
      {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
    </span>
  )
}

export function BotReflectionMessage({ event }: Props) {
  return <ReflectionRow key={event.id} event={event} />
}

type ChangedFile = { path: string; action: 'created' | 'modified' | 'deleted'; addedLines: number; removedLines: number }
type Evidence = { duplicates: { path: string; duplicateOf: string }[]; removedLines: number[]; changedFiles?: ChangedFile[] }

function ReflectionEvidence({ event }: Props) {
  const [data, setData] = useState<Evidence | null>(null)
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const { botId, sessionId, id } = event
  const l = reflectionLabels(event)
  useEffect(() => {
    if (!open || data) return
    const controller = new AbortController()
    const params = new URLSearchParams({ sessionId, runId: id })
    void fetch(`/api/bots/${encodeURIComponent(botId)}/reflection-timeline?${params}`, { signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error()
        return response.json() as Promise<Evidence>
      })
      .then(payload => { if (!controller.signal.aborted) setData(payload) })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [open, data, botId, sessionId, id])
  return (
    <details className="mt-2" onToggle={e => { setFailed(false); setOpen(e.currentTarget.open) }}>
      <summary className="cursor-pointer">{l.evidence}</summary>
      {failed ? t('requestFailed') : !data ? t('loading') : (
        <div className="mt-1 rounded-md bg-muted/50 px-2 py-1">
          {(data.changedFiles ?? []).map(item => (
            <p key={`${item.action}:${item.path}`}>
              {item.path} · {l.action[item.action]}{(item.addedLines > 0 || item.removedLines > 0) ? ` (+${item.addedLines} -${item.removedLines})` : ''}
            </p>
          ))}
          {data.removedLines.length > 0 && <p>MEMORY.md · {l.removed}：{data.removedLines.join(', ')}</p>}
          {data.duplicates.map(item => <p key={item.path}>{item.path} · {t('botReflectionDuplicate', { path: item.duplicateOf })}</p>)}
        </div>
      )}
    </details>
  )
}

function ReflectionRow({ event }: Props) {
  const { status, stage } = event
  const running = status === 'running'
  const [manual, setManual] = useState<boolean | null>(null)
  const open = manual ?? running
  const detailId = useId()
  const detail = useRef<HTMLDivElement>(null)
  const followedTop = useRef(0)
  const l = reflectionLabels(event)
  const start = new Date(event.startedAt)
  const current = status === 'done' ? reflectionStages.length : reflectionStages.indexOf(stage)

  useLayoutEffect(() => {
    const body = detail.current
    if (!body || !running || manual !== null) return
    const active = body.querySelector<HTMLElement>('[aria-current="step"]')
    if (!active) return
    const overflow = active.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom
    if (overflow > 0) body.scrollTop += overflow
    followedTop.current = body.scrollTop
  }, [running, manual, stage])

  function read() {
    if (manual !== null) return
    setManual(true)
    emitReadingIntent(detail.current ?? undefined)
  }

  return (
    <article className="quickforge-bot-reflection mx-4 my-2 min-w-0 pl-3 text-[13px] leading-relaxed" data-reflection-run-id={event.id} data-status={status} aria-label={t('botReflection')}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <strong className="inline-flex items-center gap-2 text-[13px] font-semibold text-[var(--reflection-tone)]">
          <MoonStar size={16} aria-hidden="true" />{l.title[status]}
        </strong>
        {Number.isFinite(start.getTime()) && (
          <time className="tabular-nums" dateTime={event.startedAt} title={start.toLocaleString(getDateLocale())}>
            {start.toLocaleTimeString(getDateLocale(), { hour: '2-digit', minute: '2-digit', hour12: false })}
          </time>
        )}
        <Elapsed event={event} label={l.elapsed} />
        <button
          type="button"
          className="inline-flex min-h-6 items-center gap-0.5 rounded-md px-1 hover:bg-muted hover:text-foreground"
          aria-controls={detailId}
          aria-expanded={open}
          onClick={(e) => {
            setManual(!open)
            emitReadingIntent(e.currentTarget)
          }}
        >
          {open ? t('collapse') : l.expand}<ChevronRight size={13} className={open ? 'rotate-90' : ''} aria-hidden="true" />
        </button>
      </div>
      <p className="mt-1" role="status">{l.result}</p>
      {open && (
        <div
          className="quickforge-bot-reflection-body mt-2 text-xs leading-5 text-muted-foreground"
          id={detailId}
          ref={detail}
          role="group"
          aria-label={l.details}
          tabIndex={0}
          onFocus={read}
          onPointerDown={read}
          onTouchStart={read}
          onWheel={read}
          onScroll={(e) => { if (e.currentTarget.scrollTop !== followedTop.current) read() }}
        >
          <ol>
            {reflectionStages.map((name, i) => {
              const passed = i < current
              const active = i === current
              const description = passed ? l.facts[name] || t('done')
                : !active ? (running ? l.waiting : l.skipped)
                : running ? t('running') : status === 'unchanged' ? t('botReflectionUnchanged') : l.stopped
              return (
                <li key={name} aria-current={active ? 'step' : undefined} className="relative pb-2.5 pl-7 last:pb-0">
                  <span className="quickforge-bot-reflection-pin" data-passed={passed} aria-hidden="true">
                    {passed ? <Check size={12} /> : !active ? i + 1 : running ? <Loader2 size={12} className="motion-safe:animate-spin" /> : <Info size={12} />}
                  </span>
                  <strong className="mr-3 text-[13px] font-medium">{l.stage[name]}</strong>
                  <span className="max-sm:block">{description}</span>
                </li>
              )
            })}
          </ol>
          {status === 'done' && !!(event.duplicateCount || event.mergedCount || event.changedFileCount) && <ReflectionEvidence event={event} />}
          <div className="mt-2 flex items-start gap-1.5">
            <ShieldCheck className="mt-0.5 shrink-0" size={14} aria-hidden="true" />
            <span>{t(event.trigger === 'manual' ? 'botReflectionManual' : 'botReflectionScheduled')} · {t(event.depth === 'deep' ? 'botReflectionDeep' : 'botReflectionLight')} · {l.scope}</span>
          </div>
        </div>
      )}
    </article>
  )
}
