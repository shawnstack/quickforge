import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { t, getDateLocale } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import {
  ensureBotSessionOpen,
  feedBot,
  fetchBotMemory,
  fetchBots,
  patchBot,
  wakeBot,
  type BotHeartbeat,
  type BotSummary,
} from '@/components/bots/bots-data'
import { fetchScheduledTasks } from '@/components/scheduled-tasks/scheduled-tasks-data'
import type { ScheduledTask } from '@/components/scheduled-tasks/scheduled-tasks-types'
import { fetchTodayStats, formatTokenCount, type TodayStats } from '@/lib/workbench-today-stats'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useUIStore } from '@/stores/ui-store'
import {
  fetchOverallRunStats,
  fetchRecentSessions,
  fetchTodayCompletions,
  fetchWorkbenchProjects,
  type Completion,
  type OverallRunStats,
  type WorkbenchProject,
  type WorkbenchSession,
} from './workbench-analog-data'
import { fmtHm } from './workbench-format'
import { ScreensaverHost } from './analog/ScreensaverHost'
import {
  renderMainCardHead,
  renderNotices,
  renderProjectTokenMix,
  renderToasts,
  renderWorkbenchHeader,
} from './analog/render-chrome'
import { renderWorkbenchDrawer } from './analog/render-drawer'
import { renderScheduleView } from './analog/render-schedule-view'
import { renderSessionsView } from './analog/render-sessions-view'
import {
  renderArrivalsCard,
  renderAutomationNudge,
  renderFleetCard,
  renderProjectsCard,
  renderRunningNowCard,
} from './analog/render-side-panels'
import { useWorkbenchDerivedState } from './analog/useWorkbenchDerivedState'
import { useWorkbenchNavigation } from './analog/useWorkbenchNavigation'
import { observeWorkbenchChanges, updateSessionSinceMap } from './analog/workbench-analog-derive'
import { dayLabel, displayScope, errText } from './analog/workbench-analog-helpers'
import type {
  Arrival,
  BotGoalState,
  BotMemoryState,
  DrawerTarget,
  MissedNotam,
  SessionFilter,
  SessionSummary,
  WorkbenchMode,
} from './analog/workbench-analog-types'
import './workbench-analog.css'

const POLL_MS = 20_000
const TICK_MS = 1_000
const MISSED_GRACE_MS = 90_000
const ARRIVAL_CAP = 8
const MISSED_CAP = 60
const TIMELINE_SPAN_MS = 6 * 3_600_000

/**
 * 进度环：当前唤醒周期走过的比例。周期 = 上次唤醒 → 下次唤醒；
 * 上次唤醒缺失、或周期不成立（上次不早于下次）时返回 null，调用方画「—」。
 */
function cycleProgress(prevAt: string | null | undefined, nextAt: number, now: number): number | null {
  const prev = prevAt ? Date.parse(prevAt) : Number.NaN
  if (!Number.isFinite(prev) || prev >= nextAt) return null
  return Math.max(0, Math.min(1, (now - prev) / (nextAt - prev)))
}

