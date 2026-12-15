// @vitest-environment jsdom
import { act, createElement } from 'react'
import { describe, expect, it } from 'vitest'
import {
  BASE,
  analogRoot,
  dataMocks,
  flush,
  focusablesOf,
  loadWorkbenchComponents,
  makeBot,
  makeTask,
  must,
  screensaverSettings,
  setupWorkbenchDomLifecycle,
  standbyHint,
  uiStub,
} from './helpers/workbench-test-helpers'

const { WorkbenchAnalog, WorkbenchPortal } = await loadWorkbenchComponents()
const harness = setupWorkbenchDomLifecycle()

describe('工作台待机三态：渲染的都是同一张调度台，只改显示', () => {
  it('手动打开：没有待机标记也没有退出提示，顶栏与筛选可操作', async () => {
    await harness.mountLoaded(createElement(WorkbenchAnalog, { onClose: () => {} }))

    const dialog = analogRoot()
    expect(dialog.getAttribute('data-mode')).toBe(null)
    expect(dialog.getAttribute('data-drift')).toBe(null)
    expect(standbyHint()).toBe(null)
    expect(dialog.querySelector('.qf-wb9__flapclock')).not.toBeNull()
    expect(dialog.querySelector('.qf-wb9__runway')).not.toBeNull()
  })

  it('idle 待机：漂移标记、退出提示带着当前时长；操作区只是不可见而不是被卸载', async () => {
    dataMocks.fetchBots.mockResolvedValue([makeBot('STANDBY-BOT', BASE + 30 * 60_000)])
    await harness.mountLoaded(createElement(WorkbenchAnalog, { mode: 'idle', onClose: () => {} }))

    const dialog = analogRoot()
    expect(dialog.getAttribute('data-mode')).toBe('idle')
    expect(dialog.getAttribute('data-drift')).toBe('on')
    expect(standbyHint()).toContain('wbStandbyHint')
    expect(standbyHint()).toContain('"minutes":10')
    expect(dialog.querySelector('.qf-wb9__next')).not.toBeNull()
    expect(dialog.querySelector('.qf-wb9__timeline')).not.toBeNull()
    expect(dialog.querySelectorAll('.qf-wb9__row').length).toBeGreaterThan(0)
    expect(dialog.querySelectorAll('.qf-wb9__side .qf-wb9__card').length).toBe(4)
  })

  it('预览：同样带漂移标记，提示换成预览的退出方式', async () => {
    await harness.mountLoaded(createElement(WorkbenchAnalog, { mode: 'preview', onClose: () => {} }))

    const dialog = analogRoot()
    expect(dialog.getAttribute('data-mode')).toBe('preview')
    expect(dialog.getAttribute('data-drift')).toBe('on')
    expect(standbyHint()).toContain('ssPreviewExitHint')
    expect(standbyHint()).not.toContain('wbStandbyHint')
  })

  it('关掉防烧屏漂移：待机不再带漂移标记', async () => {
    uiStub.state.workbenchScreensaver = { enabled: true, idleMinutes: 10, drift: false, style: 'workbench' }
    await harness.mountLoaded(createElement(WorkbenchAnalog, { mode: 'idle', onClose: () => {} }))

    expect(analogRoot().getAttribute('data-mode')).toBe('idle')
    expect(analogRoot().getAttribute('data-drift')).toBe(null)
  })

  it('提示里的时长跟着设置走', async () => {
    uiStub.state.workbenchScreensaver = { enabled: true, idleMinutes: 25, drift: true, style: 'workbench' }
    await harness.mountLoaded(createElement(WorkbenchAnalog, { mode: 'idle', onClose: () => {} }))

    expect(standbyHint()).toContain('"minutes":25')
  })

  it('待机退出（卸载）后焦点回到进入前的元素', async () => {
    const outside = harness.getOutside()
    act(() => outside.focus())
    await harness.mountLoaded(createElement(WorkbenchAnalog, { mode: 'idle', onClose: () => {} }))
    const first = focusablesOf(analogRoot())[0]
    act(() => first.focus())
    expect(document.activeElement).toBe(first)

    harness.unmountNow()
    await flush(10)
    expect(document.activeElement).toBe(outside)
  })
})

