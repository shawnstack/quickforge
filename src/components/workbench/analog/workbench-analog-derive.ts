import { t } from '@/lib/i18n'
import type { BotSummary } from '@/components/bots/bots-data'
import type { ScheduledTask } from '@/components/scheduled-tasks/scheduled-tasks-types'
import type { Completion, WorkbenchProject, WorkbenchSession } from '../workbench-analog-data'
import { fmtHm } from '../workbench-format'
import {
  botHeartbeatError,
  dayLabel,
  displayScope,
  intervalText,
  isBusy,
  parseOr,
  scheduleTypeText,
} from './workbench-analog-helpers'
import type {
  Arrival,
  Flight,
  MissedNotam,
  Notam,
  ObserveRefs,
  Running,
  SessionFilter,
  SessionNotice,
  SessionSummary,
  TimelineDot,
} from './workbench-analog-types'

function collectBotSessionIds(bots: BotSummary[] | null): Set<string> {
  return new Set((bots ?? []).flatMap((b) => [b.sessionId, b.heartbeat?.lastSessionId]).filter((x): x is string => Boolean(x)))
}

function collectTaskSessionIds(tasks: ScheduledTask[] | null): Set<string> {
  return new Set((tasks ?? []).flatMap((task) => [task.lastSessionId, ...(task.runs ?? []).map((r) => r.sessionId)]).filter((x): x is string => Boolean(x)))
}

/** 对比轮询前后快照，产出新完成记录与逾期提醒并同步观察基准。 */
export function observeWorkbenchChanges(params: {
  nextBots: BotSummary[]
  nextTasks: ScheduledTask[]
  nextSessions: SessionSummary[]
  at: number
  refs: ObserveRefs
  missedGraceMs: number
}): {
  newArrivals: Arrival[]
  newMissed: MissedNotam[]
  botSessionIds: Set<string>
  taskSessionIds: Set<string>
} {
  const { nextBots, nextTasks, nextSessions, at, refs, missedGraceMs } = params
  const newArrivals: Arrival[] = []
  const newMissed: MissedNotam[] = []
  const botSessionIds = collectBotSessionIds(nextBots)
  const taskSessionIds = collectTaskSessionIds(nextTasks)

  for (const bot of nextBots) {
    const busy = isBusy(bot)
    const prev = refs.prevBots.get(bot.id)
    if (prev?.busy && !busy) {
      newArrivals.push({
        key: `bot:${bot.id}:${at}`, kind: 'bot', refId: bot.id, name: bot.name, at,
        ok: !botHeartbeatError(bot), note: botHeartbeatError(bot) || bot.heartbeat?.lastIdleReason || '',
      })
    }
    if (prev?.nextRunAt && !busy && bot.heartbeat?.enabled) {
      const due = Date.parse(prev.nextRunAt)
      const woke = bot.heartbeat?.lastWakeAt ? Date.parse(bot.heartbeat.lastWakeAt) : Number.NaN
      if (Number.isFinite(due) && at - due > missedGraceMs && !(Number.isFinite(woke) && woke >= due - 60_000)) {
        newMissed.push({ key: `miss:${bot.id}:${prev.nextRunAt}`, botId: bot.id, name: bot.name, due })
      }
    }
    refs.prevBots.set(bot.id, { busy, nextRunAt: bot.heartbeat?.nextRunAt ?? null })
  }

  for (const task of nextTasks) {
    const run = task.runs?.[0]
    const prevKey = refs.prevTasks.get(task.id)
    if (run && prevKey && prevKey !== run.id && run.status !== 'running') {
      newArrivals.push({
        key: `task:${task.id}:${run.id}`, kind: 'task', refId: task.id, name: task.title,
        at: Date.parse(run.finishedAt || run.startedAt) || at, ok: run.status === 'success',
        note: run.errorMessage || run.result || '',
      })
    }
    refs.prevTasks.set(task.id, run?.id ?? null)
  }

  for (const session of nextSessions) {
    if (botSessionIds.has(session.sessionId) || taskSessionIds.has(session.sessionId)) continue
    const running = session.status === 'running'
    const prev = refs.prevSessions.get(session.sessionId)
    if (prev && !running) {
      newArrivals.push({
        key: `session:${session.sessionId}:${at}`, kind: 'session', refId: session.sessionId,
        name: session.title || session.sessionId, at, ok: session.status === 'idle',
        note: session.status === 'idle' ? '' : session.status,
      })
    }
    refs.prevSessions.set(session.sessionId, running)
  }

  const liveBots = new Set(nextBots.map((b) => b.id))
  for (const id of refs.prevBots.keys()) if (!liveBots.has(id)) refs.prevBots.delete(id)
  const liveTasks = new Set(nextTasks.map((x) => x.id))
  for (const id of refs.prevTasks.keys()) if (!liveTasks.has(id)) refs.prevTasks.delete(id)
  const liveSessions = new Set(nextSessions.map((x) => x.sessionId))
  for (const id of refs.prevSessions.keys()) if (!liveSessions.has(id)) refs.prevSessions.delete(id)

  return { newArrivals, newMissed, botSessionIds, taskSessionIds }
}

