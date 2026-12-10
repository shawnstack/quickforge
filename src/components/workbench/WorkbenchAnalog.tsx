import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { t, getDateLocale } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import {
  botStatusSummary,
  ensureBotSessionOpen,
  feedBot,
  fetchBotMemory,
  fetchBots,
  openBotWorkspace,
  patchBot,
  splitHeartbeatInterval,
  wakeBot,
  type BotHeartbeat,
  type BotSummary,
} from '@/components/bots/bots-data'
import { fetchScheduledTasks } from '@/components/scheduled-tasks/scheduled-tasks-data'
import type { ScheduledTask } from '@/components/scheduled-tasks/scheduled-tasks-types'
import { fetchTodayStats, formatTokenCount, type TodayStats } from '@/lib/workbench-today-stats'
import { useDialogFocusTrap } from '@/hooks/useDialogFocusTrap'
import { useProjectStore } from '@/stores/project-store'
import { useUIStore, type WorkbenchScreensaverMode } from '@/stores/ui-store'
import {
  buildProjectTokenMix,
  computeTodayRhythm,
  countTodayActiveProjects,
  fetchOverallRunStats,
  fetchRecentSessions,
  fetchTodayCompletions,
  fetchWorkbenchProjects,
  openWorkbenchProjectFolder,
  projectMark,
  toggleWorkbenchSessionPin,
  type Completion,
  type OverallRunStats,
  type WorkbenchProject,
  type WorkbenchSession,
} from './workbench-analog-data'
import { WorkbenchScreensaver, type ScreensaverData } from './WorkbenchScreensaver'
import { fmtHm, fmtSpan, pad } from './workbench-format'
import './workbench-analog.css'

const POLL_MS = 20_000
const TICK_MS = 1_000
const MISSED_GRACE_MS = 90_000
const ARRIVAL_CAP = 8
const MISSED_CAP = 60
const TIMELINE_SPAN_MS = 6 * 3_600_000

type Flight = { key: string; at: number } & (
  | { kind: 'bot'; bot: BotSummary }
  | { kind: 'task'; task: ScheduledTask }
)
type SessionSummary = { sessionId: string; status: string; title?: string; scope?: string; source?: string }
type Arrival = { key: string; kind: 'bot' | 'task' | 'session'; refId: string; name: string; at: number; ok: boolean; note: string }
type MissedNotam = { key: string; botId: string; name: string; due: number }
type Notam = { key: string; kind: 'error' | 'warn'; bot: BotSummary; name: string; text: string }
type SessionNotice = { key: string; session: WorkbenchSession; name: string; text: string }
type DrawerTarget = { kind: 'bot' | 'task' | 'session'; id: string }
type Toast = { id: number; tone: 'ok' | 'err' | 'info'; text: string }
type Chip = { text: string; tone: 'ok' | 'err' | 'idle' | 'asleep' }
type Running = { key: string; refId: string; kind: 'bot' | 'task' | 'session'; name: string; since: number }
type SessionFilter = 'all' | 'pinned' | 'today' | 'running'

function dayLabel(ts: number, now: number): string {
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diff = Math.round((startOf(new Date(ts)) - startOf(new Date(now))) / 86_400_000)
  if (diff === 0) return t('wbToday')
  if (diff === 1) return t('wbTomorrow')
  const d = new Date(ts)
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`
}

function intervalText(minutes: number): string {
  const { amount, unit } = splitHeartbeatInterval(minutes)
  const key = unit === 'days' ? 'wbUnitDays' : unit === 'hours' ? 'wbUnitHours' : 'wbUnitMinutes'
  return `${amount} ${t(key)}`
}

function scheduleTypeText(type: ScheduledTask['scheduleType']): string {
  switch (type) {
    case 'once': return t('wbTypeOnce')
    case 'interval': return t('wbTypeInterval')
    case 'daily': return t('wbTypeDaily')
    case 'weekly': return t('wbTypeWeekly')
    case 'monthly': return t('wbTypeMonthly')
    default: return t('wbTypeCron')
  }
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** 真实数据里 projectId 常是 UUID：搜索仍用原值，展示层不把这串噪音铺到屏上。 */
function displayScope(scope: string): string {
  const s = (scope || '').trim()
  return /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s) ? '' : s
}

/**
 * 心跳关着的 bot 没有清除路径（错误要等下一跳真醒成功才清），它的 lastError 是历史不是现状：
 * 侧栏 botStatusSummary 就这么判（cfeddc1d），这里的提醒条和「最近完成」必须用同一把尺子——
 * 否则心跳关掉后报警从侧栏消失、却留在工作台上永远不退。
 */
function botHeartbeatError(bot: BotSummary): string | null {
  const err = bot.heartbeat?.lastError
  if (!err || bot.heartbeat?.enabled === false) return null
  return err
}

function isBusy(bot: BotSummary): boolean {
  return Boolean(bot.busy || bot.status === 'running')
}

function botChip(bot: BotSummary): Chip {
  if (isBusy(bot)) return { text: t('wbRunning'), tone: 'ok' }
  const summary = botStatusSummary(bot)
  if (summary.tone === 'error') return { text: t('wbDelayed'), tone: 'err' }
  if (summary.tone === 'asleep') return { text: summary.text, tone: 'asleep' }
  return { text: t('wbWaiting'), tone: 'idle' }
}

function taskChip(task: ScheduledTask): Chip {
  if (task.status === 'running') return { text: t('wbRunning'), tone: 'ok' }
  if (task.status === 'failed') return { text: t('wbDelayed'), tone: 'err' }
  return { text: t('wbWaiting'), tone: 'idle' }
}

function chipToneClass(tone: Chip['tone']): string {
  if (tone === 'ok') return 'qf-wb9__dot--ok'
  if (tone === 'err') return 'qf-wb9__dot--err'
  if (tone === 'asleep') return 'qf-wb9__dot--asleep'
  return 'qf-wb9__dot--idle'
}

/** 列表里的倒计时：不到一小时 MM:SS，以上 Hh Mm；过点加 + 号变红。 */
function fmtLeft(ms: number | null): string {
  if (ms === null) return '—'
  if (ms <= 0) return `+${fmtSpan(ms)}`
  const s = Math.floor(ms / 1000)
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`
}

/** 「下一件」的大号倒计时统一 HH:MM:SS，等宽字体才不跳动。 */
function fmtClockLeft(ms: number | null): string {
  if (ms === null) return '--:--:--'
  return ms <= 0 ? `+${fmtSpan(ms)}` : fmtSpan(ms)
}