export function WorkbenchAnalog({ mode = 'off', onClose }: {
  mode?: WorkbenchMode
  onClose: () => void
}) {
  const [bots, setBots] = useState<BotSummary[] | null>(null)
  const [tasks, setTasks] = useState<ScheduledTask[] | null>(null)
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null)
  const [recentSessions, setRecentSessions] = useState<WorkbenchSession[]>([])
  const [projects, setProjects] = useState<WorkbenchProject[]>([])
  const [today, setToday] = useState<TodayStats | null>(null)
  const [overall, setOverall] = useState<OverallRunStats | null>(null)
  const [completions, setCompletions] = useState<Completion[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [viewChoice, setViewChoice] = useState<'schedule' | 'sessions' | null>(null)
  const [filter, setFilter] = useState<'all' | 'bot' | 'task'>('all')
  const [sessionFilter, setSessionFilter] = useState<SessionFilter>('all')
  const [projectFilter, setProjectFilter] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [drawer, setDrawer] = useState<DrawerTarget | null>(null)
  const [dismissed, setDismissed] = useState<Record<string, boolean>>({})
  const [missed, setMissed] = useState<MissedNotam[]>([])
  const [arrivals, setArrivals] = useState<Arrival[]>([])
  const [memory, setMemory] = useState<BotMemoryState>(null)
  const [goal, setGoal] = useState<BotGoalState>(null)
  const [inbox, setInbox] = useState('')
  const [actionBusy, setActionBusy] = useState(false)
  const [entering, setEntering] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  const [sessionSince, setSessionSince] = useState<ReadonlyMap<string, number>>(() => new Map())

  const drift = useUIStore((s) => s.workbenchScreensaver.drift)
  const idleMinutes = useUIStore((s) => s.workbenchScreensaver.idleMinutes)
  const nav = useWorkbenchNavigation({ onClose, setActionBusy, setRecentSessions })
  const { pushToast, requestOpenSession } = nav
  const prevBotsRef = useRef(new Map<string, { busy: boolean; nextRunAt: string | null }>())
  const prevTasksRef = useRef(new Map<string, string | null>())
  const prevSessionsRef = useRef(new Map<string, boolean>())
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null)
  const prevFocusRef = useRef<Element | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const drawerRef = useRef<HTMLElement | null>(null)
  const loadRequestRef = useRef(0)
  const drawerRequestRef = useRef(0)
  const botsRef = useRef<BotSummary[] | null>(null)

  useEffect(() => {
    botsRef.current = bots
  }, [bots])

  const observe = useCallback((nextBots: BotSummary[], nextTasks: ScheduledTask[], nextSessions: SessionSummary[], at: number) => {
    const { newArrivals, newMissed, botSessionIds, taskSessionIds } = observeWorkbenchChanges({
      nextBots,
      nextTasks,
      nextSessions,
      at,
      refs: { prevBots: prevBotsRef.current, prevTasks: prevTasksRef.current, prevSessions: prevSessionsRef.current },
      missedGraceMs: MISSED_GRACE_MS,
    })
    if (newArrivals.length) setArrivals((list) => [...newArrivals.reverse(), ...list].slice(0, ARRIVAL_CAP))
    if (newMissed.length) {
      setMissed((list) => {
        const seen = new Set(list.map((item) => item.key))
        return [...list, ...newMissed.filter((item) => !seen.has(item.key))].slice(-MISSED_CAP)
      })
    }
    setSessionSince((prevMap) => updateSessionSinceMap(prevMap, nextSessions, botSessionIds, taskSessionIds, at))
  }, [])

  const load = useCallback(async () => {
    const requestId = ++loadRequestRef.current
    try {
      const [
        nextBots, nextTasks, nextSessions, nextToday,
        nextCompletions, nextOverall, nextRecentSessions, nextProjects,
      ] = await Promise.all([
        fetchBots(),
        fetchScheduledTasks().catch(() => null),
        fetch('/api/agents').then((res) => (res.ok ? res.json() : null)).catch(() => null),
        fetchTodayStats(),
        fetchTodayCompletions().catch(() => [] as Completion[]),
        fetchOverallRunStats().catch(() => null),
        fetchRecentSessions().catch(() => [] as WorkbenchSession[]),
        fetchWorkbenchProjects().catch(() => [] as WorkbenchProject[]),
      ])
      if (requestId !== loadRequestRef.current) return
      setBots(nextBots)
      if (nextTasks) setTasks(nextTasks)
      setSessions(nextSessions?.sessions ?? null)
      setToday(nextToday)
      setCompletions(nextCompletions)
      setOverall(nextOverall)
      setRecentSessions(nextRecentSessions)
      setProjects(nextProjects)
      setLoadError(null)
      setLastLoadedAt(Date.now())
      observe(nextBots, nextTasks ?? [], nextSessions?.sessions ?? [], Date.now())
    } catch (err) {
      if (requestId !== loadRequestRef.current) return
      setLoadError(errText(err))
    } finally {
      if (requestId === loadRequestRef.current) setRefreshing(false)
    }
  }, [observe])

  const requestRefresh = useCallback(() => {
    setRefreshing(true)
    setRefreshTick((n) => n + 1)
  }, [])

  useEffect(() => {
    const kickoff = window.setTimeout(() => void load(), 0)
    const poll = window.setInterval(() => void load(), POLL_MS)
    const tick = window.setInterval(() => setNow(Date.now()), TICK_MS)
    return () => { window.clearTimeout(kickoff); window.clearInterval(poll); window.clearInterval(tick) }
  }, [load, refreshTick])

  useEffect(() => {
    if (drawer) {
      prevFocusRef.current = document.activeElement
      const raf = requestAnimationFrame(() => drawerCloseRef.current?.focus())
      return () => cancelAnimationFrame(raf)
    }
    const prev = prevFocusRef.current
    prevFocusRef.current = null
    if (prev instanceof HTMLElement) prev.focus()
    return undefined
  }, [drawer])

  useEffect(() => {
    const requestId = ++drawerRequestRef.current
    if (!drawer || drawer.kind !== 'bot') return undefined
    const target = drawer
    const controller = new AbortController()
    void fetchBotMemory(target.id)
      .then((m) => {
        if (requestId !== drawerRequestRef.current) return
        setMemory({ botId: target.id, content: m.content })
      })
      .catch(() => {
        if (requestId !== drawerRequestRef.current) return
        setMemory({ botId: target.id, content: '' })
      })
    const bot = (botsRef.current ?? []).find((b) => b.id === target.id)
    const sessionId = bot?.sessionId ?? bot?.heartbeat?.lastSessionId ?? null
    if (sessionId) {
      void fetch(`/api/agents/${encodeURIComponent(sessionId)}/status`, { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : null))
        .then((payload) => {
          if (requestId !== drawerRequestRef.current) return
          const g = payload?.goal
          setGoal({
            botId: target.id,
            sessionId,
            objective: typeof g?.objective === 'string' ? g.objective : '',
            status: typeof g?.status === 'string' ? g.status : '',
          })
        })
        .catch(() => {
          if (requestId !== drawerRequestRef.current) return
          setGoal({ botId: target.id, sessionId, objective: '', status: '' })
        })
    }
    return () => {
      drawerRequestRef.current += 1
      controller.abort()
    }
  }, [drawer])

  useDialogFocusTrap(rootRef, { enabled: !drawer, restoreFocus: true })
  useDialogFocusTrap(drawerRef, { enabled: Boolean(drawer) })

  const derived = useWorkbenchDerivedState({
    bots, tasks, sessions, recentSessions, projects, completions, missed, arrivals,
    dismissed, sessionSince, now, viewChoice, filter, sessionFilter, projectFilter,
    query, drawer, timelineSpanMs: TIMELINE_SPAN_MS, arrivalCap: ARRIVAL_CAP, cycleProgress,
  })

  const rateWindow = today?.taskRuns && today.taskSuccess != null
    ? { runs: today.taskRuns, success: today.taskSuccess, scope: 'today' as const }
    : overall && overall.runs && overall.success != null
      ? { runs: overall.runs, success: overall.success, scope: 'all' as const }
      : null
  const successRate = rateWindow
    ? Math.max(0, Math.min(100, Math.round((rateWindow.success / rateWindow.runs) * 100)))
    : null

  const openDrawer = useCallback((target: DrawerTarget) => {
    setDrawer(target)
    setInbox('')
    setMemory(null)
    if (target.kind === 'bot') {
      const bot = (bots ?? []).find((b) => b.id === target.id)
      const sessionId = bot?.sessionId ?? bot?.heartbeat?.lastSessionId ?? null
      setGoal(sessionId ? null : { botId: target.id, sessionId: '', objective: '', status: '' })
      return
    }
    setGoal(null)
  }, [bots])

  const openArrival = useCallback((item: Arrival) => {
    if (item.kind === 'bot') openDrawer({ kind: 'bot', id: item.refId })
    else if (item.kind === 'task') openDrawer({ kind: 'task', id: item.refId })
    else nav.openChatSession(item.refId)
  }, [nav, openDrawer])

  const enterSession = useCallback(async (bot: BotSummary) => {
    if (entering) return
    setEntering(true)
    try {
      const sessionId = await ensureBotSessionOpen(bot.id)
      requestOpenSession(sessionId, { skipMetadataPrecheck: true })
      onClose()
    } catch (err) {
      pushToast('err', t('wbToastFailed', { error: errText(err) }))
    } finally {
      setEntering(false)
    }
  }, [entering, onClose, pushToast, requestOpenSession])

  const doWake = useCallback(async (botId: string) => {
    setActionBusy(true)
    try {
      const res = await wakeBot(botId)
      pushToast(res.woke ? 'ok' : 'info', res.woke ? t('wbToastWoke') : t('wbToastWakeSkipped', { reason: res.reason }))
      setRefreshTick((n) => n + 1)
    } catch (err) {
      pushToast('err', t('wbToastFailed', { error: errText(err) }))
    } finally {
      setActionBusy(false)
    }
  }, [pushToast])

  const doPatch = useCallback(async (bot: BotSummary, heartbeat: Partial<BotHeartbeat>) => {
    setActionBusy(true)
    try {
      const next = await patchBot(bot.id, { heartbeat })
      setBots((list) => (list ?? []).map((b) => (b.id === next.id ? next : b)))
      pushToast('ok', t('wbToastSaved'))
    } catch (err) {
      pushToast('err', t('wbToastFailed', { error: errText(err) }))
    } finally {
      setActionBusy(false)
    }
  }, [pushToast])

  const doFeed = useCallback(async (bot: BotSummary) => {
    const text = inbox.trim()
    if (!text) return
    setActionBusy(true)
    try {
      await feedBot(bot.id, text)
      setInbox('')
      pushToast('ok', t('wbToastFed'))
    } catch (err) {
      pushToast('err', t('wbToastFailed', { error: errText(err) }))
    } finally {
      setActionBusy(false)
    }
  }, [inbox, pushToast])

  const sessionScopeName = useCallback((session: WorkbenchSession): string => {
    if (session.projectId) {
      return derived.projectById.get(session.projectId)?.name ?? displayScope(session.projectId) ?? t('wbGlobalChat')
    }
    return t('wbGlobalChat')
  }, [derived.projectById])

  const sessionTimeLabel = useCallback((ts: number): string => (
    ts >= derived.todayStart ? fmtHm(ts) : dayLabel(ts, now)
  ), [derived.todayStart, now])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (query) { setQuery(''); return }
      if (drawer) setDrawer(null)
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawer, onClose, query])

  const date = new Date(now)
  const dateText = new Intl.DateTimeFormat(getDateLocale(), { month: 'long', day: 'numeric', weekday: 'long' }).format(date)
  const updatedTitle = lastLoadedAt ? `${t('wbUpdatedAt')} ${fmtHm(lastLoadedAt)}` : undefined
  const standby = mode !== 'off'

  return (
    <div
      ref={rootRef}
      className={cn('qf-wb9', standby && 'qf-wb9--standby', derived.runningNow.length === 0 && 'qf-wb9--calm')}
      data-mode={standby ? mode : undefined}
      data-drift={standby && drift ? 'on' : undefined}
      role="dialog"
      aria-modal="true"
      aria-label={t('workbenchTitle')}
    >
      {renderWorkbenchHeader({
        now, date, dateText, refreshing, updatedTitle,
        onNewChat: () => nav.doNewChat(), onRefresh: requestRefresh, onClose,
      })}
      <div className="qf-wb9__runway" aria-hidden="true"><i /></div>

      <main className="qf-wb9__body">
        {renderNotices({
          notams: derived.notams, sessionNotices: derived.sessionNotices,
          onWake: (botId) => void doWake(botId), onEnterSession: (bot) => void enterSession(bot),
          onOpenDrawer: openDrawer, onOpenChatSession: nav.openChatSession,
          onDismiss: (key) => setDismissed((d) => ({ ...d, [key]: true })),
        })}

        <section className="qf-wb9__card qf-wb9__col-main">
          {renderMainCardHead({
            mainView: derived.mainView, hasScheduleSurface: derived.hasScheduleSurface,
            scheduleCount: derived.allFlights.length, sessionsCount: derived.visibleRecentSessions.length,
            onSelectSchedule: () => { setViewChoice('schedule'); setProjectFilter(null) },
            onSelectSessions: () => setViewChoice('sessions'),
          })}

          {loadError ? (
            <div className="qf-wb9__fallback" role="alert">
              <span>{loadError}</span>
              <button type="button" className="qf-wb9__btn" onClick={requestRefresh}>{t('wbRetry')}</button>
            </div>
          ) : null}

          {derived.mainView === 'schedule'
            ? renderScheduleView({
              now, bots, tasks, loadError, allFlights: derived.allFlights, flights: derived.flights,
              nextFlight: derived.nextFlight, nextKey: derived.nextKey, nextName: derived.nextName,
              nextKind: derived.nextKind, nextMeta: derived.nextMeta, nextProgress: derived.nextProgress,
              nextIsOverdue: derived.nextIsOverdue, botFlightCount: derived.botFlightCount,
              taskFlightCount: derived.taskFlightCount, timelineTicksList: derived.timelineTicksList,
              timelineDots: derived.timelineDots, filter, query, actionBusy, onSetFilter: setFilter,
              onSetQuery: setQuery, onOpenDrawer: openDrawer, onWake: (botId) => void doWake(botId),
            })
            : renderSessionsView({
              now, bots, loadError, today, focusSession: derived.focusSession,
              focusSessionRunning: derived.focusSessionRunning, focusSessionSince: derived.focusSessionSince,
              rhythm: derived.rhythm, visibleRecentSessions: derived.visibleRecentSessions,
              filteredSessions: derived.filteredSessions, sessionCounts: derived.sessionCounts,
              sessionFilter, activeProjectFilter: derived.activeProjectFilter, query, drawer,
              runningSessionIds: derived.runningSessionIds, sessionSince, sessionScopeName,
              sessionTimeLabel, onNewChat: nav.doNewChat, onSelectProject: nav.doSelectProject,
              onOpenChatSession: nav.openChatSession, onOpenDrawer: openDrawer,
              onSetSessionFilter: setSessionFilter, onClearProjectFilter: () => setProjectFilter(null),
              onSetQuery: setQuery,
            })}
        </section>

        <div className="qf-wb9__side">
          {renderRunningNowCard({
            runningNow: derived.runningNow, now, onNewChat: nav.doNewChat,
            onOpenRunningSession: nav.openChatSession, onOpenDrawer: openDrawer,
          })}

          <section className="qf-wb9__card">
            <div className="qf-wb9__card__head">
              <h2>{t('wbToday')}</h2>
              {rateWindow !== null || derived.hasActiveSchedule ? (
                <span className="qf-wb9__hint qf-wb9__hint--right" title={rateWindow?.scope === 'all' ? t('wbaRateAllHint') : t('wbTodayTasksHint')}>
                  {rateWindow?.scope === 'all' ? t('wbaRateAll') : t('wbTodayTasksHint')}
                </span>
              ) : (
                <span className="qf-wb9__hint qf-wb9__hint--right">{t('wbTodaySessionsHint')}</span>
              )}
            </div>
            <div className="qf-wb9__stats">
              <div className="qf-wb9__stat"><b className="qf-wb9__mono">{today?.sessions != null ? String(today.sessions) : '—'}</b><span>{t('wbTodaySessions')}</span></div>
              <div className="qf-wb9__stat"><b className="qf-wb9__mono">{today?.tokens != null ? formatTokenCount(today.tokens) : '—'}</b><span>{t('wbTodayTokens')}</span></div>
              {rateWindow !== null || derived.hasActiveSchedule ? (
                <div className="qf-wb9__stat" title={rateWindow ? `${rateWindow.success} / ${rateWindow.runs}` : undefined}>
                  <b className="qf-wb9__mono">{successRate !== null ? `${successRate}%` : '—'}</b>
                  <span>{rateWindow ? `${t('wbTodayTasks')} ${rateWindow.success} / ${rateWindow.runs}` : t('wbTodayTasks')}</span>
                </div>
              ) : (
                <div className="qf-wb9__stat">
                  <b className="qf-wb9__mono">{String(derived.todayActiveProjects)}</b>
                  <span>{t('wbTodayActiveProjects')}</span>
                </div>
              )}
            </div>
            {renderProjectTokenMix(derived.projectMix)}
          </section>

          {renderProjectsCard({
            projects, sessionCountByProject: derived.sessionCountByProject, projectFilter, now,
            onToggleProjectFilter: (projectId) => {
              if (derived.mainView !== 'sessions') setViewChoice('sessions')
              setProjectFilter((prev) => (prev === projectId ? null : projectId))
            },
            onNewChat: nav.doNewChat,
          })}
          {renderArrivalsCard({ displayArrivals: derived.displayArrivals, onOpenArrival: openArrival })}
          {renderFleetCard({ bots, onOpenDrawer: openDrawer })}
          {renderAutomationNudge({
            visible: bots !== null && !derived.hasScheduleSurface,
            onOpenScheduledTasks: nav.doOpenScheduledTasks,
            onNewBot: nav.doNewBot,
          })}
        </div>
      </main>

      {standby ? (
        <p className="qf-wb9__standby-hint">
          {mode === 'idle' ? t('wbStandbyHint', { minutes: idleMinutes }) : t('ssPreviewExitHint')}
        </p>
      ) : null}

      {renderWorkbenchDrawer({
        drawer, drawerRef, drawerCloseRef, drawerBot: derived.drawerBot, drawerTask: derived.drawerTask,
        drawerSession: derived.drawerSession, now, intervalOptions: derived.intervalOptions,
        inbox, memory, goal, actionBusy, entering, runningSessionIds: derived.runningSessionIds,
        projectById: derived.projectById, sessionScopeName, sessionTimeLabel,
        onCloseDrawer: () => setDrawer(null), onSetInbox: setInbox,
        onPatchBot: (bot, heartbeat) => void doPatch(bot, heartbeat),
        onFeedBot: (bot) => void doFeed(bot), onWakeBot: (botId) => void doWake(botId),
        onEnterBotSession: (bot) => void enterSession(bot), onOpenBotFolder: (bot) => void nav.doOpenFolder(bot),
        onOpenTaskSession: nav.openChatSession, onOpenChatSession: nav.openChatSession,
        onTogglePin: (sessionId) => void nav.doTogglePin(sessionId),
        onOpenProjectFolder: (projectId) => void nav.doOpenProjectFolder(projectId),
      })}
      {renderToasts(nav.toasts, nav.dismissToast)}
    </div>
  )
}