/** 维护独立运行会话的首次观测起始时间表，无变更时返回原引用避免多余重渲染。 */
export function updateSessionSinceMap(
  prevMap: ReadonlyMap<string, number>,
  nextSessions: SessionSummary[],
  botSessionIds: Set<string>,
  taskSessionIds: Set<string>,
  at: number,
): ReadonlyMap<string, number> {
  let nextMap: Map<string, number> | null = null
  for (const session of nextSessions) {
    if (session.status !== 'running') continue
    if (botSessionIds.has(session.sessionId) || taskSessionIds.has(session.sessionId)) continue
    if (prevMap.has(session.sessionId)) continue
    nextMap = new Map(nextMap ?? prevMap)
    nextMap.set(session.sessionId, at)
  }
  for (const id of prevMap.keys()) {
    const live = nextSessions.some((s) => s.sessionId === id && s.status === 'running')
    if (live) continue
    nextMap = new Map(nextMap ?? prevMap)
    nextMap.delete(id)
  }
  return nextMap ?? prevMap
}

export function deriveAllFlights(bots: BotSummary[] | null, tasks: ScheduledTask[] | null): Flight[] {
  const list: Flight[] = []
  for (const bot of bots ?? []) {
    const at = bot.heartbeat?.enabled && bot.heartbeat.nextRunAt ? Date.parse(bot.heartbeat.nextRunAt) : Number.NaN
    if (Number.isFinite(at)) list.push({ key: `bot:${bot.id}`, at, kind: 'bot', bot })
  }
  for (const task of tasks ?? []) {
    if (task.status === 'paused' || task.status === 'completed') continue
    const at = task.nextRunAt ? Date.parse(task.nextRunAt) : Number.NaN
    if (Number.isFinite(at)) list.push({ key: `task:${task.id}`, at, kind: 'task', task })
  }
  return list.sort((a, b) => a.at - b.at)
}

export function filterFlightsList(allFlights: Flight[], filter: 'all' | 'bot' | 'task', query: string): Flight[] {
  const q = query.trim().toLowerCase()
  return allFlights.filter((flight) => {
    if (filter !== 'all' && flight.kind !== filter) return false
    if (!q) return true
    const name = flight.kind === 'bot' ? flight.bot.name : flight.task.title
    const sub = flight.kind === 'bot' ? (flight.bot.projectId ?? '') : (flight.task.projectName ?? flight.task.projectId ?? '')
    return name.toLowerCase().includes(q) || sub.toLowerCase().includes(q)
  })
}

export function deriveTimelineDots(allFlights: Flight[], nextKey: string | null, now: number, spanMs: number): TimelineDot[] {
  return allFlights
    .filter((flight) => flight.at >= now && flight.at <= now + spanMs)
    .map((flight) => ({ key: flight.key, pct: ((flight.at - now) / spanMs) * 100, at: flight.at, isNext: flight.key === nextKey }))
}

