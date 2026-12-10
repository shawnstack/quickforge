import { t } from '@/lib/i18n'
import {
  botStatusSummary,
  splitHeartbeatInterval,
  type BotSummary,
} from '@/components/bots/bots-data'
import type { ScheduledTask } from '@/components/scheduled-tasks/scheduled-tasks-types'
import { fmtHm, fmtSpan, pad } from '../workbench-format'
import type { Chip, TimelineTick } from './workbench-analog-types'

export const RING_R = 36.6
export const RING_C = 2 * Math.PI * RING_R

export function dayLabel(ts: number, now: number): string {
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diff = Math.round((startOf(new Date(ts)) - startOf(new Date(now))) / 86_400_000)
  if (diff === 0) return t('wbToday')
  if (diff === 1) return t('wbTomorrow')
  const d = new Date(ts)
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`
}

export function intervalText(minutes: number): string {
  const { amount, unit } = splitHeartbeatInterval(minutes)
  const key = unit === 'days' ? 'wbUnitDays' : unit === 'hours' ? 'wbUnitHours' : 'wbUnitMinutes'
  return `${amount} ${t(key)}`
}

export function scheduleTypeText(type: ScheduledTask['scheduleType']): string {
  switch (type) {
    case 'once': return t('wbTypeOnce')
    case 'interval': return t('wbTypeInterval')
    case 'daily': return t('wbTypeDaily')
    case 'weekly': return t('wbTypeWeekly')
    case 'monthly': return t('wbTypeMonthly')
    default: return t('wbTypeCron')
  }
}

export function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** 真实数据里 projectId 常是 UUID：搜索仍用原值，展示层不把这串噪音铺到屏上。 */
export function displayScope(scope: string): string {
  const s = (scope || '').trim()
  return /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s) ? '' : s
}

/**
 * 心跳关着的 bot 没有清除路径（错误要等下一跳真醒成功才清），它的 lastError 是历史不是现状：
 * 侧栏 botStatusSummary 就这么判（cfeddc1d），这里的提醒条和「最近完成」必须用同一把尺子——
 * 否则心跳关掉后报警从侧栏消失、却留在工作台上永远不退。
 */
export function botHeartbeatError(bot: BotSummary): string | null {
  const err = bot.heartbeat?.lastError
  if (!err || bot.heartbeat?.enabled === false) return null
  return err
}

export function isBusy(bot: BotSummary): boolean {
  return Boolean(bot.busy || bot.status === 'running')
}

export function botChip(bot: BotSummary): Chip {
  if (isBusy(bot)) return { text: t('wbRunning'), tone: 'ok' }
  const summary = botStatusSummary(bot)
  if (summary.tone === 'error') return { text: t('wbDelayed'), tone: 'err' }
  if (summary.tone === 'asleep') return { text: summary.text, tone: 'asleep' }
  return { text: t('wbWaiting'), tone: 'idle' }
}

export function taskChip(task: ScheduledTask): Chip {
  if (task.status === 'running') return { text: t('wbRunning'), tone: 'ok' }
  if (task.status === 'failed') return { text: t('wbDelayed'), tone: 'err' }
  return { text: t('wbWaiting'), tone: 'idle' }
}

export function chipToneClass(tone: Chip['tone']): string {
  if (tone === 'ok') return 'qf-wb9__dot--ok'
  if (tone === 'err') return 'qf-wb9__dot--err'
  if (tone === 'asleep') return 'qf-wb9__dot--asleep'
  return 'qf-wb9__dot--idle'
}

/** 列表里的倒计时：不到一小时 MM:SS，以上 Hh Mm；过点加 + 号变红。 */
export function fmtLeft(ms: number | null): string {
  if (ms === null) return '—'
  if (ms <= 0) return `+${fmtSpan(ms)}`
  const s = Math.floor(ms / 1000)
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`
}

/** 「下一件」的大号倒计时统一 HH:MM:SS，等宽字体才不跳动。 */
export function fmtClockLeft(ms: number | null): string {
  if (ms === null) return '--:--:--'
  return ms <= 0 ? `+${fmtSpan(ms)}` : fmtSpan(ms)
}

/** 「此刻」里的已跑时长。 */
export function fmtSince(since: number, now: number): string {
  const s = Math.max(0, Math.floor((now - since) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h ${pad(m % 60)}m`
}

export function parseOr(value: string | null | undefined, fallback: number): number {
  const parsed = value ? Date.parse(value) : Number.NaN
  return Number.isFinite(parsed) ? parsed : fallback
}

/** 时间轴刻度：窗口内每个整点一个，返回 0–100 的位置。 */
export function timelineTicks(now: number, spanMs: number): TimelineTick[] {
  const hour = 3_600_000
  const first = Math.ceil((now + 1) / hour) * hour
  const ticks: TimelineTick[] = []
  for (let at = first; at <= now + spanMs; at += hour) {
    ticks.push({ pct: ((at - now) / spanMs) * 100, label: fmtHm(at) })
  }
  return ticks
}