/** 「此刻」里的已跑时长。 */
function fmtSince(since: number, now: number): string {
  const s = Math.max(0, Math.floor((now - since) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h ${pad(m % 60)}m`
}

function parseOr(value: string | null | undefined, fallback: number): number {
  const parsed = value ? Date.parse(value) : Number.NaN
  return Number.isFinite(parsed) ? parsed : fallback
}

/**
 * 进度环：当前唤醒周期走过的比例。周期 = 上次唤醒 → 下次唤醒；
 * 上次唤醒缺失、或周期不成立（上次不早于下次）时返回 null，调用方画「—」。
 */
function cycleProgress(prevAt: string | null | undefined, nextAt: number, now: number): number | null {
  const prev = prevAt ? Date.parse(prevAt) : Number.NaN
  if (!Number.isFinite(prev) || prev >= nextAt) return null
  return Math.max(0, Math.min(1, (now - prev) / (nextAt - prev)))
}

/** 时间轴刻度：窗口内每个整点一个，返回 0–100 的位置。 */
function timelineTicks(now: number): { pct: number; label: string }[] {
  const hour = 3_600_000
  const first = Math.ceil((now + 1) / hour) * hour
  const ticks: { pct: number; label: string }[] = []
  for (let at = first; at <= now + TIMELINE_SPAN_MS; at += hour) {
    ticks.push({ pct: ((at - now) / TIMELINE_SPAN_MS) * 100, label: fmtHm(at) })
  }
  return ticks
}

const RING_R = 36.6
const RING_C = 2 * Math.PI * RING_R

/** 翻页钟：数字变化时重新挂载该页，触发 CSS 翻页动画。 */
function FlapClock({ now }: { now: number }) {
  const d = new Date(now)
  const text = `${pad(d.getHours())}${pad(d.getMinutes())}`
  return (
    <div className="qf-wb9__flapclock" role="timer" aria-live="off" aria-label={`${pad(d.getHours())}:${pad(d.getMinutes())}`}>
      {text.split('').map((ch, i) => (
        <Fragment key={i}>
          {i === 2 ? <span className="qf-wb9__flap qf-wb9__flap--colon"><span>:</span></span> : null}
          <span key={`${i}-${ch}`} className="qf-wb9__flap"><span>{ch}</span></span>
        </Fragment>
      ))}
    </div>
  )
}

function Switch({ checked, disabled, label, title, onChange }: {
  checked: boolean
  disabled?: boolean
  label: string
  title?: string
  onChange: (next: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={title}
      disabled={disabled}
      className={cn('qf-wb9__switch', checked && 'qf-wb9__is-on')}
      onClick={() => onChange(!checked)}
    >
      <i />
    </button>
  )
}

type WorkbenchMode = Exclude<WorkbenchScreensaverMode, 'screensaver'>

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
  const [toasts, setToasts] = useState<Toast[]>([])
  const [memory, setMemory] = useState<{ botId: string; content: string } | null>(null)
  const [goal, setGoal] = useState<{ sessionId: string; objective: string; status: string } | null>(null)
  const [inbox, setInbox] = useState('')
  const [actionBusy, setActionBusy] = useState(false)
  const [entering, setEntering] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)
  const [sessionSince, setSessionSince] = useState<ReadonlyMap<string, number>>(() => new Map())

  const requestOpenSession = useUIStore((s) => s.requestOpenSession)
  const requestWorkbenchNewChat = useUIStore((s) => s.requestWorkbenchNewChat)
  const requestWorkbenchNewBot = useUIStore((s) => s.requestWorkbenchNewBot)
  const setSettingsInitialTab = useUIStore((s) => s.setSettingsInitialTab)
  const setSettingsDialogOpen = useUIStore((s) => s.setSettingsDialogOpen)
  const setProjectPickerOpen = useProjectStore((s) => s.setProjectPickerOpen)
  const drift = useUIStore((s) => s.workbenchScreensaver.drift)
  const idleMinutes = useUIStore((s) => s.workbenchScreensaver.idleMinutes)
  const prevBotsRef = useRef(new Map<string, { busy: boolean; nextRunAt: string | null }>())
  const prevTasksRef = useRef(new Map<string, string | null>())
  const prevSessionsRef = useRef(new Map<string, boolean>())
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null)
  const prevFocusRef = useRef<Element | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const drawerRef = useRef<HTMLElement | null>(null)
  const loadRequestRef = useRef(0)

  const pushToast = useCallback((tone: Toast['tone'], text: string) => {
    const id = Date.now() + Math.random()
    setToasts((list) => [...list.slice(-2), { id, tone, text }])
    window.setTimeout(() => setToasts((list) => list.filter((item) => item.id !== id)), 3600)
  }, [])

  const observe = useCallback((nextBots: BotSummary[], nextTasks: ScheduledTask[], nextSessions: SessionSummary[], at: number) => {
    const newArrivals: Arrival[] = []
    const newMissed: MissedNotam[] = []
    const botSessionIds = new Set(nextBots.flatMap((b) => [b.sessionId, b.heartbeat?.lastSessionId]).filter((x): x is string => Boolean(x)))
    const taskSessionIds = new Set(nextTasks.flatMap((task) => [task.lastSessionId, ...(task.runs ?? []).map((r) => r.sessionId)]).filter((x): x is string => Boolean(x)))
    for (const bot of nextBots) {
      const busy = isBusy(bot)
      const prev = prevBotsRef.current.get(bot.id)
      if (prev?.busy && !busy) {
        newArrivals.push({
          key: `bot:${bot.id}:${at}`, kind: 'bot', refId: bot.id, name: bot.name, at,
          ok: !botHeartbeatError(bot), note: botHeartbeatError(bot) || bot.heartbeat?.lastIdleReason || '',
        })
      }
      if (prev?.nextRunAt && !busy && bot.heartbeat?.enabled) {
        const due = Date.parse(prev.nextRunAt)
        const woke = bot.heartbeat?.lastWakeAt ? Date.parse(bot.heartbeat.lastWakeAt) : Number.NaN
        if (Number.isFinite(due) && at - due > MISSED_GRACE_MS && !(Number.isFinite(woke) && woke >= due - 60_000)) {
          newMissed.push({ key: `miss:${bot.id}:${prev.nextRunAt}`, botId: bot.id, name: bot.name, due })
        }
      }
      prevBotsRef.current.set(bot.id, { busy, nextRunAt: bot.heartbeat?.nextRunAt ?? null })
    }
    for (const task of nextTasks) {
      const run = task.runs?.[0]
      const prevKey = prevTasksRef.current.get(task.id)
      if (run && prevKey && prevKey !== run.id && run.status !== 'running') {
        newArrivals.push({
          key: `task:${task.id}:${run.id}`, kind: 'task', refId: task.id, name: task.title,
          at: Date.parse(run.finishedAt || run.startedAt) || at, ok: run.status === 'success',
          note: run.errorMessage || run.result || '',
        })
      }
      prevTasksRef.current.set(task.id, run?.id ?? null)
    }
    for (const session of nextSessions) {
      if (botSessionIds.has(session.sessionId) || taskSessionIds.has(session.sessionId)) continue
      const running = session.status === 'running'
      const prev = prevSessionsRef.current.get(session.sessionId)
      if (prev && !running) {
        newArrivals.push({
          key: `session:${session.sessionId}:${at}`, kind: 'session', refId: session.sessionId,
          name: session.title || session.sessionId, at, ok: session.status === 'idle',
          note: session.status === 'idle' ? '' : session.status,
        })
      }
      prevSessionsRef.current.set(session.sessionId, running)
    }
    if (newArrivals.length) setArrivals((list) => [...newArrivals.reverse(), ...list].slice(0, ARRIVAL_CAP))
    if (newMissed.length) {
      setMissed((list) => {
        const seen = new Set(list.map((item) => item.key))
        return [...list, ...newMissed.filter((item) => !seen.has(item.key))].slice(-MISSED_CAP)
      })
    }
    const liveBots = new Set(nextBots.map((b) => b.id))
    for (const id of prevBotsRef.current.keys()) if (!liveBots.has(id)) prevBotsRef.current.delete(id)
    const liveTasks = new Set(nextTasks.map((x) => x.id))
    for (const id of prevTasksRef.current.keys()) if (!liveTasks.has(id)) prevTasksRef.current.delete(id)
    const liveSessions = new Set(nextSessions.map((x) => x.sessionId))
    for (const id of prevSessionsRef.current.keys()) if (!liveSessions.has(id)) prevSessionsRef.current.delete(id)
    setSessionSince((prevMap) => {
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
    })
  }, [])

  const load = useCallback(async () => {
    const requestId = ++loadRequestRef.current
    try {
      const [
        nextBots,
        nextTasks,
        nextSessions,
        nextToday,
        nextCompletions,
        nextOverall,
        nextRecentSessions,
        nextProjects,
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

  useDialogFocusTrap(rootRef, { enabled: !drawer, restoreFocus: true })
  useDialogFocusTrap(drawerRef, { enabled: Boolean(drawer) })

  const allFlights = useMemo(() => {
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
  }, [bots, tasks])

  const flights = useMemo(() => {
    const q = query.trim().toLowerCase()
    return allFlights.filter((flight) => {
      if (filter !== 'all' && flight.kind !== filter) return false
      if (!q) return true
      const name = flight.kind === 'bot' ? flight.bot.name : flight.task.title
      const sub = flight.kind === 'bot' ? (flight.bot.projectId ?? '') : (flight.task.projectName ?? flight.task.projectId ?? '')
      return name.toLowerCase().includes(q) || sub.toLowerCase().includes(q)
    })
  }, [allFlights, filter, query])

  const nextFlight = allFlights[0] ?? null
  const nextKey = nextFlight?.key ?? null
  const botFlightCount = allFlights.filter((f) => f.kind === 'bot').length
  const taskFlightCount = allFlights.length - botFlightCount

  const timelineDots = useMemo(() => {
    return allFlights
      .filter((flight) => flight.at >= now && flight.at <= now + TIMELINE_SPAN_MS)
      .map((flight) => ({ key: flight.key, pct: ((flight.at - now) / TIMELINE_SPAN_MS) * 100, at: flight.at, isNext: flight.key === nextKey }))
  }, [allFlights, nextKey, now])
  const timelineTicksList = useMemo(() => timelineTicks(now), [now])

  const notams = useMemo(() => {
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
  }, [bots, missed, dismissed])

  const rateWindow = today?.taskRuns && today.taskSuccess != null
    ? { runs: today.taskRuns, success: today.taskSuccess, scope: 'today' as const }
    : overall && overall.runs && overall.success != null
      ? { runs: overall.runs, success: overall.success, scope: 'all' as const }
      : null
  const successRate = rateWindow
    ? Math.max(0, Math.min(100, Math.round((rateWindow.success / rateWindow.runs) * 100)))
    : null

  const displayArrivals = useMemo(() => {
    const merged = new Map<string, Arrival>()
    for (const item of completions) {
      merged.set(item.sessionId, {
        key: item.key, kind: 'session', refId: item.sessionId, name: item.name,
        at: item.at, ok: item.ok, note: item.ok ? '' : item.status,
      })
    }
    for (const item of arrivals) merged.set(item.refId, item)
    return [...merged.values()].sort((a, b) => b.at - a.at).slice(0, ARRIVAL_CAP)
  }, [arrivals, completions])

  const runningNow = useMemo<Running[]>(() => {
    const list: Running[] = []
    for (const bot of bots ?? []) {
      if (isBusy(bot)) list.push({ key: `bot:${bot.id}`, refId: bot.id, kind: 'bot', name: bot.name, since: parseOr(bot.heartbeat?.lastWakeAt, now) })
    }
    for (const task of tasks ?? []) {
      if (task.status === 'running') list.push({ key: `task:${task.id}`, refId: task.id, kind: 'task', name: task.title, since: parseOr(task.lastRunAt, now) })
    }
    if (sessions) {
      const botSessionIds = new Set((bots ?? []).flatMap((b) => [b.sessionId, b.heartbeat?.lastSessionId]).filter((x): x is string => Boolean(x)))
      const taskSessionIds = new Set((tasks ?? []).flatMap((task) => [task.lastSessionId, ...(task.runs ?? []).map((r) => r.sessionId)]).filter((x): x is string => Boolean(x)))
      for (const session of sessions) {
        if (session.status !== 'running' || botSessionIds.has(session.sessionId) || taskSessionIds.has(session.sessionId)) continue
        list.push({ key: `session:${session.sessionId}`, refId: session.sessionId, kind: 'session', name: session.title || session.sessionId, since: sessionSince.get(session.sessionId) ?? now })
      }
    }
    return list
  }, [bots, tasks, sessions, sessionSince, now])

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

  const visibleRecentSessions = useMemo<WorkbenchSession[]>(() => {
    const botSessionIds = new Set((bots ?? []).flatMap((b) => [b.sessionId, b.heartbeat?.lastSessionId]).filter((x): x is string => Boolean(x)))
    const taskSessionIds = new Set((tasks ?? []).flatMap((task) => [task.lastSessionId, ...(task.runs ?? []).map((r) => r.sessionId)]).filter((x): x is string => Boolean(x)))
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
  }, [bots, tasks, recentSessions, runningNow, runningSessionIds])

  const todayStart = useMemo(() => {
    const d = new Date(now)
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  }, [now])

  const sessionCounts = useMemo(() => {
    let pinned = 0
    let todayCount = 0
    let running = 0
    for (const item of visibleRecentSessions) {
      if (item.pinnedAt !== null) pinned += 1
      if (item.lastModified >= todayStart) todayCount += 1
      if (runningSessionIds.has(item.id)) running += 1
    }
    return { all: visibleRecentSessions.length, pinned, today: todayCount, running }
  }, [visibleRecentSessions, todayStart, runningSessionIds])

  const filteredSessions = useMemo(() => {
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
  }, [visibleRecentSessions, sessionFilter, todayStart, runningSessionIds, projectFilter, query, projectById])

  const focusSession = visibleRecentSessions[0] ?? null
  const focusSessionRunning = focusSession ? runningSessionIds.has(focusSession.id) : false
  const focusSessionSince = focusSession ? (sessionSince.get(focusSession.id) ?? focusSession.lastModified) : now

  const rhythm = useMemo(
    () => computeTodayRhythm(visibleRecentSessions, runningSessionIds, focusSession?.id ?? null, now, fmtHm, t('wbNowAt')),
    [visibleRecentSessions, runningSessionIds, focusSession, now],
  )

  const sessionNotices = useMemo<SessionNotice[]>(() => {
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
  }, [visibleRecentSessions, todayStart, dismissed])

  const projectMix = useMemo(
    () => buildProjectTokenMix(visibleRecentSessions, projects, now),
    [visibleRecentSessions, projects, now],
  )

  const todayActiveProjects = useMemo(
    () => countTodayActiveProjects(visibleRecentSessions, projects, now),
    [visibleRecentSessions, projects, now],
  )

  const sessionCountByProject = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of visibleRecentSessions) {
      if (!item.projectId) continue
      map.set(item.projectId, (map.get(item.projectId) ?? 0) + 1)
    }
    return map
  }, [visibleRecentSessions])

  const drawerBot = drawer?.kind === 'bot' ? (bots ?? []).find((b) => b.id === drawer.id) ?? null : null
  const drawerTask = drawer?.kind === 'task' ? (tasks ?? []).find((x) => x.id === drawer.id) ?? null : null
  const drawerSession = drawer?.kind === 'session' ? visibleRecentSessions.find((s) => s.id === drawer.id) ?? null : null

  const openDrawer = (target: DrawerTarget) => {
    setDrawer(target)
    setInbox('')
    setMemory(null)
    setGoal(null)
    if (target.kind !== 'bot') return
    void fetchBotMemory(target.id)
      .then((m) => setMemory({ botId: target.id, content: m.content }))
      .catch(() => setMemory({ botId: target.id, content: '' }))
    const bot = (bots ?? []).find((b) => b.id === target.id)
    const sessionId = bot?.sessionId ?? bot?.heartbeat?.lastSessionId ?? null
    if (!sessionId) return
    void fetch(`/api/agents/${encodeURIComponent(sessionId)}/status`)
      .then((res) => (res.ok ? res.json() : null))
      .then((payload) => {
        const g = payload?.goal
        setGoal({
          sessionId,
          objective: typeof g?.objective === 'string' ? g.objective : '',
          status: typeof g?.status === 'string' ? g.status : '',
        })
      })
      .catch(() => setGoal({ sessionId, objective: '', status: '' }))
  }

  const openArrival = (item: Arrival) => {
    if (item.kind === 'bot') openDrawer({ kind: 'bot', id: item.refId })
    else if (item.kind === 'task') openDrawer({ kind: 'task', id: item.refId })
    else {
      requestOpenSession(item.refId, { skipMetadataPrecheck: true })
      onClose()
    }
  }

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

  const doOpenFolder = useCallback(async (bot: BotSummary) => {
    try {
      await openBotWorkspace(bot.id)
    } catch (err) {
      pushToast('err', t('wbToastFailed', { error: errText(err) }))
    }
  }, [pushToast])

  const doOpenProjectFolder = useCallback(async (projectId: string) => {
    try {
      await openWorkbenchProjectFolder(projectId)
    } catch (err) {
      pushToast('err', t('wbToastFailed', { error: errText(err) }))
    }
  }, [pushToast])

  const doTogglePin = useCallback(async (sessionId: string) => {
    setActionBusy(true)
    try {
      const nextPinnedAt = await toggleWorkbenchSessionPin(sessionId)
      setRecentSessions((list) => list.map((item) => (
        item.id === sessionId ? { ...item, pinnedAt: nextPinnedAt } : item
      )))
      pushToast('ok', nextPinnedAt !== null ? t('wbToastPinned') : t('wbToastUnpinned'))
    } catch (err) {
      pushToast('err', t('wbToastFailed', { error: errText(err) }))
    } finally {
      setActionBusy(false)
    }
  }, [pushToast])

  const doNewChat = useCallback((projectId?: string) => {
    requestWorkbenchNewChat?.(projectId)
    onClose()
  }, [onClose, requestWorkbenchNewChat])

  const doSelectProject = useCallback(() => {
    setProjectPickerOpen?.(true)
    onClose()
  }, [onClose, setProjectPickerOpen])

  const doOpenScheduledTasks = useCallback(() => {
    setSettingsInitialTab?.('scheduledTasks')
    setSettingsDialogOpen?.(true)
    onClose()
  }, [onClose, setSettingsDialogOpen, setSettingsInitialTab])

  const doNewBot = useCallback(() => {
    requestWorkbenchNewBot?.()
    onClose()
  }, [onClose, requestWorkbenchNewBot])

  const openChatSession = useCallback((sessionId: string) => {
    requestOpenSession(sessionId, { skipMetadataPrecheck: true })
    onClose()
  }, [onClose, requestOpenSession])

  const sessionScopeName = useCallback((session: WorkbenchSession): string => {
    if (session.projectId) {
      return projectById.get(session.projectId)?.name ?? displayScope(session.projectId) ?? t('wbGlobalChat')
    }
    return t('wbGlobalChat')
  }, [projectById])

  const sessionTimeLabel = useCallback((ts: number): string => {
    if (ts >= todayStart) return fmtHm(ts)
    return dayLabel(ts, now)
  }, [now, todayStart])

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
  const nextName = nextFlight ? (nextFlight.kind === 'bot' ? nextFlight.bot.name : nextFlight.task.title) : '—'
  const nextKind = nextFlight
    ? (nextFlight.kind === 'bot' ? t('wbKindHeartbeat') : t('wbKindTask'))
    : ''
  const nextPlan = nextFlight
    ? (nextFlight.kind === 'bot'
      ? `${t('wbIntervalLabel')} ${intervalText(nextFlight.bot.heartbeat?.intervalMinutes ?? 60)}`
      : scheduleTypeText(nextFlight.task.scheduleType))
    : ''
  const nextScope = nextFlight
    ? (nextFlight.kind === 'bot'
      ? displayScope(nextFlight.bot.projectId ?? '')
      : displayScope(nextFlight.task.projectName ?? nextFlight.task.projectId ?? ''))
    : ''
  const nextLast = nextFlight
    ? (nextFlight.kind === 'bot'
      ? (nextFlight.bot.heartbeat?.lastWakeAt ? `${t('wbLastWake')} ${dayLabel(Date.parse(nextFlight.bot.heartbeat.lastWakeAt), now)} ${fmtHm(Date.parse(nextFlight.bot.heartbeat.lastWakeAt))}` : '')
      : (nextFlight.task.lastRunAt ? `${t('wbLastRun')} ${dayLabel(Date.parse(nextFlight.task.lastRunAt), now)} ${fmtHm(Date.parse(nextFlight.task.lastRunAt))}` : ''))
    : ''
  const nextMeta = [displayScope(nextScope), nextPlan, nextLast].filter(Boolean).join(' · ')
  const nextProgress = nextFlight
    ? cycleProgress(
      nextFlight.kind === 'bot' ? nextFlight.bot.heartbeat?.lastWakeAt : nextFlight.task.lastRunAt,
      nextFlight.at,
      now,
    )
    : null
  const nextIsOverdue = nextFlight ? nextFlight.at <= now : false
  const updatedTitle = lastLoadedAt ? `${t('wbUpdatedAt')} ${fmtHm(lastLoadedAt)}` : undefined
  const intervalOptions = drawerBot && ![5, 10, 15, 30, 60, 120, 180, 360, 720, 1440].includes(drawerBot.heartbeat.intervalMinutes)
    ? [drawerBot.heartbeat.intervalMinutes, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440]
    : [5, 10, 15, 30, 60, 120, 180, 360, 720, 1440]

  const standby = mode !== 'off'
  const activeProjectFilter = projectFilter ? projectById.get(projectFilter) ?? null : null

  return (
    <div
      ref={rootRef}
      className={cn('qf-wb9', standby && 'qf-wb9--standby', runningNow.length === 0 && 'qf-wb9--calm')}
      data-mode={standby ? mode : undefined}
      data-drift={standby && drift ? 'on' : undefined}
      role="dialog"
      aria-modal="true"
      aria-label={t('workbenchTitle')}
    >
      <header className="qf-wb9__top">
        <div className="qf-wb9__top__title">
          <b>{t('workbenchTitle')}</b>
          <span>{dateText}</span>
        </div>
        <FlapClock now={now} />
        <span className="qf-wb9__mono qf-wb9__top__seconds">:{pad(date.getSeconds())}</span>
        <div className="qf-wb9__top__right">
          <button className="qf-wb9__textbtn qf-wb9__textbtn--primary" type="button" onClick={() => doNewChat()} aria-label={t('wbNewChat')}>
            <PlusIcon />
            <span>{t('wbNewChat')}</span>
          </button>
          <button className={cn('qf-wb9__textbtn', refreshing && 'qf-wb9__is-spin')} type="button" onClick={requestRefresh} title={updatedTitle ?? t('wbRefresh')} aria-label={t('wbRefresh')}>
            <RefreshIcon />
            {t('wbRefresh')}
          </button>
          <button className="qf-wb9__iconbtn" type="button" onClick={onClose} aria-label={t('workbenchClose')} title={t('workbenchClose')}>
            <CloseIcon />
          </button>
        </div>
      </header>

      <div className="qf-wb9__runway" aria-hidden="true"><i /></div>

      <main className="qf-wb9__body">
        {notams.length > 0 || sessionNotices.length > 0 ? (
          <div className="qf-wb9__notices qf-wb9__col-main" role="status">
            {notams.map((item) => (
              <div key={item.key} className={cn('qf-wb9__notice', item.kind === 'warn' && 'qf-wb9__notice--warn')}>
                <i aria-hidden="true" />
                <b>{item.name}</b>
                <span title={item.text}>{item.text}</span>
                <span className="qf-wb9__notice__acts">
                  <button type="button" onClick={() => void doWake(item.bot.id)}>{t('wbWakeRetry')}</button>
                  <button type="button" onClick={() => void enterSession(item.bot)}>{t('wbOpenSession')}</button>
                  <button type="button" onClick={() => setDismissed((d) => ({ ...d, [item.key]: true }))}>{t('wbDismiss')}</button>
                </span>
              </div>
            ))}
            {sessionNotices.map((item) => (
              <div key={item.key} className="qf-wb9__notice qf-wb9__notice--session">
                <i aria-hidden="true" />
                <b>{item.name}</b>
                <span title={item.text}>{item.text}</span>
                <span className="qf-wb9__notice__acts">
                  <button type="button" onClick={() => openDrawer({ kind: 'session', id: item.session.id })}>{t('wbOpenDetailHint')}</button>
                  <button type="button" onClick={() => openChatSession(item.session.id)}>{t('wbOpenSession')}</button>
                  <button type="button" onClick={() => setDismissed((d) => ({ ...d, [item.key]: true }))}>{t('wbDismiss')}</button>
                </span>
              </div>
            ))}
          </div>
        ) : null}

        <section className="qf-wb9__card qf-wb9__col-main">
          <div className="qf-wb9__card__head">
            <h2>{mainView === 'schedule' ? t('wbDepartures') : t('wbRecentWork')}</h2>
            <span className="qf-wb9__hint">{mainView === 'schedule' ? t('wbDeparturesSub') : t('wbRecentWorkSub')}</span>
            {hasScheduleSurface ? (
              <div className="qf-wb9__seg qf-wb9__mode-switch" role="group" aria-label={t('workbenchTitle')}>
                <button
                  type="button"
                  className={cn(mainView === 'schedule' && 'qf-wb9__is-on')}
                  aria-pressed={mainView === 'schedule'}
                  onClick={() => { setViewChoice('schedule'); setProjectFilter(null) }}
                >
                  {t('wbViewSchedule')} <small className="qf-wb9__mono">{allFlights.length}</small>
                </button>
                <button
                  type="button"
                  className={cn(mainView === 'sessions' && 'qf-wb9__is-on')}
                  aria-pressed={mainView === 'sessions'}
                  onClick={() => setViewChoice('sessions')}
                >
                  {t('wbViewSessions')} <small className="qf-wb9__mono">{visibleRecentSessions.length}</small>
                </button>
              </div>
            ) : (
              <span className="qf-wb9__mono qf-wb9__muted">{t('wbCountUnits', { count: visibleRecentSessions.length })}</span>
            )}
          </div>

          {loadError ? (
            <div className="qf-wb9__fallback" role="alert">
              <span>{loadError}</span>
              <button type="button" className="qf-wb9__btn" onClick={requestRefresh}>{t('wbRetry')}</button>
            </div>
          ) : null}

          {mainView === 'schedule' ? (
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
                  <button type="button" className="qf-wb9__nextbtn qf-wb9__nextbtn--primary" disabled={!nextFlight} onClick={() => nextFlight && openDrawer(nextFlight.kind === 'bot' ? { kind: 'bot', id: nextFlight.bot.id } : { kind: 'task', id: nextFlight.task.id })}>
                    {t('wbOpenDetailHint')}
                  </button>
                  {nextFlight?.kind === 'bot' ? (
                    <button type="button" className="qf-wb9__nextbtn" disabled={actionBusy || isBusy(nextFlight.bot)} onClick={() => void doWake(nextFlight.bot.id)}>{t('wbWakeNow')}</button>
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
                    <button key={key} type="button" className={cn(filter === key && 'qf-wb9__is-on')} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                      {label} <small className="qf-wb9__mono">{count}</small>
                    </button>
                  ))}
                </div>
                <div className="qf-wb9__search">
                  <SearchIcon />
                  <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('wbSearch')} aria-label={t('wbSearch')} />
                  {query ? (
                    <button type="button" className="qf-wb9__search__clear" aria-label={t('wbClearSearch')} onClick={() => setQuery('')}><CloseIcon /></button>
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
                        onClick={() => openDrawer(flight.kind === 'bot' ? { kind: 'bot', id: flight.bot.id } : { kind: 'task', id: flight.task.id })}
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
          ) : (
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
                    <button type="button" className="qf-wb9__nextbtn qf-wb9__nextbtn--primary" onClick={() => doNewChat()}>{t('wbNewChat')}</button>
                    <button type="button" className="qf-wb9__nextbtn" onClick={doSelectProject}>{t('wbSelectProject')}</button>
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
                    <button type="button" className="qf-wb9__nextbtn qf-wb9__nextbtn--primary" onClick={() => openChatSession(focusSession.id)}>
                      {focusSessionRunning ? t('wbOpenChat') : t('wbContinueChat')}
                    </button>
                    <button type="button" className="qf-wb9__nextbtn" onClick={() => openDrawer({ kind: 'session', id: focusSession.id })}>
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
                        onClick={() => openDrawer({ kind: 'session', id: dot.sessionId })}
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
                      <button key={key} type="button" className={cn(sessionFilter === key && 'qf-wb9__is-on')} aria-pressed={sessionFilter === key} onClick={() => setSessionFilter(key)}>
                        {label} <small className="qf-wb9__mono">{count}</small>
                      </button>
                    ))}
                  </div>
                  {activeProjectFilter ? (
                    <span className="qf-wb9__chip">
                      {t('wbFilterProject', { name: activeProjectFilter.name })}
                      <button type="button" aria-label={t('wbClearProjectFilter')} onClick={() => setProjectFilter(null)}>
                        <CloseIcon />
                      </button>
                    </span>
                  ) : null}
                  <div className="qf-wb9__search">
                    <SearchIcon />
                    <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('wbSearchSessions')} aria-label={t('wbSearchSessions')} />
                    {query ? (
                      <button type="button" className="qf-wb9__search__clear" aria-label={t('wbClearSearch')} onClick={() => setQuery('')}><CloseIcon /></button>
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
                        onClick={() => openDrawer({ kind: 'session', id: item.id })}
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
          )}
        </section>

        <div className="qf-wb9__side">
          <section className="qf-wb9__card">
            <div className="qf-wb9__card__head">
              <h2>{t('wbNow')}</h2>
              <span className="qf-wb9__mono qf-wb9__muted">{t('wbRunningCount', { count: runningNow.length })}</span>
            </div>
            {runningNow.length === 0 ? (
              <div className="qf-wb9__calm-line">
                <span>{t('wbNowEmpty')}</span>
                <button type="button" className="qf-wb9__minibtn" onClick={() => doNewChat()}>{t('wbProjectNewChat')}</button>
              </div>
            ) : (
              <div className="qf-wb9__stack">
                {runningNow.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className="qf-wb9__itemrow"
                    onClick={() => {
                      if (item.kind === 'session') { requestOpenSession(item.refId, { skipMetadataPrecheck: true }); onClose() }
                      else openDrawer({ kind: item.kind, id: item.refId })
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

          <section className="qf-wb9__card">
            <div className="qf-wb9__card__head">
              <h2>{t('wbToday')}</h2>
              {rateWindow !== null || hasActiveSchedule ? (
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
              {rateWindow !== null || hasActiveSchedule ? (
                <div className="qf-wb9__stat" title={rateWindow ? `${rateWindow.success} / ${rateWindow.runs}` : undefined}>
                  <b className="qf-wb9__mono">{successRate !== null ? `${successRate}%` : '—'}</b>
                  <span>{rateWindow ? `${t('wbTodayTasks')} ${rateWindow.success} / ${rateWindow.runs}` : t('wbTodayTasks')}</span>
                </div>
              ) : (
                <div className="qf-wb9__stat">
                  <b className="qf-wb9__mono">{String(todayActiveProjects)}</b>
                  <span>{t('wbTodayActiveProjects')}</span>
                </div>
              )}
            </div>
            {projectMix.length > 0 ? (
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
            ) : null}
          </section>

          {projects.length > 0 ? (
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
                        onClick={() => {
                          if (mainView !== 'sessions') setViewChoice('sessions')
                          setProjectFilter((prev) => (prev === project.id ? null : project.id))
                        }}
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
                        onClick={() => doNewChat(project.id)}
                      >
                        {t('wbProjectNewChat')}
                      </button>
                    </div>
                  )
                })}
              </div>
            </section>
          ) : null}

          <section className="qf-wb9__card">
            <div className="qf-wb9__card__head">
              <h2>{t('wbArrivals')}</h2>
              <span className="qf-wb9__hint">{t('wbSinceObserved')}</span>
            </div>
            {displayArrivals.length === 0 ? <p className="qf-wb9__empty">{t('wbaArrivalsEmpty')}</p> : (
              <div className="qf-wb9__stack">
                {displayArrivals.map((item) => (
                  <button key={item.key} type="button" className="qf-wb9__itemrow" onClick={() => openArrival(item)} title={item.note || undefined}>
                    <i className={cn('qf-wb9__dot', item.ok ? 'qf-wb9__dot--ok' : 'qf-wb9__dot--err')} aria-hidden="true" />
                    <span className="qf-wb9__itemrow__name">{item.name}</span>
                    <span className="qf-wb9__mono qf-wb9__muted">{fmtHm(item.at)}</span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {(bots ?? []).length > 0 ? (
            <section className="qf-wb9__card">
              <div className="qf-wb9__card__head">
                <h2>{t('wbFleet')}</h2>
                <span className="qf-wb9__mono qf-wb9__muted">{t('wbCountUnits', { count: (bots ?? []).length })}</span>
              </div>
              <div className="qf-wb9__stack">
                {(bots ?? []).map((bot) => {
                  const chip = botChip(bot)
                  return (
                    <button key={bot.id} type="button" className="qf-wb9__itemrow" onClick={() => openDrawer({ kind: 'bot', id: bot.id })} title={t('wbOpenDetailHint')}>
                      <i className={cn('qf-wb9__dot', chipToneClass(chip.tone))} aria-hidden="true" />
                      <span className="qf-wb9__itemrow__name">{bot.name}</span>
                      {chip.tone === 'ok' ? <span className="qf-wb9__running">{chip.text}</span> : <span className={cn('qf-wb9__itemrow__state', chip.tone === 'err' && 'qf-wb9__itemrow__state--err')}>{chip.text}</span>}
                    </button>
                  )
                })}
              </div>
            </section>
          ) : null}

          {bots !== null && !hasScheduleSurface ? (
            <div className="qf-wb9__nudge">
              <div className="qf-wb9__nudge__copy">
                <b>{t('wbAutoNudgeTitle')}</b>
                <span>{t('wbAutoNudgeDesc')}</span>
              </div>
              <div className="qf-wb9__nudge__acts">
                <button type="button" className="qf-wb9__minibtn" onClick={doOpenScheduledTasks}>{t('wbAutoNudgeTasks')}</button>
                <button type="button" className="qf-wb9__minibtn" onClick={doNewBot}>{t('wbAutoNudgeBot')}</button>
              </div>
            </div>
          ) : null}
        </div>
      </main>

      {standby ? (
        <p className="qf-wb9__standby-hint">
          {mode === 'idle' ? t('ssExitHint', { minutes: idleMinutes }) : t('ssPreviewExitHint')}
        </p>
      ) : null}

      <div className={cn('qf-wb9__scrim', drawer && 'qf-wb9__is-on')} onClick={() => setDrawer(null)} />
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
                ? `${t('wbKindHeartbeat')} · ${intervalText(drawerBot.heartbeat?.intervalMinutes ?? 60)}`
                : drawerTask
                  ? `${t('wbKindTask')} · ${scheduleTypeText(drawerTask.scheduleType)}`
                  : drawerSession
                    ? `${sessionScopeName(drawerSession)} · ${sessionTimeLabel(drawerSession.lastModified)}`
                    : '—'}
            </p>
          </div>
          <button ref={drawerCloseRef} className="qf-wb9__iconbtn" type="button" style={{ marginLeft: 'auto' }} aria-label={t('workbenchClose')} onClick={() => setDrawer(null)}><CloseIcon /></button>
        </div>
        <div className="qf-wb9__drawer__body">
          {drawerBot ? (
            <>
              <dl className="qf-wb9__dl">
                <dt>{t('wbColStatus')}</dt><dd>{botChip(drawerBot).text}</dd>
                <dt>{t('wbNextWake')}</dt><dd className="qf-wb9__mono">{drawerBot.heartbeat?.nextRunAt ? `${dayLabel(Date.parse(drawerBot.heartbeat.nextRunAt), now)} ${fmtHm(Date.parse(drawerBot.heartbeat.nextRunAt))}` : '—'}</dd>
                <dt>{t('wbLastWake')}</dt><dd className="qf-wb9__mono">{drawerBot.heartbeat?.lastWakeAt ? `${dayLabel(Date.parse(drawerBot.heartbeat.lastWakeAt), now)} ${fmtHm(Date.parse(drawerBot.heartbeat.lastWakeAt))}` : '—'}</dd>
                <dt>{t('wbInterval')}</dt><dd>{intervalText(drawerBot.heartbeat?.intervalMinutes ?? 60)}</dd>
                <dt>{t('wbLastIdle')}</dt><dd>{drawerBot.heartbeat?.lastIdleReason || '—'}</dd>
                <dt>{t('wbLastError')}</dt><dd className={drawerBot.heartbeat?.lastError ? 'qf-wb9__dl__err' : undefined}>{drawerBot.heartbeat?.lastError || '—'}</dd>
              </dl>
              <div className="qf-wb9__sect">
                <h4>{t('wbHeartbeat')}</h4>
                <div className="qf-wb9__ctl">
                  <span>{t('wbEnableHeartbeat')}</span>
                  <Switch checked={drawerBot.heartbeat?.enabled !== false} disabled={actionBusy} label={t('wbEnableHeartbeat')} onChange={(next) => void doPatch(drawerBot, { enabled: next })} />
                </div>
                <div className="qf-wb9__ctl">
                  <span>{t('wbIntervalLabel')}</span>
                  <select value={drawerBot.heartbeat?.intervalMinutes ?? 60} disabled={actionBusy} aria-label={t('wbIntervalLabel')} onChange={(e) => void doPatch(drawerBot, { intervalMinutes: Number(e.target.value) })}>
                    {intervalOptions.map((m) => <option key={m} value={m}>{intervalText(m)}</option>)}
                  </select>
                </div>
                <div className="qf-wb9__ctl">
                  <span title={t('wbAlwaysWakeHint')}>{t('wbAlwaysWake')}</span>
                  <Switch checked={drawerBot.heartbeat?.alwaysWake === true} disabled={actionBusy} label={t('wbAlwaysWake')} title={t('wbAlwaysWakeHint')} onChange={(next) => void doPatch(drawerBot, { alwaysWake: next })} />
                </div>
              </div>
              <div className="qf-wb9__sect">
                <h4>{t('wbInbox')}</h4>
                <textarea className="qf-wb9__textarea" rows={2} value={inbox} placeholder={t('wbInboxPlaceholder')} aria-label={t('wbInbox')} onChange={(e) => setInbox(e.target.value)} />
                <button className="qf-wb9__btn" type="button" disabled={actionBusy || !inbox.trim()} onClick={() => void doFeed(drawerBot)}>{t('wbFeed')}</button>
              </div>
              <div className="qf-wb9__sect">
                <h4>{t('wbMemory')}</h4>
                <p>{memory === null ? t('wbLoading') : (memory.content.slice(0, 220) || t('wbMemoryEmpty'))}</p>
              </div>
              <div className="qf-wb9__sect">
                <h4>{t('wbGoal')}</h4>
                <p>{goal === null ? t('wbLoading') : (goal.objective || goal.status || t('wbGoalNone'))}</p>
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
              <button className="qf-wb9__btn qf-wb9__btn--primary" type="button" disabled={actionBusy || isBusy(drawerBot)} onClick={() => void doWake(drawerBot.id)}>{t('wbWakeNow')}</button>
              <button className="qf-wb9__btn" type="button" disabled={entering} onClick={() => void enterSession(drawerBot)}>{t('wbOpenChat')}</button>
              <button className="qf-wb9__btn" type="button" onClick={() => void doOpenFolder(drawerBot)}>{t('wbOpenFolder')}</button>
            </>
          ) : drawerTask ? (
            <button
              className="qf-wb9__btn qf-wb9__btn--primary"
              type="button"
              disabled={!drawerTask.lastSessionId}
              onClick={() => {
                if (!drawerTask.lastSessionId) return
                requestOpenSession(drawerTask.lastSessionId, { skipMetadataPrecheck: true })
                onClose()
              }}
            >
              {t('wbOpenSession')}
            </button>
          ) : drawerSession ? (
            <>
              <button className="qf-wb9__btn qf-wb9__btn--primary" type="button" onClick={() => openChatSession(drawerSession.id)}>{t('wbOpenChat')}</button>
              <button className="qf-wb9__btn" type="button" disabled={actionBusy} onClick={() => void doTogglePin(drawerSession.id)}>
                {drawerSession.pinnedAt !== null ? t('wbUnpinSession') : t('wbPinSession')}
              </button>
              {drawerSession.projectId && projectById.has(drawerSession.projectId) ? (
                <button className="qf-wb9__btn" type="button" onClick={() => void doOpenProjectFolder(drawerSession.projectId!)}>{t('wbOpenFolder')}</button>
              ) : null}
            </>
          ) : null}
        </div>
      </aside>

      <div className="qf-wb9__toasts" role="status">
        {toasts.map((toast) => (
          <div key={toast.id} className={cn('qf-wb9__toast', `qf-wb9__toast--${toast.tone}`)} title={t('wbDismiss')} onClick={() => setToasts((list) => list.filter((item) => item.id !== toast.id))}>
            {toast.text}
          </div>
        ))}
      </div>
    </div>
  )
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" />
    </svg>
  )
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
    </svg>
  )
}

/**
 * 屏保画面的全屏宿主：只负责喂数据，画面由 WorkbenchScreensaver 自己画。
 * 数据走工作台同源的端点（bot 心跳、定时任务、今日统计），屏保自己不发别的请求。
 * 取数序号与工作台同理：轮询自重叠或页面挂起后恢复时，旧响应一个 state 都不许写。
 */
function ScreensaverHost({ mode, onClose }: { mode: 'screensaver' | 'preview'; onClose: () => void }) {
  const settings = useUIStore((s) => s.workbenchScreensaver)
  const [data, setData] = useState<ScreensaverData | null>(null)
  const loadRequestRef = useRef(0)

  useEffect(() => {
    let alive = true
    const load = async () => {
      const requestId = ++loadRequestRef.current
      const now = Date.now()
      try {
        const [bots, tasks, today] = await Promise.all([
          fetchBots(),
          fetchScheduledTasks().catch(() => null),
          fetchTodayStats(),
        ])
        if (!alive || requestId !== loadRequestRef.current) return
        const schedule: ScreensaverData['schedule'] = []
        for (const bot of bots) {
          const at = bot.heartbeat?.enabled && bot.heartbeat.nextRunAt ? Date.parse(bot.heartbeat.nextRunAt) : Number.NaN
          if (Number.isFinite(at)) schedule.push({ key: `bot:${bot.id}`, name: bot.name, at })
        }
        for (const task of tasks ?? []) {
          if (task.status === 'paused' || task.status === 'completed') continue
          const at = task.nextRunAt ? Date.parse(task.nextRunAt) : Number.NaN
          if (Number.isFinite(at)) schedule.push({ key: `task:${task.id}`, name: task.title, at })
        }
        schedule.sort((a, b) => a.at - b.at)
        setData({
          now: Date.now(),
          schedule,
          running: [
            ...bots.filter(isBusy).map((bot) => ({ key: `bot:${bot.id}`, name: bot.name, since: parseOr(bot.heartbeat?.lastWakeAt, now) })),
            ...(tasks ?? []).filter((task) => task.status === 'running').map((task) => ({ key: `task:${task.id}`, name: task.title, since: parseOr(task.lastRunAt, now) })),
          ],
          today,
          fleet: bots.map((bot) => ({ key: bot.id, name: bot.name, tone: botChip(bot).tone })),
          errors: bots.filter((bot) => botHeartbeatError(bot)).length,
        })
      } catch {
        // 单次取数失败保留上一帧画面，下一轮轮询再试。
      }
    }
    const tick = window.setInterval(() => setData((prev) => (prev ? { ...prev, now: Date.now() } : prev)), TICK_MS)
    const poll = window.setInterval(() => void load(), POLL_MS)
    void load()
    return () => {
      alive = false
      window.clearInterval(tick)
      window.clearInterval(poll)
    }
  }, [])

  if (!data) return null
  return <WorkbenchScreensaver settings={settings} data={data} mode={mode} onExit={onClose} />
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
    return createPortal(<ScreensaverHost mode={mode === 'screensaver' ? 'screensaver' : 'preview'} onClose={onClose} />, document.body)
  }
  const workbenchMode: WorkbenchMode = mode === 'off' ? 'off' : mode === 'idle' ? 'idle' : 'preview'
  return createPortal(<WorkbenchAnalog mode={workbenchMode} onClose={onClose} />, document.body)
}