export function deriveNotams(
  bots: BotSummary[] | null,
  missed: MissedNotam[],
  dismissed: Record<string, boolean>,
): Notam[] {
  const list: Notam[] = []
  for (const bot of bots ?? []) {
    const err = botHeartbeatError(bot)
    if (err) list.push({ key: `err:${bot.id}:${err}`, kind: 'error', bot, name: bot.name, text: err })
  }
  for (const item of missed) {
    const bot = (bots ?? []).find((b) => b.id === item.botId)
    if (!bot) continue
    const woke = bot.heartbeat?.lastWakeAt ? Date.parse(bot.heartbeat.lastWakeAt) : Number.NaN
    if (isBusy(bot) || (Number.isFinite(woke) && woke >= item.due - 60_000)) continue
    list.push({ key: item.key, kind: 'warn', bot, name: item.name, text: t('wbNotamMissed') })
  }
  return list.filter((item) => !dismissed[item.key])
}

export function mergeDisplayArrivals(completions: Completion[], arrivals: Arrival[], cap: number): Arrival[] {
  const merged = new Map<string, Arrival>()
  for (const item of completions) {
    merged.set(item.sessionId, {
      key: item.key, kind: 'session', refId: item.sessionId, name: item.name,
      at: item.at, ok: item.ok, note: item.ok ? '' : item.status,
    })
  }
  for (const item of arrivals) merged.set(item.refId, item)
  return [...merged.values()].sort((a, b) => b.at - a.at).slice(0, cap)
}

export function deriveRunningNow(
  bots: BotSummary[] | null,
  tasks: ScheduledTask[] | null,
  sessions: SessionSummary[] | null,
  sessionSince: ReadonlyMap<string, number>,
  now: number,
): Running[] {
  const list: Running[] = []
  for (const bot of bots ?? []) {
    if (isBusy(bot)) list.push({ key: `bot:${bot.id}`, refId: bot.id, kind: 'bot', name: bot.name, since: parseOr(bot.heartbeat?.lastWakeAt, now) })
  }
  for (const task of tasks ?? []) {
    if (task.status === 'running') list.push({ key: `task:${task.id}`, refId: task.id, kind: 'task', name: task.title, since: parseOr(task.lastRunAt, now) })
  }
  if (sessions) {
    const botSessionIds = collectBotSessionIds(bots)
    const taskSessionIds = collectTaskSessionIds(tasks)
    for (const session of sessions) {
      if (session.status !== 'running' || botSessionIds.has(session.sessionId) || taskSessionIds.has(session.sessionId)) continue
      list.push({ key: `session:${session.sessionId}`, refId: session.sessionId, kind: 'session', name: session.title || session.sessionId, since: sessionSince.get(session.sessionId) ?? now })
    }
  }
  return list
}

export function deriveVisibleRecentSessions(
  bots: BotSummary[] | null,
  tasks: ScheduledTask[] | null,
  recentSessions: WorkbenchSession[],
  runningNow: Running[],
  runningSessionIds: Set<string>,
): WorkbenchSession[] {
  const botSessionIds = collectBotSessionIds(bots)
  const taskSessionIds = collectTaskSessionIds(tasks)
  const byId = new Map<string, WorkbenchSession>()
  for (const item of recentSessions) {
    if (botSessionIds.has(item.id) || taskSessionIds.has(item.id)) continue
    byId.set(item.id, item)
  }
  for (const live of runningNow) {
    if (live.kind !== 'session' || byId.has(live.refId)) continue
    byId.set(live.refId, {
      id: live.refId,
      title: live.name,
      preview: '',
      scope: 'global',
      projectId: null,
      lastModified: live.since,
      createdAt: live.since,
      pinnedAt: null,
      messageCount: 0,
      totalTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      thinkingLevel: '',
      taskStatus: 'running',
      taskFinishedAt: null,
    })
  }
  return [...byId.values()].sort((a, b) => {
    const aRun = runningSessionIds.has(a.id) ? 1 : 0
    const bRun = runningSessionIds.has(b.id) ? 1 : 0
    if (aRun !== bRun) return bRun - aRun
    return b.lastModified - a.lastModified
  })
}

