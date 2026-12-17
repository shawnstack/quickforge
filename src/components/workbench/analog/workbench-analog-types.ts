import type { BotSummary } from '@/components/bots/bots-data'
import type { ScheduledTask } from '@/components/scheduled-tasks/scheduled-tasks-types'
import type { WorkbenchScreensaverMode } from '@/stores/ui-store'
import type { WorkbenchSession } from '../workbench-analog-data'

export type Flight = { key: string; at: number } & (
  | { kind: 'bot'; bot: BotSummary }
  | { kind: 'task'; task: ScheduledTask }
)

export type SessionSummary = {
  sessionId: string
  status: string
  title?: string
  scope?: string
  source?: string
}

export type Arrival = {
  key: string
  kind: 'bot' | 'task' | 'session'
  refId: string
  name: string
  at: number
  ok: boolean
  note: string
}

export type MissedNotam = {
  key: string
  botId: string
  name: string
  due: number
}

export type Notam = {
  key: string
  kind: 'error' | 'warn'
  bot: BotSummary
  name: string
  text: string
}

export type SessionNotice = {
  key: string
  session: WorkbenchSession
  name: string
  text: string
}

export type DrawerTarget = { kind: 'bot' | 'task' | 'session'; id: string }

export type Toast = { id: number; tone: 'ok' | 'err' | 'info'; text: string }

export type Chip = { text: string; tone: 'ok' | 'err' | 'idle' | 'asleep' }

export type Running = {
  key: string
  refId: string
  kind: 'bot' | 'task' | 'session'
  name: string
  since: number
}

export type SessionFilter = 'all' | 'pinned' | 'today' | 'running'

export type WorkbenchMode = Exclude<WorkbenchScreensaverMode, 'screensaver'>

export type RateWindow = { runs: number; success: number; scope: 'today' | 'all' }

export type TimelineDot = { key: string; pct: number; at: number; isNext: boolean }

export type TimelineTick = { pct: number; label: string }

export type ObserveRefs = {
  prevBots: Map<string, { busy: boolean; nextRunAt: string | null }>
  prevTasks: Map<string, string | null>
  prevSessions: Map<string, boolean>
}

export type BotMemoryState = { botId: string; content: string } | null

export type BotGoalState = { botId: string; sessionId: string; objective: string; status: string } | null
