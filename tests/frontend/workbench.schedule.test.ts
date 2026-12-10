// @vitest-environment jsdom
import { act, createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  BASE,
  cardTitled,
  dataMocks,
  fireEventInput,
  iso,
  loadWorkbenchComponents,
  makeBot,
  makeTask,
  must,
  setupWorkbenchDomLifecycle,
} from './helpers/workbench-test-helpers'

const { WorkbenchAnalog } = await loadWorkbenchComponents()
const harness = setupWorkbenchDomLifecycle()

describe('待运行队列：只列真实 nextRunAt，暂停 / 完成的任务不进', () => {
  it('bot 心跳与定时任务合并按时间排序；暂停与已完成的任务被挡在外面', async () => {
    dataMocks.fetchBots.mockResolvedValue([makeBot('LATE-BOT', BASE + 2 * 3_600_000)])
    dataMocks.fetchScheduledTasks.mockResolvedValue([
      makeTask('PAUSED-TASK', 'paused', BASE + 30 * 60_000),
      makeTask('DONE-TASK', 'completed', BASE + 5 * 60_000),
      makeTask('ACTIVE-TASK', 'enabled', BASE + 3_600_000),
      makeTask('RUNNING-TASK', 'running', BASE + 40 * 60_000),
    ])
    await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    const rows = Array.from(document.querySelectorAll('button.qf-wb9__row')).map((row) => row.textContent ?? '')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toContain('RUNNING-TASK')
    expect(rows[1]).toContain('ACTIVE-TASK')
    expect(rows[2]).toContain('LATE-BOT')

    const next = must(document.querySelector('button.qf-wb9__row.qf-wb9__row--next'))
    expect(next.textContent).toContain('RUNNING-TASK')
    expect(document.body.textContent).not.toContain('PAUSED-TASK')
    expect(document.body.textContent).not.toContain('DONE-TASK')
  })
})

