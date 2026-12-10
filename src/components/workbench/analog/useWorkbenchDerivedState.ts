import { useMemo } from 'react'
import { t } from '@/lib/i18n'
import type { BotSummary } from '@/components/bots/bots-data'
import type { ScheduledTask } from '@/components/scheduled-tasks/scheduled-tasks-types'
import {
  buildProjectTokenMix,
  computeTodayRhythm,
  countTodayActiveProjects,
  type Completion,
  type WorkbenchProject,
  type WorkbenchSession,
} from '../workbench-analog-data'
import { fmtHm } from '../workbench-format'
import { timelineTicks } from './workbench-analog-helpers'
import {
  deriveAllFlights,
  deriveNextFlightSummary,
  deriveNotams,
  deriveRunningNow,
  deriveSessionCountByProject,
  deriveSessionCounts,
  deriveSessionNotices,
  deriveTimelineDots,
  deriveVisibleRecentSessions,
  filterFlightsList,
  filterSessionsList,
  mergeDisplayArrivals,
} from './workbench-analog-derive'
import type {
  Arrival,
  DrawerTarget,
  MissedNotam,
  SessionFilter,
  SessionSummary,
} from './workbench-analog-types'

const DEFAULT_INTERVAL_OPTIONS = [5, 10, 15, 30, 60, 120, 180, 360, 720, 1440]

