import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { formatTokenCount, type TodayStats } from '@/lib/workbench-today-stats'
import type { BotSummary } from '@/components/bots/bots-data'
import type { TodayRhythm, WorkbenchProject, WorkbenchSession } from '../workbench-analog-data'
import { fmtHm } from '../workbench-format'
import { fmtSince, RING_R } from './workbench-analog-helpers'
import { CloseIcon, SearchIcon } from './workbench-analog-primitives'
import type { DrawerTarget, SessionFilter } from './workbench-analog-types'

export function renderSessionsView(params: {
  now: number
  bots: BotSummary[] | null
  loadError: string | null
  today: TodayStats | null
  focusSession: WorkbenchSession | null
  focusSessionRunning: boolean
  focusSessionSince: number
  rhythm: TodayRhythm
  visibleRecentSessions: WorkbenchSession[]
  filteredSessions: WorkbenchSession[]
  sessionCounts: { all: number; pinned: number; today: number; running: number }
  sessionFilter: SessionFilter
  activeProjectFilter: WorkbenchProject | null
  query: string
  drawer: DrawerTarget | null
  runningSessionIds: Set<string>
  sessionSince: ReadonlyMap<string, number>
  sessionScopeName: (session: WorkbenchSession) => string
  sessionTimeLabel: (ts: number) => string
  onNewChat: (projectId?: string) => void
  onSelectProject: () => void
  onOpenChatSession: (sessionId: string) => void
  onOpenDrawer: (target: DrawerTarget) => void
  onSetSessionFilter: (filter: SessionFilter) => void
  onClearProjectFilter: () => void
  onSetQuery: (query: string) => void
}) {
  const {
    now, bots, loadError, today, focusSession, focusSessionRunning, focusSessionSince,
    rhythm, visibleRecentSessions, filteredSessions, sessionCounts, sessionFilter,
    activeProjectFilter, query, drawer, runningSessionIds, sessionSince,
    sessionScopeName, sessionTimeLabel, onNewChat, onSelectProject, onOpenChatSession,
    onOpenDrawer, onSetSessionFilter, onClearProjectFilter, onSetQuery,
  } = params

  return (
    <>
      {!focusSession ? (
        <div className="qf-wb9__next qf-wb9__next--ready">
          <div className="qf-wb9__next__ring qf-wb9__next__ring--badge" aria-hidden="true">
            <b className="qf-wb9__mono">{today?.sessions != null ? String(today.sessions) : '0'}</b>
            <span>{t('wbToday')}</span>
          </div>
          <div className="qf-wb9__next__what">
            <span className="qf-wb9__next__kind">{t('wbReadyEyebrow')}</span>
            <span className="qf-wb9__next__name">{t('wbReadyTitle')}</span>
            <span className="qf-wb9__next__meta">{t('wbReadyDesc')}</span>
          </div>
          <div className="qf-wb9__next__acts">
            <button type="button" className="qf-wb9__nextbtn qf-wb9__nextbtn--primary" onClick={() => onNewChat()}>{t('wbNewChat')}</button>
            <button type="button" className="qf-wb9__nextbtn" onClick={onSelectProject}>{t('wbSelectProject')}</button>
          </div>
        </div>
      ) : (
        <div className="qf-wb9__next">
          <div className="qf-wb9__next__ring qf-wb9__next__ring--badge" aria-hidden="true">
            {focusSessionRunning ? (
              <svg viewBox="0 0 84 84">
                <circle className="qf-wb9__ring-track" cx="42" cy="42" r={RING_R} />
                <circle className="qf-wb9__ring-pulse" cx="42" cy="42" r={RING_R} />
              </svg>
            ) : null}
            <b className="qf-wb9__mono">
              {focusSessionRunning ? fmtSince(focusSessionSince, now) : sessionTimeLabel(focusSession.lastModified)}
            </b>
            <span>{focusSessionRunning ? t('wbRunning') : t('wbLastActive')}</span>
          </div>
          <div className="qf-wb9__next__what">
            <span className="qf-wb9__next__kind">
              {focusSessionRunning ? <i className="qf-wb9__live-dot" aria-hidden="true" /> : null}
              {focusSessionRunning ? t('wbInProgress') : t('wbResumeLast')}
              {' · '}
              {sessionScopeName(focusSession)}
              {focusSession.pinnedAt !== null ? ` · ${t('wbPinnedTag')}` : ''}
            </span>
            <span className="qf-wb9__next__name" title={focusSession.title}>{focusSession.title}</span>
            <span className="qf-wb9__next__meta" title={focusSession.preview || undefined}>
              {focusSession.preview || sessionScopeName(focusSession)}
            </span>
            {focusSession.messageCount > 0 || focusSession.totalTokens > 0 ? (
              <div className="qf-wb9__next__stats qf-wb9__mono">
                {focusSession.messageCount > 0 ? <span>{t('wbMessagesCount', { count: focusSession.messageCount })}</span> : null}
                {focusSession.totalTokens > 0 ? <span>{formatTokenCount(focusSession.totalTokens)} tokens</span> : null}
              </div>
            ) : null}
          </div>
          <div className="qf-wb9__next__acts">
            <button type="button" className="qf-wb9__nextbtn qf-wb9__nextbtn--primary" onClick={() => onOpenChatSession(focusSession.id)}>
              {focusSessionRunning ? t('wbOpenChat') : t('wbContinueChat')}
            </button>
            <button type="button" className="qf-wb9__nextbtn" onClick={() => onOpenDrawer({ kind: 'session', id: focusSession.id })}>
              {t('wbOpenDetailHint')}
            </button>
          </div>
        </div>
      )}

      {rhythm.dots.length > 0 ? (
        <>
          <div className="qf-wb9__timeline-head">
            <span>{t('wbTodayRhythm')}</span>
            <span className="qf-wb9__mono">{t('wbTodayRhythmCount', { count: rhythm.dots.length })}</span>
          </div>
          <div className="qf-wb9__timeline" aria-label={t('wbTodayRhythm')}>
            <div className="qf-wb9__timeline__line" />
            <div className="qf-wb9__timeline__fill" style={{ width: '100%' }} />
            {rhythm.ticks.map((tick) => (
              <div key={`${tick.label}-${tick.pct}`} className="qf-wb9__timeline__tick" style={{ left: `${tick.pct}%` }}>
                <span className="qf-wb9__mono">{tick.label}</span>
              </div>
            ))}
            {rhythm.dots.map((dot) => (
              <button
                key={dot.sessionId}
                type="button"
                className={cn(
                  'qf-wb9__timeline__dot qf-wb9__timeline__dot--btn',
                  dot.tone === 'running' && 'qf-wb9__timeline__dot--running',
                  dot.tone === 'error' && 'qf-wb9__timeline__dot--err',
                  dot.tone === 'focus' && 'qf-wb9__timeline__dot--next',
                )}
                style={{ left: `${dot.pct}%` }}
                title={`${fmtHm(dot.at)} · ${dot.title}`}
                aria-label={dot.title}
                onClick={() => onOpenDrawer({ kind: 'session', id: dot.sessionId })}
              />
            ))}
          </div>
        </>
      ) : null}

      {visibleRecentSessions.length > 0 ? (
        <div className="qf-wb9__filterbar">
          <div className="qf-wb9__seg" role="group" aria-label={t('wbRecentWork')}>
            {([
              ['all', t('wbFilterAll'), sessionCounts.all],
              ['pinned', t('wbFilterPinned'), sessionCounts.pinned],
              ['today', t('wbFilterToday'), sessionCounts.today],
              ...(sessionCounts.running > 0 ? ([['running', t('wbFilterRunning'), sessionCounts.running]] as const) : []),
            ] as const).map(([key, label, count]) => (
              <button key={key} type="button" className={cn(sessionFilter === key && 'qf-wb9__is-on')} aria-pressed={sessionFilter === key} onClick={() => onSetSessionFilter(key)}>
                {label} <small className="qf-wb9__mono">{count}</small>
              </button>
            ))}
          </div>
          {activeProjectFilter ? (
            <span className="qf-wb9__chip">
              {t('wbFilterProject', { name: activeProjectFilter.name })}
              <button type="button" aria-label={t('wbClearProjectFilter')} onClick={onClearProjectFilter}>
                <CloseIcon />
              </button>
            </span>
          ) : null}
          <div className="qf-wb9__search">
            <SearchIcon />
            <input type="search" value={query} onChange={(e) => onSetQuery(e.target.value)} placeholder={t('wbSearchSessions')} aria-label={t('wbSearchSessions')} />
            {query ? (
              <button type="button" className="qf-wb9__search__clear" aria-label={t('wbClearSearch')} onClick={() => onSetQuery('')}><CloseIcon /></button>
            ) : null}
          </div>
        </div>
      ) : null}

      <ul className="qf-wb9__queue qf-wb9__queue--sessions" aria-busy={bots === null}>
        {visibleRecentSessions.length > 0 ? (
          <li className="qf-wb9__queue__head" aria-hidden="true">
            <span>{t('wbColTime')}</span><span>{t('wbColSession')}</span><span>{t('wbColUsage')}</span><span>{t('wbColStatus')}</span>
          </li>
        ) : null}
        {!loadError && bots === null
          ? [0, 1, 2, 3].map((i) => <li key={i} className="qf-wb9__skrow" aria-hidden="true"><i /><i /><i /><i /></li>)
          : null}
        {!loadError && bots !== null && visibleRecentSessions.length > 0 && filteredSessions.length === 0
          ? <li className="qf-wb9__empty">{t('wbNoFlights')}</li>
          : null}
        {filteredSessions.map((item) => {
          const running = runningSessionIds.has(item.id)
          const errored = !running && item.taskStatus === 'error'
          const scopeLabel = sessionScopeName(item)
          const usageParts = [
            item.messageCount > 0 ? t('wbMessagesCount', { count: item.messageCount }) : '',
            item.totalTokens > 0 ? formatTokenCount(item.totalTokens) : '',
          ].filter(Boolean).join(' · ')
          return (
            <li key={item.id}>
              <button
                type="button"
                className={cn(
                  'qf-wb9__row',
                  drawer?.kind === 'session' && drawer.id === item.id && 'qf-wb9__row--selected',
                )}
                title={t('wbOpenDetailHint')}
                onClick={() => onOpenDrawer({ kind: 'session', id: item.id })}
              >
                <span className="qf-wb9__mono qf-wb9__row__time">{running ? fmtSince(sessionSince.get(item.id) ?? item.lastModified, now) : sessionTimeLabel(item.lastModified)}</span>
                <span className="qf-wb9__row__name">
                  <i
                    className={cn(
                      'qf-wb9__dot',
                      running ? 'qf-wb9__dot--ok' : errored ? 'qf-wb9__dot--err' : item.pinnedAt !== null ? 'qf-wb9__dot--next' : 'qf-wb9__dot--idle',
                    )}
                    aria-hidden="true"
                  />
                  <span>
                    <span className="qf-wb9__row__titleline">
                      <span className="qf-wb9__row__titletext">{item.title}</span>
                      {item.pinnedAt !== null ? <span className="qf-wb9__pin">{t('wbPinnedTag')}</span> : null}
                    </span>
                    <small className="qf-wb9__row__sub">{item.preview ? `${scopeLabel} · ${item.preview}` : scopeLabel}</small>
                  </span>
                </span>
                <span className="qf-wb9__mono qf-wb9__row__usage">{usageParts || '—'}</span>
                {running ? (
                  <span className="qf-wb9__running">{t('wbRunning')}</span>
                ) : errored ? (
                  <span className="qf-wb9__row__state qf-wb9__row__state--err">{t('wbStatusInterrupted')}</span>
                ) : (
                  <span className="qf-wb9__row__state">{t('wbStatusDone')}</span>
                )}
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}