describe('v9 派生值的诚实边界', () => {
  it('「下一件」是队列里最早的一件，倒计时与它是同一件', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BASE })
    try {
      dataMocks.fetchBots.mockResolvedValue([makeBot('LATE-BOT', BASE + 2 * 3_600_000)])
      dataMocks.fetchScheduledTasks.mockResolvedValue([makeTask('SOON-TASK', 'enabled', BASE + 18 * 60_000 + 42_000)])
      await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

      const next = must(document.querySelector('.qf-wb9__next'))
      expect(next.textContent).toContain('SOON-TASK')
      expect(next.textContent).toContain('00:18:42')
      expect(next.textContent).toContain('wbUntilWake')
    } finally {
      vi.useRealTimers()
    }
  })

  it('有 bot 但没有排期时默认进最近工作，手动切回调度队列后「下一件」是空态：名字占位、倒计时占位、没有进度环，操作不可点', async () => {
    const idleBot = makeBot('IDLE-BOT', BASE + 3_600_000)
    idleBot.heartbeat!.enabled = false
    idleBot.heartbeat!.nextRunAt = null
    dataMocks.fetchBots.mockResolvedValue([idleBot])
    await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    expect(document.querySelector('.qf-wb9__col-main .qf-wb9__card__head h2')?.textContent).toBe('wbRecentWork')
    const scheduleBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('.qf-wb9__mode-switch button'))
      .find((b) => b.textContent?.includes('wbViewSchedule'))
    act(() => { must(scheduleBtn).click() })

    const next = must(document.querySelector('.qf-wb9__next'))
    expect(next.textContent).toContain('wbNoFlights')
    expect(next.textContent).toContain('--:--:--')
    expect(next.querySelector('svg')).toBe(null)
    expect(next.textContent).toContain('—')
    const buttons = Array.from(next.querySelectorAll<HTMLButtonElement>('button'))
    expect(buttons).toHaveLength(1)
    expect(buttons[0].disabled).toBe(true)
  })

  it('进度环：上次唤醒缺失就不画；有上次唤醒时按周期比例画', async () => {
    const noHistory = makeBot('NOHISTORY-BOT', BASE + 3_600_000)
    dataMocks.fetchBots.mockResolvedValue([noHistory])
    await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))
    expect(must(document.querySelector('.qf-wb9__next')).querySelector('svg')).toBe(null)
    harness.unmountNow()

    harness.remountRoot()
    vi.useFakeTimers({ toFake: ['Date'], now: BASE + 30 * 60_000 })
    try {
      const withHistory = makeBot('HISTORY-BOT', BASE + 2 * 3_600_000)
      withHistory.heartbeat!.lastWakeAt = iso(BASE)
      dataMocks.fetchBots.mockResolvedValue([withHistory])
      await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

      const next = must(document.querySelector('.qf-wb9__next'))
      expect(next.textContent).toContain('25%')
      const arc = must(next.querySelector<SVGCircleElement>('.qf-wb9__ring-arc'))
      const offset = Number(arc.getAttribute('stroke-dashoffset'))
      const circumference = Number(arc.getAttribute('stroke-dasharray'))
      expect(circumference).toBeGreaterThan(200)
      expect(offset / circumference).toBeCloseTo(0.75, 2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('进度环兜底：上次唤醒不早于下次唤醒（周期不成立）时同样不画', async () => {
    const odd = makeBot('ODD-BOT', BASE + 3_600_000)
    odd.heartbeat!.lastWakeAt = iso(BASE + 3_600_000)
    dataMocks.fetchBots.mockResolvedValue([odd])
    await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    expect(must(document.querySelector('.qf-wb9__next')).querySelector('svg')).toBe(null)
  })

  it('到点未唤醒：「下一件」标成已到点，倒计时带 + 号', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BASE + 5 * 60_000 })
    try {
      dataMocks.fetchBots.mockResolvedValue([makeBot('LATE-BOT', BASE)])
      await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

      const next = must(document.querySelector('.qf-wb9__next'))
      expect(next.className).toContain('qf-wb9__next--overdue')
      expect(next.textContent).toContain('+00:05:00')
      expect(next.textContent).toContain('wbOverdueBy')
      expect(next.textContent).not.toContain('wbUntilWake')
    } finally {
      vi.useRealTimers()
    }
  })

  it('时间轴只画 6 小时内的：7 小时后的那件在列表里但不在轴上；整点刻度按真实时刻', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BASE })
    try {
      dataMocks.fetchBots.mockResolvedValue([makeBot('SOON-BOT', BASE + 30 * 60_000), makeBot('FAR-BOT', BASE + 7 * 3_600_000)])
      await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

      const dots = Array.from(document.querySelectorAll('.qf-wb9__timeline__dot'))
      expect(dots).toHaveLength(1)
      expect(parseFloat(dots[0].style.left)).toBeCloseTo((30 / 360) * 100, 6)
      expect(document.querySelectorAll('button.qf-wb9__row')).toHaveLength(2)

      const tickLabels = Array.from(document.querySelectorAll('.qf-wb9__timeline__tick span')).map((el) => el.textContent)
      expect(tickLabels).toEqual(['10:00', '11:00', '12:00', '13:00', '14:00', '15:00'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('时间轴上的点标出下一件与运行中', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BASE })
    try {
      const running = makeBot('RUNNING-BOT', BASE + 20 * 60_000)
      running.busy = true
      dataMocks.fetchBots.mockResolvedValue([makeBot('NEXT-BOT', BASE + 10 * 60_000), running])
      await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

      const dots = Array.from(document.querySelectorAll('.qf-wb9__timeline__dot'))
      expect(dots.map((d) => d.className)).toEqual([
        'qf-wb9__timeline__dot qf-wb9__timeline__dot--next',
        'qf-wb9__timeline__dot qf-wb9__timeline__dot--running',
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('「此刻」：在跑的 bot、运行中的任务、运行中的普通会话都列出来，bot / 任务自己的会话不重复列', async () => {
    const runningBot = makeBot('RUNNING-BOT', BASE + 3_600_000)
    runningBot.busy = true
    dataMocks.fetchBots.mockResolvedValue([runningBot])
    dataMocks.fetchScheduledTasks.mockResolvedValue([makeTask('RUNNING-TASK', 'running', BASE + 3_600_000)])
    harness.setAgentsResponse({
      sessions: [
        { sessionId: 'sess-RUNNING-BOT', status: 'running', title: 'bot 自己的会话' },
        { sessionId: 'sess-user-1', status: 'running', title: '修登录态' },
        { sessionId: 'sess-user-2', status: 'idle', title: '已结束的会话' },
      ],
    })
    await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    const now = cardTitled('wbNow')
    const rows = Array.from(now.querySelectorAll('.qf-wb9__itemrow')).map((row) => row.textContent ?? '')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toContain('RUNNING-BOT')
    expect(rows[1]).toContain('RUNNING-TASK')
    expect(rows[2]).toContain('修登录态')
    expect(now.textContent).toContain('wbRunningCount {"count":3}')
    expect(now.textContent).not.toContain('bot 自己的会话')
    expect(now.textContent).not.toContain('已结束的会话')
  })

  it('没有在跑的：「此刻」是空态文案', async () => {
    await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    const now = cardTitled('wbNow')
    expect(now.textContent).toContain('wbNowEmpty')
    expect(now.textContent).toContain('wbRunningCount {"count":0}')
  })

  it('运行中的行：状态是流光文字，时间列不显示唤醒时刻，右侧是已跑时长', async () => {
    const running = makeBot('RUNNING-BOT', BASE + 3_600_000)
    running.busy = true
    running.heartbeat!.lastWakeAt = iso(BASE - 3 * 60_000)
    dataMocks.fetchBots.mockResolvedValue([running])
    vi.useFakeTimers({ toFake: ['Date'], now: BASE })
    try {
      await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

      const row = must(document.querySelector('button.qf-wb9__row'))
      expect(row.querySelector('.qf-wb9__row__time')?.textContent).toBe('—')
      expect(row.querySelector('.qf-wb9__running')?.textContent).toBe('wbRunning')
      expect(row.querySelector('.qf-wb9__row__eta')?.textContent).toBe('3m')
    } finally {
      vi.useRealTimers()
    }
  })

  it('「今天」：成功率今日没运行时退到累计口径并标明，有运行时用今日', async () => {
    dataMocks.fetchTodayStats.mockResolvedValue({ sessions: 4, tokens: 1_284_000, taskRuns: 0, taskSuccess: 0 })
    dataMocks.fetchOverallRunStats.mockResolvedValue({ runs: 10, success: 9 })
    await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))
    const all = cardTitled('wbToday')
    expect(all.textContent).toContain('1.3M')
    expect(all.textContent).toContain('90%')
    expect(all.textContent).toContain('wbaRateAll')
    expect(all.textContent).toContain('wbTodayTasks 9 / 10')
    harness.unmountNow()

    harness.remountRoot()
    dataMocks.fetchTodayStats.mockResolvedValue({ sessions: 4, tokens: 100, taskRuns: 4, taskSuccess: 3 })
    await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))
    const today = cardTitled('wbToday')
    expect(today.textContent).toContain('75%')
    expect(today.textContent).toContain('wbTodayTasksHint')
    expect(today.textContent).not.toContain('wbaRateAll')
  })

  it('筛选与搜索：只影响队列，不影响「下一件」、时间轴与「全部 bot」名单', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BASE })
    try {
      dataMocks.fetchBots.mockResolvedValue([makeBot('BOT-ONE', BASE + 10 * 60_000)])
      dataMocks.fetchScheduledTasks.mockResolvedValue([makeTask('TASK-ONE', 'enabled', BASE + 5 * 60_000)])
      await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))
      const queue = (): HTMLElement[] => Array.from(document.querySelectorAll('button.qf-wb9__row'))
      expect(queue()).toHaveLength(2)

      const segButton = (key: string) => must(
        Array.from(document.querySelectorAll<HTMLButtonElement>('.qf-wb9__seg button')).find((button) => button.textContent?.startsWith(key)),
      )
      const taskFilter = segButton('wbFilterTasks')
      act(() => taskFilter.click())
      expect(taskFilter.getAttribute('aria-pressed')).toBe('true')
      expect(queue()).toHaveLength(1)
      expect(queue()[0].textContent).toContain('TASK-ONE')
      expect(must(document.querySelector('.qf-wb9__next')).textContent).toContain('TASK-ONE')
      expect(document.querySelectorAll('.qf-wb9__timeline__dot')).toHaveLength(2)
      expect(cardTitled('wbFleet').textContent).toContain('BOT-ONE')

      const search = must(document.querySelector<HTMLInputElement>('.qf-wb9__search input'))
      act(() => {
        search.focus()
        fireEventInput(search, 'no-such-thing')
      })
      expect(document.querySelector('.qf-wb9__queue .qf-wb9__empty')?.textContent).toBe('wbNoFlights')

      const clear = must(document.querySelector<HTMLButtonElement>('.qf-wb9__search__clear'))
      act(() => clear.click())
      expect(queue()).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
