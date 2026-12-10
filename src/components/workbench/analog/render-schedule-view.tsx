import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { BotSummary } from '@/components/bots/bots-data'
import type { ScheduledTask } from '@/components/scheduled-tasks/scheduled-tasks-types'
import { fmtHm } from '../workbench-format'
import {
  botChip,
  chipToneClass,
  displayScope,
  fmtClockLeft,
  fmtLeft,
  fmtSince,
  intervalText,
  isBusy,
  parseOr,
  RING_C,
  RING_R,
  scheduleTypeText,
  taskChip,
} from './workbench-analog-helpers'
import { CloseIcon, SearchIcon } from './workbench-analog-primitives'
import type { DrawerTarget, Flight, TimelineDot, TimelineTick } from './workbench-analog-types'

export function renderScheduleView(params: {
  now: number
  bots: BotSummary[] | null
  tasks: ScheduledTask[] | null
  loadError: string | null
  allFlights: Flight[]
  flights: Flight[]
  nextFlight: Flight | null
  nextKey: string | null
  nextName: string
  nextKind: string
  nextMeta: string
  nextProgress: number | null
  nextIsOverdue: boolean
  botFlightCount: number
  taskFlightCount: number
  timelineTicksList: TimelineTick[]
  timelineDots: TimelineDot[]
  filter: 'all' | 'bot' | 'task'
  query: string
  actionBusy: boolean
  onSetFilter: (filter: 'all' | 'bot' | 'task') => void
  onSetQuery: (query: string) => void
  onOpenDrawer: (target: DrawerTarget) => void
  onWake: (botId: string) => void
}) {
  const {
    now, bots, tasks, loadError, allFlights, flights, nextFlight, nextKey, nextName, nextKind,
    nextMeta, nextProgress, nextIsOverdue, botFlightCount, taskFlightCount, timelineTicksList,
    timelineDots, filter, query, actionBusy, onSetFilter, onSetQuery, onOpenDrawer, onWake,
  } = params

  return (
    <>
      <div className={cn('qf-wb9__next', nextIsOverdue && 'qf-wb9__next--overdue')}>
        <div className="qf-wb9__next__ring" aria-hidden="true">
          {nextProgress !== null ? (
            <svg viewBox="0 0 84 84">
              <circle className="qf-wb9__ring-track" cx="42" cy="42" r={RING_R} />
              <circle className="qf-wb9__ring-arc" cx="42" cy="42" r={RING_R} strokeDasharray={RING_C.toFixed(1)} strokeDashoffset={(RING_C * (1 - nextProgress)).toFixed(1)} />
            </svg>
          ) : null}
          <b className="qf-wb9__mono">{nextProgress !== null ? `${Math.round(nextProgress * 100)}%` : '—'}</b>
        </div>
        <div className="qf-wb9__next__what">
          <span className="qf-wb9__next__kind">{nextKind}</span>
          <span className="qf-wb9__next__name" title={nextName}>{nextName}</span>
          <span className="qf-wb9__next__meta" title={nextMeta}>{nextMeta || t('wbNoFlights')}</span>
        </div>
        <div className="qf-wb9__next__eta">
          <b className="qf-wb9__mono">{nextFlight ? fmtClockLeft(nextFlight.at - now) : '--:--:--'}</b>
          <span>{nextIsOverdue ? t('wbOverdueBy') : t('wbUntilWake')}</span>
        </div>
        <div className="qf-wb9__next__acts">
          <button type="button" className="qf-wb9__nextbtn qf-wb9__nextbtn--primary" disabled={!nextFlight} onClick={() => nextFlight && onOpenDrawer(nextFlight.kind === 'bot' ? { kind: 'bot', id: nextFlight.bot.id } : { kind: 'task', id: nextFlight.task.id })}>
            {t('wbOpenDetailHint')}
          </button>
          {nextFlight?.kind === 'bot' ? (
            <button type="button" className="qf-wb9__nextbtn" disabled={actionBusy || isBusy(nextFlight.bot)} onClick={() => onWake(nextFlight.bot.id)}>{t('wbWakeNow')}</button>
          ) : null}
        </div>
      </div>

      <div className="qf-wb9__timeline" aria-hidden="true">
        <div className="qf-wb9__timeline__line" />
        {timelineTicksList.map((tick) => (
          <div key={tick.label} className="qf-wb9__timeline__tick" style={{ left: `${tick.pct}%` }}>
            <span className="qf-wb9__mono">{tick.label}</span>
          </div>
        ))}
        <div className="qf-wb9__timeline__now"><span className="qf-wb9__mono">{t('wbNowAt')} {fmtHm(now)}</span></div>
        {timelineDots.map((dot) => {
          const flight = allFlights.find((f) => f.key === dot.key)
          const running = flight?.kind === 'bot' ? isBusy(flight.bot) : flight?.kind === 'task' ? flight.task.status === 'running' : false
          return (
            <i
              key={dot.key}
              className={cn('qf-wb9__timeline__dot', dot.isNext && 'qf-wb9__timeline__dot--next', running && 'qf-wb9__timeline__dot--running')}
              style={{ left: `${dot.pct}%` }}
              title={flight ? `${flight.kind === 'bot' ? flight.bot.name : flight.task.title} · ${fmtHm(dot.at)}` : undefined}
            />
          )
        })}
      </div>

      <div className="qf-wb9__filterbar">
        <div className="qf-wb9__seg" role="group" aria-label={t('wbDepartures')}>
          {([['all', t('wbFilterAll'), allFlights.length], ['bot', t('wbFilterBots'), botFlightCount], ['task', t('wbFilterTasks'), taskFlightCount]] as const).map(([key, label, count]) => (
            <button key={key} type="button" className={cn(filter === key && 'qf-wb9__is-on')} aria-pressed={filter === key} onClick={() => onSetFilter(key)}>
              {label} <small className="qf-wb9__mono">{count}</small>
            </button>
          ))}
        </div>
        <div className="qf-wb9__search">
          <SearchIcon />
          <input type="search" value={query} onChange={(e) => onSetQuery(e.target.value)} placeholder={t('wbSearch')} aria-label={t('wbSearch')} />
          {query ? (
            <button type="button" className="qf-wb9__search__clear" aria-label={t('wbClearSearch')} onClick={() => onSetQuery('')}><CloseIcon /></button>
          ) : null}
        </div>
      </div>

      <ul className="qf-wb9__queue" aria-busy={bots === null}>
        <li className="qf-wb9__queue__head" aria-hidden="true">
          <span>{t('wbColTime')}</span><span>{t('wbColFlight')}</span><span>{t('wbColStatus')}</span><span>{t('wbColCountdown')}</span>
        </li>
        {!loadError && bots === null
          ? [0, 1, 2, 3].map((i) => <li key={i} className="qf-wb9__skrow" aria-hidden="true"><i /><i /><i /><i /></li>)
          : null}
        {!loadError && bots !== null && flights.length === 0
          ? <li className="qf-wb9__empty">{bots.length === 0 && tasks?.length === 0 ? t('workbenchNoBots') : t('wbNoFlights')}</li>
          : null}
        {flights.map((flight) => {
          const chip = flight.kind === 'bot' ? botChip(flight.bot) : taskChip(flight.task)
          const name = flight.kind === 'bot' ? flight.bot.name : flight.task.title
          const sub = flight.kind === 'bot'
            ? [displayScope(flight.bot.projectId ?? ''), `HEARTBEAT / ${intervalText(flight.bot.heartbeat?.intervalMinutes ?? 60)}`].filter(Boolean).join(' · ')
            : [displayScope(flight.task.projectName ?? flight.task.projectId ?? ''), scheduleTypeText(flight.task.scheduleType)].filter(Boolean).join(' · ')
          const isNext = flight.key === nextKey
          const running = chip.tone === 'ok'
          return (
            <li key={flight.key}>
              <button
                type="button"
                className={cn('qf-wb9__row', isNext && 'qf-wb9__row--next')}
                title={t('wbOpenDetailHint')}
                onClick={() => onOpenDrawer(flight.kind === 'bot' ? { kind: 'bot', id: flight.bot.id } : { kind: 'task', id: flight.task.id })}
              >
                <span className="qf-wb9__mono qf-wb9__row__time">{running ? '—' : fmtHm(flight.at)}</span>
                <span className="qf-wb9__row__name">
                  <i className={cn('qf-wb9__dot', isNext ? 'qf-wb9__dot--next' : chipToneClass(chip.tone))} aria-hidden="true" />
                  <span>
                    {name}
                    <small className="qf-wb9__row__sub">{sub}</small>
                  </span>
                </span>
                {running ? <span className="qf-wb9__running">{t('wbRunning')}</span> : <span className="qf-wb9__row__state">{chip.text}</span>}
                <span className={cn('qf-wb9__mono qf-wb9__row__eta', flight.at <= now && !running && 'qf-wb9__row__eta--overdue')}>
                  {running ? fmtSince(parseOr(flight.kind === 'bot' ? flight.bot.heartbeat?.lastWakeAt : flight.task.lastRunAt, now), now) : fmtLeft(flight.at - now)}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}