export function deriveSessionCounts(
  visibleRecentSessions: WorkbenchSession[],
  todayStart: number,
  runningSessionIds: Set<string>,
): { all: number; pinned: number; today: number; running: number } {
  let pinned = 0
  let todayCount = 0
  let running = 0
  for (const item of visibleRecentSessions) {
    if (item.pinnedAt !== null) pinned += 1
    if (item.lastModified >= todayStart) todayCount += 1
    if (runningSessionIds.has(item.id)) running += 1
  }
  return { all: visibleRecentSessions.length, pinned, today: todayCount, running }
}

export function filterSessionsList(params: {
  visibleRecentSessions: WorkbenchSession[]
  sessionFilter: SessionFilter
  todayStart: number
  runningSessionIds: Set<string>
  projectFilter: string | null
  query: string
  projectById: Map<string, WorkbenchProject>
}): WorkbenchSession[] {
  const { visibleRecentSessions, sessionFilter, todayStart, runningSessionIds, projectFilter, query, projectById } = params
  const q = query.trim().toLowerCase()
  return visibleRecentSessions.filter((item) => {
    if (sessionFilter === 'pinned' && item.pinnedAt === null) return false
    if (sessionFilter === 'today' && item.lastModified < todayStart) return false
    if (sessionFilter === 'running' && !runningSessionIds.has(item.id)) return false
    if (projectFilter && item.projectId !== projectFilter) return false
    if (!q) return true
    const projName = item.projectId ? (projectById.get(item.projectId)?.name ?? '') : t('wbGlobalChat')
    return `${item.title} ${item.preview} ${projName}`.toLowerCase().includes(q)
  })
}

export function deriveSessionNotices(
  visibleRecentSessions: WorkbenchSession[],
  todayStart: number,
  dismissed: Record<string, boolean>,
): SessionNotice[] {
  const list: SessionNotice[] = []
  for (const item of visibleRecentSessions) {
    if (item.taskStatus !== 'error' || item.lastModified < todayStart) continue
    const key = `sesserr:${item.id}:${item.lastModified}`
    if (dismissed[key]) continue
    list.push({
      key,
      session: item,
      name: item.title,
      text: item.preview || t('wbSessionErrorNotice'),
    })
  }
  return list.slice(0, 2)
}

export function deriveSessionCountByProject(visibleRecentSessions: WorkbenchSession[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const item of visibleRecentSessions) {
    if (!item.projectId) continue
    map.set(item.projectId, (map.get(item.projectId) ?? 0) + 1)
  }
  return map
}

export function deriveNextFlightSummary(nextFlight: Flight | null, now: number): {
  name: string
  kind: string
  meta: string
} {
  const name = nextFlight ? (nextFlight.kind === 'bot' ? nextFlight.bot.name : nextFlight.task.title) : '—'
  const kind = nextFlight ? (nextFlight.kind === 'bot' ? t('wbKindHeartbeat') : t('wbKindTask')) : ''
  const plan = nextFlight
    ? (nextFlight.kind === 'bot'
      ? `${t('wbIntervalLabel')} ${intervalText(nextFlight.bot.heartbeat?.intervalMinutes ?? 60)}`
      : scheduleTypeText(nextFlight.task.scheduleType))
    : ''
  const scope = nextFlight
    ? (nextFlight.kind === 'bot'
      ? displayScope(nextFlight.bot.projectId ?? '')
      : displayScope(nextFlight.task.projectName ?? nextFlight.task.projectId ?? ''))
    : ''
  const last = nextFlight
    ? (nextFlight.kind === 'bot'
      ? (nextFlight.bot.heartbeat?.lastWakeAt ? `${t('wbLastWake')} ${dayLabel(Date.parse(nextFlight.bot.heartbeat.lastWakeAt), now)} ${fmtHm(Date.parse(nextFlight.bot.heartbeat.lastWakeAt))}` : '')
      : (nextFlight.task.lastRunAt ? `${t('wbLastRun')} ${dayLabel(Date.parse(nextFlight.task.lastRunAt), now)} ${fmtHm(Date.parse(nextFlight.task.lastRunAt))}` : ''))
    : ''
  const meta = [displayScope(scope), plan, last].filter(Boolean).join(' · ')
  return { name, kind, meta }
}