/** 统一聚合工作台队列、最近工作、项目占比与抽屉目标等派生视图状态。 */
export function useWorkbenchDerivedState(params: {
  bots: BotSummary[] | null
  tasks: ScheduledTask[] | null
  sessions: SessionSummary[] | null
  recentSessions: WorkbenchSession[]
  projects: WorkbenchProject[]
  completions: Completion[]
  missed: MissedNotam[]
  arrivals: Arrival[]
  dismissed: Record<string, boolean>
  sessionSince: ReadonlyMap<string, number>
  now: number
  viewChoice: 'schedule' | 'sessions' | null
  filter: 'all' | 'bot' | 'task'
  sessionFilter: SessionFilter
  projectFilter: string | null
  query: string
  drawer: DrawerTarget | null
  timelineSpanMs: number
  arrivalCap: number
  cycleProgress: (prevAt: string | null | undefined, nextAt: number, now: number) => number | null
}) {
  const {
    bots, tasks, sessions, recentSessions, projects, completions, missed, arrivals,
    dismissed, sessionSince, now, viewChoice, filter, sessionFilter, projectFilter,
    query, drawer, timelineSpanMs, arrivalCap, cycleProgress,
  } = params

  const allFlights = useMemo(() => deriveAllFlights(bots, tasks), [bots, tasks])
  const flights = useMemo(() => filterFlightsList(allFlights, filter, query), [allFlights, filter, query])
  const nextFlight = allFlights[0] ?? null
  const nextKey = nextFlight?.key ?? null
  const botFlightCount = allFlights.filter((f) => f.kind === 'bot').length
  const taskFlightCount = allFlights.length - botFlightCount

  const timelineDots = useMemo(
    () => deriveTimelineDots(allFlights, nextKey, now, timelineSpanMs),
    [allFlights, nextKey, now, timelineSpanMs],
  )
  const timelineTicksList = useMemo(() => timelineTicks(now, timelineSpanMs), [now, timelineSpanMs])
  const notams = useMemo(() => deriveNotams(bots, missed, dismissed), [bots, missed, dismissed])
  const displayArrivals = useMemo(() => mergeDisplayArrivals(completions, arrivals, arrivalCap), [arrivals, completions, arrivalCap])
  const runningNow = useMemo(() => deriveRunningNow(bots, tasks, sessions, sessionSince, now), [bots, tasks, sessions, sessionSince, now])

  const hasScheduleSurface = (bots ?? []).length > 0 || (tasks ?? []).length > 0
  const hasActiveSchedule = allFlights.length > 0
  const mainView: 'schedule' | 'sessions' = hasScheduleSurface
    ? (viewChoice ?? (hasActiveSchedule ? 'schedule' : 'sessions'))
    : 'sessions'

  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects])
  const runningSessionIds = useMemo(
    () => new Set(runningNow.filter((item) => item.kind === 'session').map((item) => item.refId)),
    [runningNow],
  )
  const visibleRecentSessions = useMemo(
    () => deriveVisibleRecentSessions(bots, tasks, recentSessions, runningNow, runningSessionIds),
    [bots, tasks, recentSessions, runningNow, runningSessionIds],
  )
  const todayStart = useMemo(() => {
    const d = new Date(now)
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  }, [now])
  const sessionCounts = useMemo(
    () => deriveSessionCounts(visibleRecentSessions, todayStart, runningSessionIds),
    [visibleRecentSessions, todayStart, runningSessionIds],
  )
  const filteredSessions = useMemo(
    () => filterSessionsList({ visibleRecentSessions, sessionFilter, todayStart, runningSessionIds, projectFilter, query, projectById }),
    [visibleRecentSessions, sessionFilter, todayStart, runningSessionIds, projectFilter, query, projectById],
  )

  const focusSession = visibleRecentSessions[0] ?? null
  const focusSessionRunning = focusSession ? runningSessionIds.has(focusSession.id) : false
  const focusSessionSince = focusSession ? (sessionSince.get(focusSession.id) ?? focusSession.lastModified) : now

  const rhythm = useMemo(
    () => computeTodayRhythm(visibleRecentSessions, runningSessionIds, focusSession?.id ?? null, now, fmtHm, t('wbNowAt')),
    [visibleRecentSessions, runningSessionIds, focusSession, now],
  )
  const sessionNotices = useMemo(
    () => deriveSessionNotices(visibleRecentSessions, todayStart, dismissed),
    [visibleRecentSessions, todayStart, dismissed],
  )
  const projectMix = useMemo(
    () => buildProjectTokenMix(visibleRecentSessions, projects, now),
    [visibleRecentSessions, projects, now],
  )
  const todayActiveProjects = useMemo(
    () => countTodayActiveProjects(visibleRecentSessions, projects, now),
    [visibleRecentSessions, projects, now],
  )
  const sessionCountByProject = useMemo(
    () => deriveSessionCountByProject(visibleRecentSessions),
    [visibleRecentSessions],
  )

  const drawerBot = drawer?.kind === 'bot' ? (bots ?? []).find((b) => b.id === drawer.id) ?? null : null
  const drawerTask = drawer?.kind === 'task' ? (tasks ?? []).find((x) => x.id === drawer.id) ?? null : null
  const drawerSession = drawer?.kind === 'session' ? visibleRecentSessions.find((s) => s.id === drawer.id) ?? null : null

  const { name: nextName, kind: nextKind, meta: nextMeta } = deriveNextFlightSummary(nextFlight, now)
  const nextProgress = nextFlight
    ? cycleProgress(nextFlight.kind === 'bot' ? nextFlight.bot.heartbeat?.lastWakeAt : nextFlight.task.lastRunAt, nextFlight.at, now)
    : null
  const nextIsOverdue = nextFlight ? nextFlight.at <= now : false
  const intervalOptions = drawerBot && !DEFAULT_INTERVAL_OPTIONS.includes(drawerBot.heartbeat.intervalMinutes)
    ? [drawerBot.heartbeat.intervalMinutes, ...DEFAULT_INTERVAL_OPTIONS]
    : DEFAULT_INTERVAL_OPTIONS
  const activeProjectFilter = projectFilter ? projectById.get(projectFilter) ?? null : null

  return {
    allFlights,
    flights,
    nextFlight,
    nextKey,
    botFlightCount,
    taskFlightCount,
    timelineDots,
    timelineTicksList,
    notams,
    displayArrivals,
    runningNow,
    hasScheduleSurface,
    hasActiveSchedule,
    mainView,
    projectById,
    runningSessionIds,
    visibleRecentSessions,
    todayStart,
    sessionCounts,
    filteredSessions,
    focusSession,
    focusSessionRunning,
    focusSessionSince,
    rhythm,
    sessionNotices,
    projectMix,
    todayActiveProjects,
    sessionCountByProject,
    drawerBot,
    drawerTask,
    drawerSession,
    nextName,
    nextKind,
    nextMeta,
    nextProgress,
    nextIsOverdue,
    intervalOptions,
    activeProjectFilter,
  }
}
