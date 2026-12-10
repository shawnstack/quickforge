// @vitest-environment jsdom
import { act, createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  BASE,
  cardTitled,
  dataMocks,
  loadWorkbenchComponents,
  makeBot,
  makeProject,
  makeSession,
  makeTask,
  must,
  projectStub,
  setupWorkbenchDomLifecycle,
  uiStub,
} from './helpers/workbench-test-helpers'

const { WorkbenchAnalog } = await loadWorkbenchComponents()
const harness = setupWorkbenchDomLifecycle()

describe('v10 自适应工作台：无 bot 场景与双视图切换', () => {
  it('0 bot、0 任务、0 会话：切到最近工作就绪引导，隐藏空 bot 卡，显示自动化轻入口并可触发动作', async () => {
    const onClose = vi.fn()
    await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose }))

    expect(document.querySelector('.qf-wb9__col-main .qf-wb9__card__head h2')?.textContent).toBe('wbRecentWork')
    expect(document.querySelector('.qf-wb9__mode-switch')).toBe(null)
    const next = must(document.querySelector('.qf-wb9__next'))
    expect(next.className).toContain('qf-wb9__next--ready')
    expect(next.textContent).toContain('wbReadyTitle')

    const headings = Array.from(document.querySelectorAll('.qf-wb9__card__head h2')).map((h) => h.textContent)
    expect(headings).not.toContain('wbFleet')

    const todayCard = cardTitled('wbToday')
    expect(todayCard.textContent).toContain('wbTodayActiveProjects')

    const newChatBtn = Array.from(next.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.includes('wbNewChat'))
    act(() => { must(newChatBtn).click() })
    expect(uiStub.state.requestWorkbenchNewChat).toHaveBeenCalledWith(undefined)
    expect(onClose).toHaveBeenCalledTimes(1)

    const selectProjBtn = Array.from(next.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.includes('wbSelectProject'))
    act(() => { must(selectProjBtn).click() })
    expect(projectStub.state.setProjectPickerOpen).toHaveBeenCalledWith(true)
    expect(onClose).toHaveBeenCalledTimes(2)

    const nudge = must(document.querySelector('.qf-wb9__nudge'))
    expect(nudge.textContent).toContain('wbAutoNudgeTitle')
    const nudgeBtns = Array.from(nudge.querySelectorAll<HTMLButtonElement>('button'))
    act(() => { nudgeBtns[0].click() })
    expect(uiStub.state.setSettingsInitialTab).toHaveBeenCalledWith('scheduledTasks')
    expect(uiStub.state.setSettingsDialogOpen).toHaveBeenCalledWith(true)
    act(() => { nudgeBtns[1].click() })
    expect(uiStub.state.requestWorkbenchNewBot).toHaveBeenCalledTimes(1)
  })

  it('0 bot 有最近会话与项目：默认展示继续上次、今日节奏轴、活跃项目筛选、项目占比条、中断提示与会话抽屉', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: BASE + 3 * 3_600_000 })
    try {
      const onClose = vi.fn()
      const nowMs = BASE + 3 * 3_600_000
      const projA = makeProject({ id: 'proj-a', name: 'quick-forge', path: 'D:/quickforge', lastOpenedAt: nowMs - 1_000 })
      const projB = makeProject({ id: 'proj-b', name: 'docs-site', path: 'D:/docs', lastOpenedAt: nowMs - 2_000 })
      const s1 = makeSession({
        id: 'sess-1',
        title: '重构工作台视图',
        projectId: 'proj-a',
        lastModified: nowMs - 10 * 60_000,
        pinnedAt: nowMs - 20 * 60_000,
        totalTokens: 800,
        inputTokens: 500,
        outputTokens: 300,
      })
      const s2 = makeSession({
        id: 'sess-2',
        title: '同步文档索引',
        projectId: 'proj-b',
        lastModified: nowMs - 90 * 60_000,
        taskStatus: 'error',
        totalTokens: 200,
        inputTokens: 120,
        outputTokens: 80,
      })
      dataMocks.fetchWorkbenchProjects.mockResolvedValue([projA, projB])
      dataMocks.fetchRecentSessions.mockResolvedValue([s1, s2])
      dataMocks.fetchTodayStats.mockResolvedValue({ sessions: 2, tokens: 1000, taskRuns: 0, taskSuccess: 0 })

      await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose }))

      const next = must(document.querySelector('.qf-wb9__next'))
      expect(next.textContent).toContain('wbResumeLast')
      expect(next.textContent).toContain('重构工作台视图')

      const dots = document.querySelectorAll('.qf-wb9__timeline__dot--btn')
      expect(dots).toHaveLength(2)

      const notices = document.querySelectorAll('.qf-wb9__notice')
      expect(notices).toHaveLength(1)
      expect(notices[0].textContent).toContain('同步文档索引')

      const todayCard = cardTitled('wbToday')
      expect(todayCard.querySelector('.qf-wb9__mix')).not.toBe(null)
      expect(todayCard.textContent).toContain('quick-forge 80%')

      const projCard = cardTitled('wbActiveProjects')
      const projRows = Array.from(projCard.querySelectorAll<HTMLElement>('.qf-wb9__projrow'))
      expect(projRows).toHaveLength(2)

      const projNewBtn = must(projRows[0].querySelector<HTMLButtonElement>('.qf-wb9__minibtn'))
      act(() => { projNewBtn.click() })
      expect(uiStub.state.requestWorkbenchNewChat).toHaveBeenCalledWith('proj-a')

      act(() => { must(projRows[1].querySelector<HTMLButtonElement>('.qf-wb9__projrow__main')).click() })
      expect(document.querySelector('.qf-wb9__chip')?.textContent).toContain('docs-site')
      const filteredRows = Array.from(document.querySelectorAll('button.qf-wb9__row'))
      expect(filteredRows).toHaveLength(1)
      expect(filteredRows[0].textContent).toContain('同步文档索引')

      act(() => { must(document.querySelector<HTMLButtonElement>('.qf-wb9__chip button')).click() })
      expect(document.querySelector('.qf-wb9__chip')).toBe(null)
      expect(document.querySelectorAll('button.qf-wb9__row')).toHaveLength(2)

      const firstRow = must(document.querySelector<HTMLButtonElement>('button.qf-wb9__row'))
      act(() => { firstRow.click() })
      const drawer = must(document.querySelector('.qf-wb9__drawer.qf-wb9__is-on'))
      expect(drawer.textContent).toContain('重构工作台视图')
      expect(drawer.textContent).toContain('quick-forge')

      const pinBtn = Array.from(drawer.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === 'wbUnpinSession')
      await act(async () => {
        must(pinBtn).click()
        await Promise.resolve()
      })
      expect(dataMocks.toggleWorkbenchSessionPin).toHaveBeenCalledWith('sess-1')

      const folderBtn = Array.from(drawer.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === 'wbOpenFolder')
      await act(async () => {
        must(folderBtn).click()
        await Promise.resolve()
      })
      expect(dataMocks.openWorkbenchProjectFolder).toHaveBeenCalledWith('proj-a')

      const openBtn = Array.from(drawer.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === 'wbOpenChat')
      act(() => { must(openBtn).click() })
      expect(uiStub.state.requestOpenSession).toHaveBeenCalledWith('sess-1', { skipMetadataPrecheck: true })
    } finally {
      vi.useRealTimers()
    }
  })

  it('0 bot 且有运行中的普通会话：焦点卡升级为正在进行并带脉冲环', async () => {
    const sRun = makeSession({ id: 'sess-live', title: '正在生成脚本', lastModified: BASE })
    const sIdle = makeSession({ id: 'sess-idle', title: '较晚的空闲会话', lastModified: BASE + 60_000 })
    dataMocks.fetchRecentSessions.mockResolvedValue([sIdle, sRun])
    harness.setAgentsResponse({ sessions: [{ sessionId: 'sess-live', title: '正在生成脚本', status: 'running' }] })

    await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    const next = must(document.querySelector('.qf-wb9__next'))
    expect(next.textContent).toContain('wbInProgress')
    expect(next.textContent).toContain('正在生成脚本')
    expect(next.querySelector('.qf-wb9__ring-pulse')).not.toBe(null)
  })

  it('有 bot 时默认保持调度视图并提供双视图切换；切到最近对话排除 bot 内部会话，点活跃项目自动切过去并筛选', async () => {
    const bot = makeBot('OPS-BOT', BASE + 3_600_000)
    const proj = makeProject({ id: 'proj-main', name: 'MainRepo', path: 'D:/main' })
    const botInternal = makeSession({ id: bot.sessionId, title: 'BOT内部会话', projectId: 'proj-main', lastModified: BASE + 10_000 })
    const userChat = makeSession({ id: 'user-chat-1', title: '用户排查对话', projectId: 'proj-main', lastModified: BASE })
    dataMocks.fetchBots.mockResolvedValue([bot])
    dataMocks.fetchWorkbenchProjects.mockResolvedValue([proj])
    dataMocks.fetchRecentSessions.mockResolvedValue([botInternal, userChat])

    await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    expect(document.querySelector('.qf-wb9__col-main .qf-wb9__card__head h2')?.textContent).toBe('wbDepartures')
    const modeSwitch = must(document.querySelector('.qf-wb9__mode-switch'))
    expect(modeSwitch.textContent).toContain('wbViewSchedule')
    expect(modeSwitch.textContent).toContain('wbViewSessions')
    expect(document.querySelector('.qf-wb9__nudge')).toBe(null)
    expect(cardTitled('wbFleet').textContent).toContain('OPS-BOT')

    const projBtn = must(cardTitled('wbActiveProjects').querySelector<HTMLButtonElement>('.qf-wb9__projrow__main'))
    act(() => { projBtn.click() })

    expect(document.querySelector('.qf-wb9__col-main .qf-wb9__card__head h2')?.textContent).toBe('wbRecentWork')
    expect(document.querySelector('.qf-wb9__chip')?.textContent).toContain('MainRepo')
    const rows = Array.from(document.querySelectorAll('button.qf-wb9__row')).map((r) => r.textContent ?? '')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toContain('用户排查对话')
    expect(rows[0]).not.toContain('BOT内部会话')
  })

  it('有 bot 但心跳关闭且无待运行任务时默认进入最近工作视图，仍保留双视图切换与全部 bot 卡', async () => {
    const idleBot = makeBot('SLEEP-BOT', BASE + 3_600_000)
    idleBot.heartbeat!.enabled = false
    idleBot.heartbeat!.nextRunAt = null
    const pausedTask = makeTask('PAUSED-JOB', 'paused', BASE + 1_800_000)
    const userChat = makeSession({ id: 'chat-only', title: '日常需求排查', lastModified: BASE })
    dataMocks.fetchBots.mockResolvedValue([idleBot])
    dataMocks.fetchScheduledTasks.mockResolvedValue([pausedTask])
    dataMocks.fetchRecentSessions.mockResolvedValue([userChat])

    await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    expect(document.querySelector('.qf-wb9__col-main .qf-wb9__card__head h2')?.textContent).toBe('wbRecentWork')
    expect(must(document.querySelector('.qf-wb9__next')).textContent).toContain('日常需求排查')
    expect(cardTitled('wbFleet').textContent).toContain('SLEEP-BOT')
    expect(cardTitled('wbToday').textContent).toContain('wbTodayActiveProjects')
    expect(document.querySelector('.qf-wb9__nudge')).toBe(null)

    const modeSwitch = must(document.querySelector('.qf-wb9__mode-switch'))
    const scheduleBtn = Array.from(modeSwitch.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent?.includes('wbViewSchedule'))
    const sessionsBtn = Array.from(modeSwitch.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.textContent?.includes('wbViewSessions'))
    expect(must(sessionsBtn).getAttribute('aria-pressed')).toBe('true')

    act(() => { must(scheduleBtn).click() })
    expect(document.querySelector('.qf-wb9__col-main .qf-wb9__card__head h2')?.textContent).toBe('wbDepartures')
    expect(must(scheduleBtn).getAttribute('aria-pressed')).toBe('true')
  })
})
