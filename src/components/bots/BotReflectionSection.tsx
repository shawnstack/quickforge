import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { getDateLocale, t, type AppTextKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { DIALOG_FIELD, DIALOG_GHOST } from './bot-dialog-styles'
import { SwitchRow } from './BotSettingsSections'
import {
  isBotConflict,
  requestBotReflection,
  type BotReflectionReport,
  type BotReflectionRequest,
  type BotReflectionState,
} from './bots-data'

const smallButton = cn(DIALOG_GHOST, 'h-7 gap-1 px-2 text-xs disabled:opacity-50')
const field = cn(DIALOG_FIELD, 'h-7 w-auto max-w-full px-2 py-0 text-xs focus-visible:ring-2 focus-visible:ring-ring')
const hint = 'text-[11px] leading-4 text-muted-foreground'
const findings = {
  memory: 'botReflectionMemory',
  heartbeat: 'botReflectionHeartbeat',
  scripts: 'botReflectionScripts',
  tasks: 'botReflectionTasks',
  lessons: 'botReflectionLessons',
} as const
const sources = new Map<string, AppTextKey>([
  ['memory', findings.memory], ['heartbeat', findings.heartbeat], ['scripts', findings.scripts],
  ['worklog', 'botReflectionWorklog'], ['messages', 'botReflectionMessages'],
])
const proposalStatus = {
  pending: 'botReflectionArchived',
  applied: 'botReflectionApplied',
  dismissed: 'botReflectionDismissed',
  restored: 'botReflectionRestored',
  conflict: 'botReflectionConflict',
} as const
const lastStatus = { done: 'done', unchanged: 'botReflectionUnchanged', failed: 'botReflectionFailed' } as const

const changeActionLabel = {
  created: 'botReflectionChangeCreated',
  modified: 'botReflectionChangeModified',
  deleted: 'botReflectionChangeDeleted',
} as const

function dateTime(date: string | null) {
  return date ? new Date(date).toLocaleString(getDateLocale(), { dateStyle: 'short', timeStyle: 'short' }) : '—'
}

function ReflectionReport({ report, disabled, onRestore }: {
  report: BotReflectionReport
  disabled: boolean
  onRestore: () => void
}) {
  const { proposal, snapshot } = report
  const changes = report.workspaceChanges ?? []
  const statusTag = snapshot?.status ?? proposal?.status ?? null
  const canRestore = snapshot?.status === 'applied' || (!snapshot && proposal?.status === 'applied')
  const text = 'max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border p-2 text-[11px] leading-4'
  return (
    <details className="border-b border-border py-1 last:border-b-0">
      <summary className="cursor-pointer py-1 text-muted-foreground hover:text-foreground">
        {dateTime(report.createdAt)} · {t(report.trigger === 'manual' ? 'botReflectionManual' : 'botReflectionScheduled')} · {t(report.depth === 'deep' ? 'botReflectionDeep' : 'botReflectionLight')}
        {statusTag && ` · ${t(proposalStatus[statusTag])}`}
        {typeof report.toolCalls === 'number' && report.toolCalls > 0 && ` · ${t('botReflectionToolCalls', { count: String(report.toolCalls) })}`}
        <span className="block text-foreground">{report.summary}</span>
        {report.limited.length > 0 && (
          <span className={hint}>{t('botReflectionLimited', { sources: report.limited.map((key) => {
            const label = sources.get(key)
            return label ? t(label) : key
          }).join(' · ') })}</span>
        )}
      </summary>
      <div className="space-y-2 py-1">
        {(Object.keys(findings) as (keyof typeof findings)[]).map((key) => report.findings[key] && (
          <div key={key} className="whitespace-pre-wrap"><span className={hint}>{t(findings[key])} · </span>{report.findings[key]}</div>
        ))}
        {report.suggestedNote && <div><span className={hint}>{t('botReflectionSuggestedNote')} · </span>{report.suggestedNote}</div>}
        {changes.length > 0 && (
          <div className="space-y-0.5">
            <div className={hint}>{t('botReflectionChanges')} ({changes.length})</div>
            {changes.map((item) => (
              <div className="font-mono text-[11px]" key={`${item.action}:${item.path}`}>
                {item.path} · {t(changeActionLabel[item.action])}
                {(item.addedLines > 0 || item.removedLines > 0) && ` (+${item.addedLines} -${item.removedLines})`}
              </div>
            ))}
          </div>
        )}
        {report.scripts.map((script) => (
          <div className="font-mono text-[11px]" key={script.path}>
            {script.path}{script.duplicateOf && ` · ${t('botReflectionDuplicate', { path: script.duplicateOf })}`}
          </div>
        ))}
        {proposal && (
          <>
            <div className={hint}>{t('botReflectionBefore')}</div>
            <pre className={text} tabIndex={0}>{proposal.before}</pre>
            <div className={hint}>{t('botReflectionAfter')}</div>
            <pre className={text} tabIndex={0}>{proposal.after}</pre>
          </>
        )}
        {canRestore && (
          <button type="button" className={smallButton} disabled={disabled} onClick={onRestore}>{t('botReflectionRestore')}</button>
        )}
      </div>
    </details>
  )
}

export function BotReflectionSection({ botId, onMemoryChange }: {
  botId: string
  onMemoryChange: () => void
}) {
  const [state, setState] = useState<BotReflectionState | null>(null)
  const [pending, setPending] = useState<'read' | 'write' | 'run' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [timeDraft, setTimeDraft] = useState<string | null>(null)
  const sequence = useRef(0)
  const writing = useRef(false)

  const update = useCallback(async (request: BotReflectionRequest = {}, refreshMemory = false) => {
    if (writing.current) return
    const id = ++sequence.current
    const action = 'action' in request ? request.action : null
    writing.current = 'revision' in request || !!action
    setPending(action === 'run' ? 'run' : writing.current ? 'write' : 'read')
    setError(null)
    try {
      let result: BotReflectionState
      try {
        result = await requestBotReflection(botId, request)
      } catch (err) {
        if (id !== sequence.current || !isBotConflict(err)) throw err
        setError(t('botReflectionChanged'))
        result = await requestBotReflection(botId)
        refreshMemory = true
      }
      if (id !== sequence.current) return
      if ('time' in request && result.settings.time === request.time) setTimeDraft(null)
      if ('cursor' in request && request.cursor && !refreshMemory) {
        setState((current) => {
          const reports = new Map(current?.reports.map((report) => [report.id, report] as const))
          for (const report of result.reports) reports.set(report.id, report)
          return { ...result, reports: [...reports.values()] }
        })
      } else {
        setState(result)
      }
      if ((refreshMemory && !result.running) || action === 'run' || action === 'restore') onMemoryChange()
    } catch (err) {
      if (id === sequence.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (id === sequence.current) {
        writing.current = false
        setPending(null)
      }
    }
  }, [botId, onMemoryChange])

  useEffect(() => {
    void update()
  }, [update])

  useEffect(() => () => { sequence.current++ }, [])

  useEffect(() => {
    if (!state?.running || pending) return
    const timer = window.setTimeout(() => void update({}, true), 5000)
    return () => window.clearTimeout(timer)
  }, [state, pending, error, update])

  const settings = state?.settings
  const running = state?.running || pending === 'run'
  const disabled = !!running || pending === 'write'
  return (
    <section className="mb-5 text-xs" aria-label={t('botReflection')}>
      <div className="flex items-center justify-between">
        <div className={hint}>{t('botReflection')}</div>
        <button type="button" className={smallButton} aria-label={t('refresh')} disabled={pending === 'write' || pending === 'run'} onClick={() => void update({}, true)}>
          <RefreshCw className={cn('size-3', pending === 'read' && 'animate-spin')} />
        </button>
      </div>
      {error && <div role="alert" className="mt-1 text-destructive">{error}</div>}
      {settings && state && (
        <>
          <SwitchRow label={t('botReflectionEnabled')} hint={t('botReflectionSchedule')} checked={settings.enabled} disabled={disabled}
            onToggle={() => void update({ revision: settings.revision, enabled: !settings.enabled })} />
          <div className="flex flex-wrap items-center justify-between gap-2 py-2">
            <label className="flex flex-wrap items-center gap-2">
              {t('botReflectionTime')}
              <input type="time" value={timeDraft ?? settings.time} disabled={disabled} className={field} onChange={(event) => setTimeDraft(event.target.value)} />
            </label>
            {timeDraft !== null && timeDraft !== settings.time && (
              <button type="button" className={smallButton} disabled={disabled || !timeDraft} onClick={() => void update({ revision: settings.revision, time: timeDraft })}>{t('save')}</button>
            )}
          </div>
          <SwitchRow label={t('botReflectionSafe')} hint={t('botReflectionHint')} checked={settings.mode === 'safe'} disabled={disabled}
            onToggle={() => void update({ revision: settings.revision, mode: settings.mode === 'safe' ? 'review' : 'safe' })} />
          <div className="flex flex-wrap items-center gap-2 py-2">
            <button type="button" className={smallButton} disabled={disabled} onClick={() => void update({ action: 'run' })}>
              {running && <Loader2 className="size-3 animate-spin" />}{running ? t('running') : t('botReflectionRun')}
            </button>
            <span className={hint}>{t('botReflectionChat')}</span>
            <span className={hint}>{t('botReflectionRunHint')}</span>
          </div>
          <div className={cn(hint, 'flex flex-wrap gap-x-3')} role="status">
            <span>{t('botReflectionLast')} {dateTime(settings.lastRunAt)}{settings.lastStatus && ` · ${t(lastStatus[settings.lastStatus])}`}</span>
            {settings.enabled && <span>{t('botReflectionNext')} {dateTime(settings.nextRunAt)}</span>}
          </div>
          <div className={cn(hint, 'mt-2')}>{t('botReflectionReports')}</div>
          <div className="max-h-[min(20rem,45dvh)] overflow-y-auto leading-5 [overflow-wrap:anywhere]">
            {!state.reports.length && <div className={hint}>{t('botReflectionEmpty')}</div>}
            {state.reports.map((report) => (
              <ReflectionReport key={report.id} report={report} disabled={disabled} onRestore={() => void update({ action: 'restore', reportId: report.id })} />
            ))}
            {state.nextCursor && (
              <button type="button" className={smallButton} disabled={!!pending} onClick={() => void update({ cursor: state.nextCursor! })}>{t('botReflectionMore')}</button>
            )}
          </div>
        </>
      )}
    </section>
  )
}
