// @vitest-environment jsdom
import { act, createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { deferred } from './helpers/hook-lifecycle'
import {
  BASE,
  analogRoot,
  dataMocks,
  flush,
  loadWorkbenchComponents,
  makeBot,
  must,
  screensaverSettings,
  setupWorkbenchDomLifecycle,
  uiStub,
} from './helpers/workbench-test-helpers'
const { WorkbenchAnalog, WorkbenchPortal } = await loadWorkbenchComponents()
const { renderWorkbenchDrawer } = await import('@/components/workbench/analog/render-drawer')
const harness = setupWorkbenchDomLifecycle()

describe('D-15 ScreensaverHost 首屏取数中与失败兜底', () => {
  it('取数 Promise.all 尚未返回时即刻渲染屏保时钟与覆盖层，不返回 null', async () => {
    uiStub.state.workbenchScreensaver = screensaverSettings()
    uiStub.state.workbenchScreensaverMode = 'screensaver'
    const pendingBots = deferred<ReturnType<typeof makeBot>[]>()
    const pendingToday = deferred<{ sessions: number; tokens: number; taskRuns: number; taskSuccess: number }>()
    dataMocks.fetchBots.mockReturnValue(pendingBots.promise)
    dataMocks.fetchTodayStats.mockReturnValue(pendingToday.promise)

    await harness.mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))

    const rootEl = document.querySelector('.qf-ss.qf-ss--full')
    expect(rootEl).not.toBeNull()
    expect(rootEl?.querySelector('.qf-ss__clock')).not.toBeNull()

    pendingBots.resolve([makeBot('NEXT-BOT', BASE + 30 * 60_000)])
    pendingToday.resolve({ sessions: 5, tokens: 1200, taskRuns: 2, taskSuccess: 2 })
    await flush(20)

    const nextCard = must(
      Array.from(document.querySelectorAll('.qf-ss__card')).find((card) => card.getAttribute('aria-label') === 'ssNextUp'),
    )
    expect(nextCard.textContent).toContain('NEXT-BOT')
  })

  it('全部接口失败或单接口失败时仍保留时钟覆盖层，不返回 null', async () => {
    uiStub.state.workbenchScreensaver = screensaverSettings()
    uiStub.state.workbenchScreensaverMode = 'preview'
    dataMocks.fetchBots.mockRejectedValue(new Error('bots down'))
    dataMocks.fetchScheduledTasks.mockRejectedValue(new Error('tasks down'))
    dataMocks.fetchTodayStats.mockRejectedValue(new Error('today down'))

    await harness.mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))

    const rootEl = document.querySelector('.qf-ss.qf-ss--full')
    expect(rootEl).not.toBeNull()
    expect(rootEl?.querySelector('.qf-ss__clock')).not.toBeNull()

    harness.unmountNow()
    harness.remountRoot()
    dataMocks.fetchBots.mockResolvedValue([makeBot('PARTIAL-BOT', BASE + 20 * 60_000)])
    dataMocks.fetchScheduledTasks.mockResolvedValue([])
    dataMocks.fetchTodayStats.mockRejectedValue(new Error('today down'))

    await harness.mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))

    const partialRoot = must(document.querySelector('.qf-ss.qf-ss--full'))
    expect(partialRoot.querySelector('.qf-ss__clock')).not.toBeNull()
    expect(partialRoot.textContent).toContain('PARTIAL-BOT')
  })
})

