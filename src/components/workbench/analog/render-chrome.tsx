import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { BotSummary } from '@/components/bots/bots-data'
import type { ProjectTokenShare } from '../workbench-analog-data'
import { pad } from '../workbench-format'
import { CloseIcon, FlapClock, PlusIcon, RefreshIcon } from './workbench-analog-primitives'
import type { DrawerTarget, Notam, SessionNotice, Toast } from './workbench-analog-types'

export function renderWorkbenchHeader(params: {
  now: number
  date: Date
  dateText: string
  refreshing: boolean
  updatedTitle: string | undefined
  onNewChat: () => void
  onRefresh: () => void
  onClose: () => void
}) {
  const { now, date, dateText, refreshing, updatedTitle, onNewChat, onRefresh, onClose } = params
  return (
    <header className="qf-wb9__top">
      <div className="qf-wb9__top__title">
        <b>{t('workbenchTitle')}</b>
        <span>{dateText}</span>
      </div>
      <FlapClock now={now} />
      <span className="qf-wb9__mono qf-wb9__top__seconds">:{pad(date.getSeconds())}</span>
      <div className="qf-wb9__top__right">
        <button className="qf-wb9__textbtn qf-wb9__textbtn--primary" type="button" onClick={onNewChat} aria-label={t('wbNewChat')}>
          <PlusIcon />
          <span>{t('wbNewChat')}</span>
        </button>
        <button className={cn('qf-wb9__textbtn', refreshing && 'qf-wb9__is-spin')} type="button" onClick={onRefresh} title={updatedTitle ?? t('wbRefresh')} aria-label={t('wbRefresh')}>
          <RefreshIcon />
          {t('wbRefresh')}
        </button>
        <button className="qf-wb9__iconbtn" type="button" onClick={onClose} aria-label={t('workbenchClose')} title={t('workbenchClose')}>
          <CloseIcon />
        </button>
      </div>
    </header>
  )
}

export function renderNotices(params: {
  notams: Notam[]
  sessionNotices: SessionNotice[]
  onWake: (botId: string) => void
  onEnterSession: (bot: BotSummary) => void
  onOpenDrawer: (target: DrawerTarget) => void
  onOpenChatSession: (sessionId: string) => void
  onDismiss: (key: string) => void
}) {
  const { notams, sessionNotices, onWake, onEnterSession, onOpenDrawer, onOpenChatSession, onDismiss } = params
  if (notams.length === 0 && sessionNotices.length === 0) return null
  return (
    <div className="qf-wb9__notices qf-wb9__col-main" role="status">
      {notams.map((item) => (
        <div key={item.key} className={cn('qf-wb9__notice', item.kind === 'warn' && 'qf-wb9__notice--warn')}>
          <i aria-hidden="true" />
          <b>{item.name}</b>
          <span title={item.text}>{item.text}</span>
          <span className="qf-wb9__notice__acts">
            <button type="button" onClick={() => onWake(item.bot.id)}>{t('wbWakeRetry')}</button>
            <button type="button" onClick={() => onEnterSession(item.bot)}>{t('wbOpenSession')}</button>
            <button type="button" onClick={() => onDismiss(item.key)}>{t('wbDismiss')}</button>
          </span>
        </div>
      ))}
      {sessionNotices.map((item) => (
        <div key={item.key} className="qf-wb9__notice qf-wb9__notice--session">
          <i aria-hidden="true" />
          <b>{item.name}</b>
          <span title={item.text}>{item.text}</span>
          <span className="qf-wb9__notice__acts">
            <button type="button" onClick={() => onOpenDrawer({ kind: 'session', id: item.session.id })}>{t('wbOpenDetailHint')}</button>
            <button type="button" onClick={() => onOpenChatSession(item.session.id)}>{t('wbOpenSession')}</button>
            <button type="button" onClick={() => onDismiss(item.key)}>{t('wbDismiss')}</button>
          </span>
        </div>
      ))}
    </div>
  )
}

export function renderMainCardHead(params: {
  mainView: 'schedule' | 'sessions'
  hasScheduleSurface: boolean
  scheduleCount: number
  sessionsCount: number
  onSelectSchedule: () => void
  onSelectSessions: () => void
}) {
  const { mainView, hasScheduleSurface, scheduleCount, sessionsCount, onSelectSchedule, onSelectSessions } = params
  return (
    <div className="qf-wb9__card__head">
      <h2>{mainView === 'schedule' ? t('wbDepartures') : t('wbRecentWork')}</h2>
      <span className="qf-wb9__hint">{mainView === 'schedule' ? t('wbDeparturesSub') : t('wbRecentWorkSub')}</span>
      {hasScheduleSurface ? (
        <div className="qf-wb9__seg qf-wb9__mode-switch" role="group" aria-label={t('workbenchTitle')}>
          <button
            type="button"
            className={cn(mainView === 'schedule' && 'qf-wb9__is-on')}
            aria-pressed={mainView === 'schedule'}
            onClick={onSelectSchedule}
          >
            {t('wbViewSchedule')} <small className="qf-wb9__mono">{scheduleCount}</small>
          </button>
          <button
            type="button"
            className={cn(mainView === 'sessions' && 'qf-wb9__is-on')}
            aria-pressed={mainView === 'sessions'}
            onClick={onSelectSessions}
          >
            {t('wbViewSessions')} <small className="qf-wb9__mono">{sessionsCount}</small>
          </button>
        </div>
      ) : (
        <span className="qf-wb9__mono qf-wb9__muted">{t('wbCountUnits', { count: sessionsCount })}</span>
      )}
    </div>
  )
}

export function renderProjectTokenMix(projectMix: ProjectTokenShare[]) {
  if (projectMix.length === 0) return null
  return (
    <div className="qf-wb9__mix" aria-label={t('wbTodayActiveProjects')}>
      <div className="qf-wb9__mix__bar">
        {projectMix.map((share, idx) => (
          <div
            key={share.projectId}
            className={cn('qf-wb9__mix__seg', `qf-wb9__mix__seg--${idx % 4}`)}
            style={{ width: `${Math.max(4, share.percent)}%` }}
          />
        ))}
      </div>
      <div className="qf-wb9__mix__legend">
        {projectMix.map((share, idx) => (
          <span key={share.projectId}>
            <i className={`qf-wb9__mix__seg--${idx % 4}`} aria-hidden="true" />
            {share.name} {share.percent}%
          </span>
        ))}
      </div>
    </div>
  )
}

export function renderToasts(toasts: Toast[], onDismissToast: (id: number) => void) {
  return (
    <div className="qf-wb9__toasts" role="status">
      {toasts.map((toast) => (
        <div key={toast.id} className={cn('qf-wb9__toast', `qf-wb9__toast--${toast.tone}`)} title={t('wbDismiss')} onClick={() => onDismissToast(toast.id)}>
          {toast.text}
        </div>
      ))}
    </div>
  )
}
