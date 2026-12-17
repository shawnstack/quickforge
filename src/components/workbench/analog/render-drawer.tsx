import type { RefObject } from 'react'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { formatTokenCount } from '@/lib/workbench-today-stats'
import {
  DEFAULT_HEARTBEAT_MINUTES,
  formatBotIdleReason,
  type BotHeartbeat,
  type BotSummary,
} from '@/components/bots/bots-data'
import type { ScheduledTask } from '@/components/scheduled-tasks/scheduled-tasks-types'
import type { WorkbenchProject, WorkbenchSession } from '../workbench-analog-data'
import { fmtHm } from '../workbench-format'
import {
  botChip,
  dayLabel,
  intervalText,
  isBusy,
  scheduleTypeText,
  taskChip,
} from './workbench-analog-helpers'
import { CloseIcon, Switch } from './workbench-analog-primitives'
import type { BotGoalState, BotMemoryState, DrawerTarget } from './workbench-analog-types'

export function renderWorkbenchDrawer(params: {
  drawer: DrawerTarget | null
  drawerRef: RefObject<HTMLElement | null>
  drawerCloseRef: RefObject<HTMLButtonElement | null>
  drawerBot: BotSummary | null
  drawerTask: ScheduledTask | null
  drawerSession: WorkbenchSession | null
  now: number
  intervalOptions: number[]
  inbox: string
  memory: BotMemoryState
  goal: BotGoalState
  actionBusy: boolean
  entering: boolean
  runningSessionIds: Set<string>
  projectById: Map<string, WorkbenchProject>
  sessionScopeName: (session: WorkbenchSession) => string
  sessionTimeLabel: (ts: number) => string
  onCloseDrawer: () => void
  onSetInbox: (value: string) => void
  onPatchBot: (bot: BotSummary, heartbeat: Partial<BotHeartbeat>) => void
  onFeedBot: (bot: BotSummary) => void
  onWakeBot: (botId: string) => void
  onEnterBotSession: (bot: BotSummary) => void
  onOpenBotFolder: (bot: BotSummary) => void
  onOpenTaskSession: (sessionId: string) => void
  onOpenChatSession: (sessionId: string) => void
  onTogglePin: (sessionId: string) => void
  onOpenProjectFolder: (projectId: string) => void
}) {
  const {
    drawer, drawerRef, drawerCloseRef, drawerBot, drawerTask, drawerSession, now,
    intervalOptions, inbox, memory, goal, actionBusy, entering, runningSessionIds,
    projectById, sessionScopeName, sessionTimeLabel, onCloseDrawer, onSetInbox,
    onPatchBot, onFeedBot, onWakeBot, onEnterBotSession, onOpenBotFolder,
    onOpenTaskSession, onOpenChatSession, onTogglePin, onOpenProjectFolder,
  } = params

  const matchedMemory = drawerBot && memory && memory.botId === drawerBot.id ? memory : null
  const expectedGoalSessionId = drawerBot ? (drawerBot.sessionId ?? drawerBot.heartbeat?.lastSessionId ?? '') : ''
  const matchedGoal = drawerBot && goal && goal.botId === drawerBot.id && goal.sessionId === expectedGoalSessionId ? goal : null

  return (
    <>
      <div className={cn('qf-wb9__scrim', drawer && 'qf-wb9__is-on')} onClick={onCloseDrawer} />
      <aside
        ref={drawerRef}
        className={cn('qf-wb9__drawer', drawer && 'qf-wb9__is-on')}
        inert={drawer ? undefined : true}
        aria-hidden={!drawer}
        role="region"
        aria-label={drawerBot?.name ?? drawerTask?.title ?? drawerSession?.title ?? ''}
      >
        <div className="qf-wb9__drawer__head">
          <div style={{ minWidth: 0 }}>
            <h3>{drawerBot?.name ?? drawerTask?.title ?? drawerSession?.title ?? '—'}</h3>
            <p>
              {drawerBot
                ? `${t('wbKindHeartbeat')} · ${intervalText(drawerBot.heartbeat?.intervalMinutes ?? DEFAULT_HEARTBEAT_MINUTES)}`
                : drawerTask
                  ? `${t('wbKindTask')} · ${scheduleTypeText(drawerTask.scheduleType)}`
                  : drawerSession
                    ? `${sessionScopeName(drawerSession)} · ${sessionTimeLabel(drawerSession.lastModified)}`
                    : '—'}
            </p>
          </div>
          <button ref={drawerCloseRef} className="qf-wb9__iconbtn" type="button" style={{ marginLeft: 'auto' }} aria-label={t('workbenchClose')} onClick={onCloseDrawer}><CloseIcon /></button>
        </div>
        <div className="qf-wb9__drawer__body">
          {drawerBot ? (
            <>
              <dl className="qf-wb9__dl">
                <dt>{t('wbColStatus')}</dt><dd>{botChip(drawerBot).text}</dd>
                <dt>{t('wbNextWake')}</dt><dd className="qf-wb9__mono">{drawerBot.heartbeat?.nextRunAt ? `${dayLabel(Date.parse(drawerBot.heartbeat.nextRunAt), now)} ${fmtHm(Date.parse(drawerBot.heartbeat.nextRunAt))}` : '—'}</dd>
                <dt>{t('wbLastWake')}</dt><dd className="qf-wb9__mono">{drawerBot.heartbeat?.lastWakeAt ? `${dayLabel(Date.parse(drawerBot.heartbeat.lastWakeAt), now)} ${fmtHm(Date.parse(drawerBot.heartbeat.lastWakeAt))}` : '—'}</dd>
                <dt>{t('wbInterval')}</dt><dd>{intervalText(drawerBot.heartbeat?.intervalMinutes ?? DEFAULT_HEARTBEAT_MINUTES)}</dd>
                <dt>{t('wbLastIdle')}</dt><dd>{formatBotIdleReason(drawerBot.heartbeat?.lastIdleReason)}</dd>
                <dt>{t('wbLastError')}</dt><dd className={drawerBot.heartbeat?.lastError ? 'qf-wb9__dl__err' : undefined}>{drawerBot.heartbeat?.lastError || '—'}</dd>
              </dl>
              <div className="qf-wb9__sect">
                <h4>{t('wbHeartbeat')}</h4>
                <div className="qf-wb9__ctl">
                  <span>{t('wbEnableHeartbeat')}</span>
                  <Switch checked={drawerBot.heartbeat?.enabled !== false} disabled={actionBusy} label={t('wbEnableHeartbeat')} onChange={(next) => onPatchBot(drawerBot, { enabled: next })} />
                </div>
                <div className="qf-wb9__ctl">
                  <span>{t('wbIntervalLabel')}</span>
                  <select value={drawerBot.heartbeat?.intervalMinutes ?? DEFAULT_HEARTBEAT_MINUTES} disabled={actionBusy} aria-label={t('wbIntervalLabel')} onChange={(e) => onPatchBot(drawerBot, { intervalMinutes: Number(e.target.value) })}>
                    {intervalOptions.map((m) => <option key={m} value={m}>{intervalText(m)}</option>)}
                  </select>
                </div>
                <div className="qf-wb9__ctl">
                  <span title={t('wbAlwaysWakeHint')}>{t('wbAlwaysWake')}</span>
                  <Switch checked={drawerBot.heartbeat?.alwaysWake === true} disabled={actionBusy} label={t('wbAlwaysWake')} title={t('wbAlwaysWakeHint')} onChange={(next) => onPatchBot(drawerBot, { alwaysWake: next })} />
                </div>
              </div>
              <div className="qf-wb9__sect">
                <h4>{t('wbInbox')}</h4>
                <textarea className="qf-wb9__textarea" rows={2} value={inbox} placeholder={t('wbInboxPlaceholder')} aria-label={t('wbInbox')} onChange={(e) => onSetInbox(e.target.value)} />
                <button className="qf-wb9__btn" type="button" disabled={actionBusy || !inbox.trim()} onClick={() => onFeedBot(drawerBot)}>{t('wbFeed')}</button>
              </div>
              <div className="qf-wb9__sect">
                <h4>{t('wbMemory')}</h4>
                <p>{matchedMemory === null ? t('wbLoading') : (matchedMemory.content.slice(0, 220) || t('wbMemoryEmpty'))}</p>
              </div>
              <div className="qf-wb9__sect">
                <h4>{t('wbGoal')}</h4>
                <p>{matchedGoal === null ? t('wbLoading') : (matchedGoal.objective || matchedGoal.status || t('wbGoalNone'))}</p>
              </div>
            </>
          ) : drawerTask ? (
            <>
              <dl className="qf-wb9__dl">
                <dt>{t('wbSchedule')}</dt><dd>{scheduleTypeText(drawerTask.scheduleType)}</dd>
                <dt>{t('wbScheduleRule')}</dt><dd>{drawerTask.scheduleType === 'cron' ? (drawerTask.cronExpression || drawerTask.scheduleRule) : drawerTask.scheduleRule}</dd>
                <dt>{t('wbColStatus')}</dt><dd>{taskChip(drawerTask).text}</dd>
                <dt>{t('wbNextWake')}</dt><dd className="qf-wb9__mono">{drawerTask.nextRunAt ? `${dayLabel(Date.parse(drawerTask.nextRunAt), now)} ${fmtHm(Date.parse(drawerTask.nextRunAt))}` : '—'}</dd>
                <dt>{t('wbLastRun')}</dt><dd className="qf-wb9__mono">{drawerTask.lastRunAt ? `${dayLabel(Date.parse(drawerTask.lastRunAt), now)} ${fmtHm(Date.parse(drawerTask.lastRunAt))}` : '—'}</dd>
              </dl>
              <div className="qf-wb9__sect">
                <h4>{t('wbRecentRuns')}</h4>
                {(drawerTask.runs ?? []).length === 0
                  ? <p>{t('wbArrivalsEmpty')}</p>
                  : (drawerTask.runs ?? []).slice(0, 4).map((run) => (
                    <p key={run.id} className="qf-wb9__mono">{fmtHm(Date.parse(run.startedAt))} · {run.status === 'running' ? t('wbRunning') : run.status === 'success' ? t('wbRunSuccess') : t('wbRunFailed')}{run.errorMessage ? ` · ${run.errorMessage}` : ''}</p>
                  ))}
              </div>
            </>
          ) : drawerSession ? (
            <>
              <dl className="qf-wb9__dl">
                <dt>{t('wbColStatus')}</dt>
                <dd>
                  {runningSessionIds.has(drawerSession.id)
                    ? <span className="qf-wb9__running">{t('wbRunning')}</span>
                    : drawerSession.taskStatus === 'error'
                      ? <span className="qf-wb9__dl__err">{t('wbStatusInterrupted')}</span>
                      : t('wbStatusDone')}
                </dd>
                <dt>{t('wbSessionProject')}</dt><dd>{sessionScopeName(drawerSession)}</dd>
                <dt>{t('wbLastActive')}</dt><dd className="qf-wb9__mono">{`${dayLabel(drawerSession.lastModified, now)} ${fmtHm(drawerSession.lastModified)}`}</dd>
                {drawerSession.thinkingLevel ? (
                  <>
                    <dt>{t('wbSessionThinking')}</dt><dd className="qf-wb9__mono">{drawerSession.thinkingLevel}</dd>
                  </>
                ) : null}
                <dt>{t('wbSessionMessages')}</dt><dd className="qf-wb9__mono">{t('wbMessagesCount', { count: drawerSession.messageCount })}</dd>
                <dt>{t('wbSessionTokens')}</dt>
                <dd className="qf-wb9__mono">
                  {drawerSession.totalTokens > 0
                    ? `${formatTokenCount(drawerSession.totalTokens)} (${t('wbSessionTokenSplit', { input: formatTokenCount(drawerSession.inputTokens), output: formatTokenCount(drawerSession.outputTokens) })})`
                    : '—'}
                </dd>
              </dl>
              <div className="qf-wb9__sect">
                <h4>{t('wbSessionSummary')}</h4>
                <p>{drawerSession.preview || t('wbSessionSummaryEmpty')}</p>
              </div>
            </>
          ) : null}
        </div>
        <div className="qf-wb9__drawer__acts">
          {drawerBot ? (
            <>
              <button className="qf-wb9__btn qf-wb9__btn--primary" type="button" disabled={actionBusy || isBusy(drawerBot)} onClick={() => onWakeBot(drawerBot.id)}>{t('wbWakeNow')}</button>
              <button className="qf-wb9__btn" type="button" disabled={entering} onClick={() => onEnterBotSession(drawerBot)}>{t('wbOpenChat')}</button>
              <button className="qf-wb9__btn" type="button" onClick={() => onOpenBotFolder(drawerBot)}>{t('wbOpenFolder')}</button>
            </>
          ) : drawerTask ? (
            <button
              className="qf-wb9__btn qf-wb9__btn--primary"
              type="button"
              disabled={!drawerTask.lastSessionId}
              onClick={() => {
                if (!drawerTask.lastSessionId) return
                onOpenTaskSession(drawerTask.lastSessionId)
              }}
            >
              {t('wbOpenSession')}
            </button>
          ) : drawerSession ? (
            <>
              <button className="qf-wb9__btn qf-wb9__btn--primary" type="button" onClick={() => onOpenChatSession(drawerSession.id)}>{t('wbOpenChat')}</button>
              <button className="qf-wb9__btn" type="button" disabled={actionBusy} onClick={() => onTogglePin(drawerSession.id)}>
                {drawerSession.pinnedAt !== null ? t('wbUnpinSession') : t('wbPinSession')}
              </button>
              {drawerSession.projectId && projectById.has(drawerSession.projectId) ? (
                <button className="qf-wb9__btn" type="button" onClick={() => onOpenProjectFolder(drawerSession.projectId!)}>{t('wbOpenFolder')}</button>
              ) : null}
            </>
          ) : null}
        </div>
      </aside>
    </>
  )
}