describe('D-17 WorkbenchAnalog 抽屉竞态与无 sessionId 终态', () => {
  function clickBotRow(name: string) {
    const row = Array.from(analogRoot().querySelectorAll<HTMLButtonElement>('.qf-wb9__itemrow')).find(
      (el) => el.textContent?.includes(name),
    )
    if (!row) throw new Error(`bot row not found: ${name}`)
    act(() => { row.click() })
  }

  function drawerSectionText(headingKey: 'wbMemory' | 'wbGoal'): string {
    const sections = Array.from(analogRoot().querySelectorAll('.qf-wb9__drawer .qf-wb9__sect'))
    const section = sections.find((el) => el.querySelector('h4')?.textContent === headingKey)
    if (!section) throw new Error(`drawer section not found: ${headingKey}`)
    return section.querySelector('p')?.textContent ?? ''
  }

  it('先开 Bot A 再切 Bot B：Bot A 晚到的 memory 与 goal 响应不得覆写 Bot B 抽屉，且旧请求被取消', async () => {
    const botA = makeBot('ALPHA', BASE + 30 * 60_000)
    const botB = makeBot('BETA', BASE + 60 * 60_000)
    dataMocks.fetchBots.mockResolvedValue([botA, botB])

    const memA = deferred<Response>()
    const goalA = deferred<Response>()
    const memB = deferred<Response>()
    const goalB = deferred<Response>()
    let goalASignal: AbortSignal | undefined

    vi.stubGlobal('fetch', vi.fn((input: string | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/agents') {
        return Promise.resolve(new Response(JSON.stringify({ sessions: [] }), { status: 200 }))
      }
      if (url === `/api/bots/${encodeURIComponent(botA.id)}/memory`) return memA.promise
      if (url === `/api/bots/${encodeURIComponent(botB.id)}/memory`) return memB.promise
      if (url === `/api/agents/${encodeURIComponent(botA.sessionId!)}/status`) {
        goalASignal = init?.signal ?? undefined
        return goalA.promise
      }
      if (url === `/api/agents/${encodeURIComponent(botB.sessionId!)}/status`) return goalB.promise
      return Promise.resolve(new Response('{}', { status: 200 }))
    }))

    await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    clickBotRow('ALPHA')
    clickBotRow('BETA')

    memB.resolve(new Response(JSON.stringify({ content: 'BETA_MEMORY', file: 'MEMORY.md' }), { status: 200 }))
    goalB.resolve(new Response(JSON.stringify({ goal: { objective: 'BETA_GOAL', status: 'active' } }), { status: 200 }))
    await flush(20)

    expect(drawerSectionText('wbMemory')).toBe('BETA_MEMORY')
    expect(drawerSectionText('wbGoal')).toBe('BETA_GOAL')

    memA.resolve(new Response(JSON.stringify({ content: 'STALE_ALPHA_MEMORY', file: 'MEMORY.md' }), { status: 200 }))
    goalA.resolve(new Response(JSON.stringify({ goal: { objective: 'STALE_ALPHA_GOAL', status: 'active' } }), { status: 200 }))
    await flush(20)

    expect(drawerSectionText('wbMemory')).toBe('BETA_MEMORY')
    expect(drawerSectionText('wbGoal')).toBe('BETA_GOAL')
    expect(goalASignal?.aborted).toBe(true)
  })

  it('Bot 无 sessionId 时抽屉目标区立即进入无目标终态，不得永久停在加载中', async () => {
    const freshBot = makeBot('NO-SESSION', BASE + 30 * 60_000)
    freshBot.sessionId = null
    freshBot.heartbeat.lastSessionId = null
    dataMocks.fetchBots.mockResolvedValue([freshBot])

    vi.stubGlobal('fetch', vi.fn((input: string | URL) => {
      const url = String(input)
      if (url === '/api/agents') {
        return Promise.resolve(new Response(JSON.stringify({ sessions: [] }), { status: 200 }))
      }
      if (url === `/api/bots/${encodeURIComponent(freshBot.id)}/memory`) {
        return Promise.resolve(new Response(JSON.stringify({ content: 'hello', file: 'MEMORY.md' }), { status: 200 }))
      }
      return Promise.resolve(new Response('{}', { status: 200 }))
    }))

    await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    clickBotRow('NO-SESSION')
    await flush(20)

    expect(drawerSectionText('wbMemory')).toBe('hello')
    expect(drawerSectionText('wbGoal')).toBe('wbGoalNone')
    expect(drawerSectionText('wbGoal')).not.toBe('wbLoading')
  })

  it('renderWorkbenchDrawer 校对记忆与目标的归属 ID，避免跨 Bot 瞬时串台', async () => {
    const botB = makeBot('GUARD-B', BASE + 30 * 60_000)
    const element = renderWorkbenchDrawer({
      drawer: { kind: 'bot', id: botB.id },
      drawerRef: { current: null },
      drawerCloseRef: { current: null },
      drawerBot: botB,
      drawerTask: null,
      drawerSession: null,
      now: BASE,
      intervalOptions: [60],
      inbox: '',
      memory: { botId: 'bot-OTHER', content: 'OTHER_MEMORY' },
      goal: { botId: 'bot-OTHER', sessionId: 'sess-OTHER', objective: 'OTHER_GOAL', status: 'active' },
      actionBusy: false,
      entering: false,
      runningSessionIds: new Set(),
      projectById: new Map(),
      sessionScopeName: () => '',
      sessionTimeLabel: () => '',
      onCloseDrawer: () => {},
      onSetInbox: () => {},
      onPatchBot: () => {},
      onFeedBot: () => {},
      onWakeBot: () => {},
      onEnterBotSession: () => {},
      onOpenBotFolder: () => {},
      onOpenTaskSession: () => {},
      onOpenChatSession: () => {},
      onTogglePin: () => {},
      onOpenProjectFolder: () => {},
    })

    await harness.mountLoaded(element)
    const sections = Array.from(document.querySelectorAll('.qf-wb9__drawer .qf-wb9__sect'))
    const memText = sections.find((el) => el.querySelector('h4')?.textContent === 'wbMemory')?.querySelector('p')?.textContent
    const goalText = sections.find((el) => el.querySelector('h4')?.textContent === 'wbGoal')?.querySelector('p')?.textContent

    expect(memText).toBe('wbLoading')
    expect(goalText).toBe('wbLoading')
  })
})