describe('工作台 Portal：把 store 里的形态透传给工作台', () => {
  it.each([
    ['idle', 'idle'],
    ['preview', 'preview'],
    ['off', null],
  ] as const)('形态 %s → data-mode=%s', async (mode, expected) => {
    uiStub.state.workbenchScreensaverMode = mode
    await harness.mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))

    const dialog = must(document.body.querySelector('.qf-wb9'))
    expect(dialog.getAttribute('data-mode')).toBe(expected)
    expect(standbyHint() === null).toBe(expected === null)
  })

  it('没打开时不渲染任何东西', async () => {
    await harness.mountLoaded(createElement(WorkbenchPortal, { open: false, onClose: () => {} }))
    expect(document.querySelector('.qf-wb9')).toBe(null)
  })
})

describe('Portal 按待机画面分叉：工作台待机与经典屏保共存', () => {
  const screensaverRoot = (): HTMLElement | null => document.querySelector('.qf-ss.qf-ss--full')

  it('选了屏保：到点接管的是屏保画面，不是工作台', async () => {
    uiStub.state.workbenchScreensaver = screensaverSettings()
    uiStub.state.workbenchScreensaverMode = 'screensaver'
    await harness.mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))

    const rootEl = must(screensaverRoot())
    expect(rootEl.className).toContain('qf-ss--full')
    expect(rootEl.className).not.toContain('qf-ss--preview')
    expect(document.querySelector('.qf-wb9')).toBe(null)
  })

  it('选了屏保：全屏预览预览的也是屏保画面', async () => {
    uiStub.state.workbenchScreensaver = screensaverSettings()
    uiStub.state.workbenchScreensaverMode = 'preview'
    await harness.mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))

    const rootEl = must(screensaverRoot())
    expect(rootEl.className).toContain('qf-ss--preview')
    expect(document.querySelector('.qf-wb9')).toBe(null)
  })

  it('选了工作台（默认）：到点与预览都还是工作台，屏保画面不出现', async () => {
    uiStub.state.workbenchScreensaver = { enabled: true, idleMinutes: 10, drift: true, style: 'workbench' }
    uiStub.state.workbenchScreensaverMode = 'idle'
    await harness.mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))
    expect(document.querySelector('.qf-wb9')).not.toBeNull()
    expect(screensaverRoot()).toBe(null)

    harness.unmountNow()
    harness.remountRoot()
    uiStub.state.workbenchScreensaverMode = 'preview'
    await harness.mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))
    expect(must(document.querySelector('.qf-wb9')).getAttribute('data-mode')).toBe('preview')
    expect(screensaverRoot()).toBe(null)
  })

  it('屏保画面吃的是真实数据：bot 心跳与定时任务进「下一步」，在跑的进「在跑」卡', async () => {
    uiStub.state.workbenchScreensaver = screensaverSettings()
    uiStub.state.workbenchScreensaverMode = 'screensaver'
    const runningBot = makeBot('RUNNING-BOT', BASE + 2 * 3_600_000)
    runningBot.busy = true
    dataMocks.fetchBots.mockResolvedValue([makeBot('NEXT-BOT', BASE + 30 * 60_000), runningBot])
    dataMocks.fetchScheduledTasks.mockResolvedValue([makeTask('ACTIVE-TASK', 'enabled', BASE + 3_600_000)])
    await harness.mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))

    const cards = Array.from(document.querySelectorAll('.qf-ss__card'))
    const nextCard = must(cards.find((card) => card.getAttribute('aria-label') === 'ssNextUp'))
    expect(nextCard.textContent).toContain('NEXT-BOT')
    const runningCard = must(cards.find((card) => card.getAttribute('aria-label') === 'wbNow'))
    expect(runningCard.textContent).toContain('RUNNING-BOT')
  })

  it('屏保画面的外观跟设置走：主色写进 CSS 变量、关掉的卡片不渲染', async () => {
    uiStub.state.workbenchScreensaver = screensaverSettings({
      accent: '#e8a020', showSchedule: false, showRunning: true, showToday: false,
    })
    uiStub.state.workbenchScreensaverMode = 'screensaver'
    await harness.mountLoaded(createElement(WorkbenchPortal, { open: true, onClose: () => {} }))

    const rootEl = must(screensaverRoot())
    expect(rootEl.style.getPropertyValue('--qf-ss-accent')).toBe('#e8a020')
    const labels = Array.from(document.querySelectorAll('.qf-ss__card')).map((card) => card.getAttribute('aria-label'))
    expect(labels).toEqual(['wbNow'])
  })
})
