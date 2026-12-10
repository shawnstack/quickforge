import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { BotSummary } from '@/components/bots/bots-data'
import { projectMark, type WorkbenchProject } from '../workbench-analog-data'
import { fmtHm } from '../workbench-format'
import { botChip, chipToneClass, dayLabel, fmtSince } from './workbench-analog-helpers'
import type { Arrival, DrawerTarget, Running } from './workbench-analog-types'

export function renderRunningNowCard(params: {
  runningNow: Running[]
  now: number
  onNewChat: (projectId?: string) => void
  onOpenRunningSession: (sessionId: string) => void
  onOpenDrawer: (target: DrawerTarget) => void
}) {
  const { runningNow, now, onNewChat, onOpenRunningSession, onOpenDrawer } = params
  return (
    <section className="qf-wb9__card">
      <div className="qf-wb9__card__head">
        <h2>{t('wbNow')}</h2>
        <span className="qf-wb9__mono qf-wb9__muted">{t('wbRunningCount', { count: runningNow.length })}</span>
      </div>
      {runningNow.length === 0 ? (
        <div className="qf-wb9__calm-line">
          <span>{t('wbNowEmpty')}</span>
          <button type="button" className="qf-wb9__minibtn" onClick={() => onNewChat()}>{t('wbProjectNewChat')}</button>
        </div>
      ) : (
        <div className="qf-wb9__stack">
          {runningNow.map((item) => (
            <button
              key={item.key}
              type="button"
              className="qf-wb9__itemrow"
              onClick={() => {
                if (item.kind === 'session') onOpenRunningSession(item.refId)
                else onOpenDrawer({ kind: item.kind, id: item.refId })
              }}
            >
              <span className="qf-wb9__running">{t('wbRunning')}</span>
              <span className="qf-wb9__itemrow__name">{item.name}</span>
              <span className="qf-wb9__itemrow__kind">{item.kind === 'bot' ? t('wbKindHeartbeat') : item.kind === 'task' ? t('wbKindTask') : t('wbKindSession')}</span>
              <span className="qf-wb9__mono qf-wb9__muted">{fmtSince(item.since, now)}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

export function renderProjectsCard(params: {
  projects: WorkbenchProject[]
  sessionCountByProject: Map<string, number>
  projectFilter: string | null
  now: number
  onToggleProjectFilter: (projectId: string) => void
  onNewChat: (projectId?: string) => void
}) {
  const { projects, sessionCountByProject, projectFilter, now, onToggleProjectFilter, onNewChat } = params
  if (projects.length === 0) return null
  return (
    <section className="qf-wb9__card">
      <div className="qf-wb9__card__head">
        <h2>{t('wbActiveProjects')}</h2>
        <span className="qf-wb9__mono qf-wb9__muted">{t('wbProjectsCount', { count: projects.length })}</span>
      </div>
      <div className="qf-wb9__stack">
        {projects.slice(0, 6).map((project) => {
          const cnt = sessionCountByProject.get(project.id) ?? 0
          const active = projectFilter === project.id
          return (
            <div key={project.id} className={cn('qf-wb9__projrow', active && 'qf-wb9__projrow--active')}>
              <button
                type="button"
                className="qf-wb9__projrow__main"
                aria-pressed={active}
                onClick={() => onToggleProjectFilter(project.id)}
              >
                <span className="qf-wb9__projrow__mark qf-wb9__mono" aria-hidden="true">{projectMark(project.name)}</span>
                <span className="qf-wb9__projrow__info">
                  <span className="qf-wb9__projrow__name">{project.name}</span>
                  <span className="qf-wb9__projrow__path qf-wb9__mono">{project.path}</span>
                </span>
                <span className="qf-wb9__projrow__count qf-wb9__mono">
                  {cnt > 0 ? t('wbProjectSessions', { count: cnt }) : project.lastOpenedAt ? dayLabel(project.lastOpenedAt, now) : '—'}
                </span>
              </button>
              <button
                type="button"
                className="qf-wb9__minibtn qf-wb9__projrow__new"
                onClick={() => onNewChat(project.id)}
              >
                {t('wbProjectNewChat')}
              </button>
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function renderArrivalsCard(params: {
  displayArrivals: Arrival[]
  onOpenArrival: (item: Arrival) => void
}) {
  const { displayArrivals, onOpenArrival } = params
  return (
    <section className="qf-wb9__card">
      <div className="qf-wb9__card__head">
        <h2>{t('wbArrivals')}</h2>
        <span className="qf-wb9__hint">{t('wbSinceObserved')}</span>
      </div>
      {displayArrivals.length === 0 ? <p className="qf-wb9__empty">{t('wbaArrivalsEmpty')}</p> : (
        <div className="qf-wb9__stack">
          {displayArrivals.map((item) => (
            <button key={item.key} type="button" className="qf-wb9__itemrow" onClick={() => onOpenArrival(item)} title={item.note || undefined}>
              <i className={cn('qf-wb9__dot', item.ok ? 'qf-wb9__dot--ok' : 'qf-wb9__dot--err')} aria-hidden="true" />
              <span className="qf-wb9__itemrow__name">{item.name}</span>
              <span className="qf-wb9__mono qf-wb9__muted">{fmtHm(item.at)}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

export function renderFleetCard(params: {
  bots: BotSummary[] | null
  onOpenDrawer: (target: DrawerTarget) => void
}) {
  const { bots, onOpenDrawer } = params
  if ((bots ?? []).length === 0) return null
  return (
    <section className="qf-wb9__card">
      <div className="qf-wb9__card__head">
        <h2>{t('wbFleet')}</h2>
        <span className="qf-wb9__mono qf-wb9__muted">{t('wbCountUnits', { count: (bots ?? []).length })}</span>
      </div>
      <div className="qf-wb9__stack">
        {(bots ?? []).map((bot) => {
          const chip = botChip(bot)
          return (
            <button key={bot.id} type="button" className="qf-wb9__itemrow" onClick={() => onOpenDrawer({ kind: 'bot', id: bot.id })} title={t('wbOpenDetailHint')}>
              <i className={cn('qf-wb9__dot', chipToneClass(chip.tone))} aria-hidden="true" />
              <span className="qf-wb9__itemrow__name">{bot.name}</span>
              {chip.tone === 'ok' ? <span className="qf-wb9__running">{chip.text}</span> : <span className={cn('qf-wb9__itemrow__state', chip.tone === 'err' && 'qf-wb9__itemrow__state--err')}>{chip.text}</span>}
            </button>
          )
        })}
      </div>
    </section>
  )
}

export function renderAutomationNudge(params: {
  visible: boolean
  onOpenScheduledTasks: () => void
  onNewBot: () => void
}) {
  const { visible, onOpenScheduledTasks, onNewBot } = params
  if (!visible) return null
  return (
    <div className="qf-wb9__nudge">
      <div className="qf-wb9__nudge__copy">
        <b>{t('wbAutoNudgeTitle')}</b>
        <span>{t('wbAutoNudgeDesc')}</span>
      </div>
      <div className="qf-wb9__nudge__acts">
        <button type="button" className="qf-wb9__minibtn" onClick={onOpenScheduledTasks}>{t('wbAutoNudgeTasks')}</button>
        <button type="button" className="qf-wb9__minibtn" onClick={onNewBot}>{t('wbAutoNudgeBot')}</button>
      </div>
    </div>
  )
}
