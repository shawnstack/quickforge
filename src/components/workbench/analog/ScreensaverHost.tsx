import { useEffect, useRef, useState } from 'react'
import { fetchBots, type BotSummary } from '@/components/bots/bots-data'
import { fetchScheduledTasks } from '@/components/scheduled-tasks/scheduled-tasks-data'
import type { ScheduledTask } from '@/components/scheduled-tasks/scheduled-tasks-types'
import { fetchTodayStats } from '@/lib/workbench-today-stats'
import { useUIStore } from '@/stores/ui-store'
import { WorkbenchScreensaver, type ScreensaverData } from '../WorkbenchScreensaver'
import { botChip, botHeartbeatError, isBusy, parseOr } from './workbench-analog-helpers'

function createInitialScreensaverData(): ScreensaverData {
  return {
    now: Date.now(),
    schedule: [],
    running: [],
    today: null,
    fleet: [],
    errors: 0,
  }
}

/**
 * 屏保画面的全屏宿主：只负责喂数据，画面由 WorkbenchScreensaver 自己画。
 * 数据走工作台同源的端点（bot 心跳、定时任务、今日统计），屏保自己不发别的请求。
 * 初始化即提供空数据让时钟覆盖层立即可见，避免取数中或接口失败时返回 null 造成隐形吞事件；
 * 取数序号防旧响应覆写，单接口失败保留对应部分的上一帧数据，等待下一轮轮询再试。
 */
export function ScreensaverHost({ mode, onClose, pollMs, tickMs }: {
  mode: 'screensaver' | 'preview'
  onClose: () => void
  pollMs: number
  tickMs: number
}) {
  const settings = useUIStore((s) => s.workbenchScreensaver)
  const [data, setData] = useState<ScreensaverData>(() => createInitialScreensaverData())
  const loadRequestRef = useRef(0)
  const lastBotsRef = useRef<BotSummary[]>([])
  const lastTasksRef = useRef<ScheduledTask[]>([])

  useEffect(() => {
    let alive = true
    const load = async () => {
      const requestId = ++loadRequestRef.current
      const now = Date.now()
      const [bots, tasks, today] = await Promise.all([
        fetchBots().catch(() => null),
        fetchScheduledTasks().catch(() => null),
        fetchTodayStats().catch(() => null),
      ])
      if (!alive || requestId !== loadRequestRef.current) return
      if (bots === null && tasks === null && today === null) return
      if (bots !== null) lastBotsRef.current = bots
      if (tasks !== null) lastTasksRef.current = tasks
      const activeBots = lastBotsRef.current
      const activeTasks = lastTasksRef.current
      const schedule: ScreensaverData['schedule'] = []
      for (const bot of activeBots) {
        const at = bot.heartbeat?.enabled && bot.heartbeat.nextRunAt ? Date.parse(bot.heartbeat.nextRunAt) : Number.NaN
        if (Number.isFinite(at)) schedule.push({ key: `bot:${bot.id}`, name: bot.name, at })
      }
      for (const task of activeTasks) {
        if (task.status === 'paused' || task.status === 'completed') continue
        const at = task.nextRunAt ? Date.parse(task.nextRunAt) : Number.NaN
        if (Number.isFinite(at)) schedule.push({ key: `task:${task.id}`, name: task.title, at })
      }
      schedule.sort((a, b) => a.at - b.at)
      setData((prev) => ({
        now: Date.now(),
        schedule,
        running: [
          ...activeBots.filter(isBusy).map((bot) => ({ key: `bot:${bot.id}`, name: bot.name, since: parseOr(bot.heartbeat?.lastWakeAt, now) })),
          ...activeTasks.filter((task) => task.status === 'running').map((task) => ({ key: `task:${task.id}`, name: task.title, since: parseOr(task.lastRunAt, now) })),
        ],
        today: today !== null ? today : prev.today,
        fleet: activeBots.map((bot) => ({ key: bot.id, name: bot.name, tone: botChip(bot).tone })),
        errors: activeBots.filter((bot) => botHeartbeatError(bot)).length,
      }))
    }
    const tick = window.setInterval(() => setData((prev) => ({ ...prev, now: Date.now() })), tickMs)
    const poll = window.setInterval(() => void load(), pollMs)
    void load()
    return () => {
      alive = false
      window.clearInterval(tick)
      window.clearInterval(poll)
    }
  }, [pollMs, tickMs])

  return <WorkbenchScreensaver settings={settings} data={data} mode={mode} onExit={onClose} />
}
