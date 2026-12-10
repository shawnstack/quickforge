// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotSummary } from '../../src/components/bots/bots-data'
import {
  BASE,
  cardTitled,
  dataMocks,
  loadWorkbenchComponents,
  makeBot,
  must,
  readWorkbenchFile,
  setupWorkbenchDomLifecycle,
} from './helpers/workbench-test-helpers'

const { WorkbenchAnalog } = await loadWorkbenchComponents()
const harness = setupWorkbenchDomLifecycle()

const analogSource = readWorkbenchFile('src/components/workbench/WorkbenchAnalog.tsx')
const pollMs = Number(/const POLL_MS = ([\d_]+)/.exec(analogSource)?.[1]?.replaceAll('_', ''))
if (!Number.isFinite(pollMs) || pollMs <= 0) throw new Error('POLL_MS not found in WorkbenchAnalog.tsx')

const errorNotams = () => Array.from(document.querySelectorAll<HTMLElement>('.qf-wb9__notice:not(.qf-wb9__notice--warn)'))

/** Red dot inside each error NOTAM bar signals an active alert in v9. */
const errorDots = () => errorNotams().map((notice) => must(notice.querySelector(':scope > i')))

/** Rows scoped to the recent arrivals card to avoid matching other right-column cards. */
const arrivalRows = (): HTMLElement[] => Array.from(cardTitled('wbArrivals').querySelectorAll<HTMLElement>('.qf-wb9__itemrow'))

describe('NOTAM 报警条：心跳关着的 bot 不把旧错误当报警', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('心跳开着：报警条出现、带红点', async () => {
    const bot = makeBot('LOUD-BOT', BASE + 3_600_000)
    bot.heartbeat!.lastError = 'Selected model is not configured in QuickForge.'
    dataMocks.fetchBots.mockResolvedValue([bot])
    await harness.mountTick(createElement(WorkbenchAnalog, { onClose: () => {} }))

    expect(errorNotams()).toHaveLength(1)
    expect(errorNotams()[0].textContent).toContain('Selected model is not configured')
    expect(errorDots()).toHaveLength(1)
  })

  it('心跳关着且带着旧错误：没有报警条', async () => {
    const bot = makeBot('QUIET-BOT', BASE + 3_600_000)
    bot.heartbeat!.enabled = false
    bot.heartbeat!.nextRunAt = null
    bot.heartbeat!.lastError = 'Selected model is not configured in QuickForge.'
    dataMocks.fetchBots.mockResolvedValue([bot])
    await harness.mountTick(createElement(WorkbenchAnalog, { onClose: () => {} }))

    expect(errorNotams()).toHaveLength(0)
    expect(errorDots()).toHaveLength(0)
    expect(document.body.textContent).not.toContain('Selected model is not configured')
  })

  it('enabled 字段缺失的旧记录仍按出错处理（与侧栏一致）', async () => {
    const bot = makeBot('LEGACY-BOT', BASE + 3_600_000)
    delete (bot.heartbeat as Partial<BotSummary['heartbeat']>).enabled
    bot.heartbeat!.lastError = 'boom'
    dataMocks.fetchBots.mockResolvedValue([bot])
    await harness.mountTick(createElement(WorkbenchAnalog, { onClose: () => {} }))

    expect(errorNotams()).toHaveLength(1)
  })

  it('同一个 bot 心跳关掉后，已经亮着的报警随下一次轮询消失', async () => {
    const bot = makeBot('FLIP-BOT', BASE + 3_600_000)
    bot.heartbeat!.lastError = 'Selected model is not configured in QuickForge.'
    dataMocks.fetchBots.mockResolvedValue([bot])
    await harness.mountTick(createElement(WorkbenchAnalog, { onClose: () => {} }))
    expect(errorNotams()).toHaveLength(1)

    dataMocks.fetchBots.mockResolvedValue([{ ...bot, heartbeat: { ...bot.heartbeat!, enabled: false, nextRunAt: null } }])
    await harness.nextPoll(pollMs)

    expect(errorNotams()).toHaveLength(0)
    expect(errorDots()).toHaveLength(0)
  })

  it('两个 bot 同时出错只消掉其中一个：另一个的报警不被吞', async () => {
    const a = makeBot('STAY-BOT', BASE + 3_600_000)
    a.heartbeat!.lastError = 'error-stay'
    const b = makeBot('GONE-BOT', BASE + 3_600_000)
    b.heartbeat!.lastError = 'error-gone'
    dataMocks.fetchBots.mockResolvedValue([a, b])
    await harness.mountTick(createElement(WorkbenchAnalog, { onClose: () => {} }))
    expect(errorNotams()).toHaveLength(2)

    dataMocks.fetchBots.mockResolvedValue([
      a,
      { ...b, heartbeat: { ...b.heartbeat!, enabled: false, nextRunAt: null } },
    ])
    await harness.nextPoll(pollMs)

    expect(errorNotams()).toHaveLength(1)
    expect(errorNotams()[0].textContent).toContain('STAY-BOT')
    expect(errorNotams()[0].textContent).toContain('error-stay')
    expect(errorDots()).toHaveLength(1)
  })

  it('心跳关着的 bot 从在忙回到空闲：不进「最近完成」的失败标记', async () => {
    const bot = makeBot('DONE-BOT', BASE + 3_600_000)
    bot.heartbeat!.enabled = false
    bot.heartbeat!.nextRunAt = null
    bot.heartbeat!.lastError = 'Selected model is not configured in QuickForge.'
    dataMocks.fetchBots.mockResolvedValue([{ ...bot, busy: true, status: 'running' }])
    await harness.mountTick(createElement(WorkbenchAnalog, { onClose: () => {} }))
    expect(arrivalRows()).toHaveLength(0)

    dataMocks.fetchBots.mockResolvedValue([{ ...bot, busy: false, status: 'idle' }])
    await harness.nextPoll(pollMs)

    expect(arrivalRows()).toHaveLength(1)
    expect(arrivalRows()[0].textContent).toContain('DONE-BOT')
    expect(arrivalRows()[0].querySelector('.qf-wb9__dot--err')).toBe(null)
  })

  it('心跳开着的 bot 完成一轮：旧错误仍记成失败', async () => {
    const bot = makeBot('FAIL-BOT', BASE + 3_600_000)
    bot.heartbeat!.lastError = 'still failing'
    dataMocks.fetchBots.mockResolvedValue([{ ...bot, busy: true, status: 'running' }])
    await harness.mountTick(createElement(WorkbenchAnalog, { onClose: () => {} }))

    dataMocks.fetchBots.mockResolvedValue([{ ...bot, busy: false, status: 'idle' }])
    await harness.nextPoll(pollMs)

    expect(arrivalRows()).toHaveLength(1)
    expect(arrivalRows()[0].querySelector('.qf-wb9__dot--err')).not.toBe(null)
  })
})
