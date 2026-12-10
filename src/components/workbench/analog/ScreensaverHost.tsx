import { useEffect, useRef, useState } from 'react'
import { fetchBots } from '@/components/bots/bots-data'
import { fetchScheduledTasks } from '@/components/scheduled-tasks/scheduled-tasks-data'
import { fetchTodayStats } from '@/lib/workbench-today-stats'
import { useUIStore } from '@/stores/ui-store'
import { WorkbenchScreensaver, type ScreensaverData } from '../WorkbenchScreensaver'
import { botChip, botHeartbeatError, isBusy, parseOr } from './workbench-analog-helpers'

/**
 * 屏保画面的全屏宿主：只负责喂数据，画面由 WorkbenchScreensaver 自己画。
 * 数据走工作台同源的端点（bot 心跳、定时任务、今日统计），屏保自己不发别的请求。
 * 取数序号与工作台同理：轮询自重叠或页面挂起后恢复时，旧响应一个 state 都不许写；
 * 单次取数失败保留上一帧画面，等待下一轮轮询再试。
 */
export function ScreensaverHost({ mode, onClose, pollMs, tickMs }: {
  mode: 'screensaver' | 'preview'
  onClose: () => void
  pollMs: number
  tickMs: number
}) {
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
        return
      }
    }
    const tick = window.setInterval(() => setData((prev) => (prev ? { ...prev, now: Date.now() } : prev)), tickMs)
    const poll = window.setInterval(() => void load(), pollMs)
    void load()
    return () => {
      alive = false
      window.clearInterval(tick)
      window.clearInterval(poll)
    }
  }, [pollMs, tickMs])

  if (!data) return null
  return <WorkbenchScreensaver settings={settings} data={data} mode={mode} onExit={onClose} />
}