/**
 * 工作台入口：手动打开、空闲待机、设置页全屏预览、以及经典屏保画面，都在这里按形态分叉。
 * enterWorkbenchScreensaver 一次写入开合与形态，所以入场不会先闪一帧别的画面。
 * - 形态是 screensaver：引擎已按「待机画面」设置判定用户选了屏保，这里直接画屏保，不重复判断设置。
 * - 形态是 preview：设置页的「全屏预览」预览的是用户当前选中的那一种，所以这里要看 style。
 * 对外语义与 ConversationHeader 的调用保持一致。
 */
export function WorkbenchPortal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const mode = useUIStore((s) => s.workbenchScreensaverMode)
  const style = useUIStore((s) => s.workbenchScreensaver.style)

  if (!open) return null
  if (mode === 'screensaver' || (mode === 'preview' && style === 'screensaver')) {
    return createPortal(<ScreensaverHost mode={mode === 'screensaver' ? 'screensaver' : 'preview'} onClose={onClose} pollMs={POLL_MS} tickMs={TICK_MS} />, document.body)
  }
  const workbenchMode: WorkbenchMode = mode === 'off' ? 'off' : mode === 'idle' ? 'idle' : 'preview'
  return createPortal(<WorkbenchAnalog mode={workbenchMode} onClose={onClose} />, document.body)
}
