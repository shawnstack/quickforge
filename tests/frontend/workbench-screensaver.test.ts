import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { HookLifecycle, flushPromises } from './helpers/hook-lifecycle'

const storage = vi.hoisted(() => ({
  get: vi.fn<() => Promise<unknown>>(),
  set: vi.fn(async () => {}),
}))

const store = vi.hoisted(() => {
  type Mode = 'off' | 'idle' | 'preview' | 'screensaver'
  type Settings = { enabled: boolean; idleMinutes: number; drift: boolean; style: 'workbench' | 'screensaver' }
  const state = {
    workbenchScreensaver: { enabled: true, idleMinutes: 10, drift: true, style: 'workbench' } as Settings,
    workbenchScreensaverMode: 'off' as Mode,
    workbenchOpen: false,
    setWorkbenchOpen: vi.fn<(open: boolean) => void>(),
    setWorkbenchScreensaver: vi.fn<(value: Settings) => void>(),
    enterWorkbenchScreensaver: vi.fn<(mode: Exclude<Mode, 'off'>) => void>(),
    wakeWorkbenchScreensaver: vi.fn<() => void>(),
  }
  state.setWorkbenchOpen.mockImplementation((open) => {
    state.workbenchOpen = open
    if (!open) state.workbenchScreensaverMode = 'off'
  })
  state.setWorkbenchScreensaver.mockImplementation((value) => { state.workbenchScreensaver = value })
  state.enterWorkbenchScreensaver.mockImplementation((mode) => {
    state.workbenchOpen = true
    state.workbenchScreensaverMode = mode
  })
  state.wakeWorkbenchScreensaver.mockImplementation(() => {
    if (state.workbenchScreensaverMode === 'idle') state.workbenchScreensaverMode = 'off'
  })
  return state
})

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...(await import('./helpers/hook-lifecycle')).hookRuntime,
}))
vi.mock('@/storage', () => ({ getAppStorage: () => ({ settings: storage }) }))
vi.mock('@/stores/ui-store', () => ({
  useUIStore: Object.assign((selector: (state: typeof store) => unknown) => selector(store), { getState: () => store }),
}))

import {
  DEFAULT_WORKBENCH_SCREENSAVER,
  SCREENSAVER_ACCENTS,
  SCREENSAVER_CLOCK_RANGE,
  SCREENSAVER_IDLE_RANGE,
  SCREENSAVER_PERCENT_RANGE,
  normalizeWorkbenchScreensaver,
  randomizeScreensaverAppearance,
  screensaverDue,
  screensaverIdleMs,
  type WorkbenchScreensaverSettings,
} from '@/lib/workbench-screensaver-settings'
import { useWorkbenchScreensaver } from '@/hooks/useWorkbenchScreensaver'

const appSource = readFileSync(new URL('../../src/App.tsx', import.meta.url), 'utf8')
const i18nSource = readFileSync(new URL('../../src/lib/i18n.ts', import.meta.url), 'utf8')

describe('工作台待机：idle 阈值', () => {
  it('默认开启、10 分钟、画面是工作台（老用户升级无感知）；纯判定只在启用、未开工作台且 idle 达标时触发', () => {
    expect(DEFAULT_WORKBENCH_SCREENSAVER).toEqual({
      enabled: true,
      idleMinutes: 10,
      style: 'workbench',
      drift: true,
      accent: SCREENSAVER_ACCENTS[0],
      motion: 55,
      glow: 62,
      density: 55,
      clockScale: 100,
      showSchedule: true,
      showRunning: true,
      showToday: true,
    })
    const idle = screensaverIdleMs(10)
    expect(idle).toBe(10 * 60 * 1000)
    const now = 1_000_000_000
    expect(screensaverDue(now - idle, now, true, false, 10)).toBe(true)
    expect(screensaverDue(now - idle + 1, now, true, false, 10)).toBe(false)
    expect(screensaverDue(now - idle, now, false, false, 10)).toBe(false)
    expect(screensaverDue(now - idle, now, true, true, 10)).toBe(false)
  })

  it('阈值跟着配置走，越界值被夹回量程而不是变成 0 或 Infinity', () => {
    const now = 5_000_000
    expect(screensaverDue(now - 60_000, now, true, false, 1)).toBe(true)
    expect(screensaverDue(now - 60_000, now, true, false, 2)).toBe(false)
    expect(screensaverIdleMs(0)).toBe(SCREENSAVER_IDLE_RANGE.min * 60_000)
    expect(screensaverIdleMs(9999)).toBe(SCREENSAVER_IDLE_RANGE.max * 60_000)
    expect(screensaverIdleMs(Number.NaN)).toBe(DEFAULT_WORKBENCH_SCREENSAVER.idleMinutes * 60_000)
  })

  it('normalize 兼容最早的 boolean 开关，并逐项夹紧与回退', () => {
    expect(normalizeWorkbenchScreensaver(true)).toEqual({ ...DEFAULT_WORKBENCH_SCREENSAVER, enabled: true })
    expect(normalizeWorkbenchScreensaver(false).enabled).toBe(false)
    expect(normalizeWorkbenchScreensaver(null)).toEqual(DEFAULT_WORKBENCH_SCREENSAVER)
    expect(normalizeWorkbenchScreensaver({ enabled: false, idleMinutes: 900, drift: 'yes' })).toEqual({
      ...DEFAULT_WORKBENCH_SCREENSAVER,
      enabled: false,
      idleMinutes: SCREENSAVER_IDLE_RANGE.max,
    })
    expect(normalizeWorkbenchScreensaver({ idleMinutes: -4, drift: false })).toEqual({
      ...DEFAULT_WORKBENCH_SCREENSAVER,
      idleMinutes: SCREENSAVER_IDLE_RANGE.min,
      drift: false,
    })
  })

  it('屏保画面的外观参数读到即保留：切到屏保就要能用，不能因为当前选的是工作台而被清掉', () => {
    const legacy = {
      enabled: true, idleMinutes: 15, drift: false, style: 'screensaver', accent: '#6cb6ff',
      motion: 20, glow: 90, density: 35, clockScale: 130, showSchedule: false, showRunning: true, showToday: false,
    }
    expect(normalizeWorkbenchScreensaver(legacy)).toEqual(legacy)

    const asWorkbench = normalizeWorkbenchScreensaver({ ...legacy, style: 'workbench' })
    expect(asWorkbench).toMatchObject({ style: 'workbench', accent: '#6cb6ff', clockScale: 130, showSchedule: false })
  })

  it('外观参数非法时逐项回退默认：主色不在候选内、数值越界、开关不是布尔', () => {
    const normalized = normalizeWorkbenchScreensaver({
      accent: '#ff00ff', motion: 999, glow: -3, density: 'abc', clockScale: Number.NaN, showSchedule: 'yes',
    })
    expect(normalized).toMatchObject({
      accent: SCREENSAVER_ACCENTS[0],
      motion: SCREENSAVER_PERCENT_RANGE.max,
      glow: SCREENSAVER_PERCENT_RANGE.min,
      density: DEFAULT_WORKBENCH_SCREENSAVER.density,
      clockScale: DEFAULT_WORKBENCH_SCREENSAVER.clockScale,
      showSchedule: DEFAULT_WORKBENCH_SCREENSAVER.showSchedule,
    })
    expect(normalizeWorkbenchScreensaver({ accent: '#6CB6FF' }).accent).toBe('#6cb6ff')
  })

  it('待机画面：认 screensaver，其它任何值（含旧配置里没有这一项）都回退到工作台', () => {
    expect(normalizeWorkbenchScreensaver({ style: 'screensaver' }).style).toBe('screensaver')
    for (const bad of [undefined, null, 'tower', 'SAVER', 1, true]) {
      expect(normalizeWorkbenchScreensaver({ style: bad }).style, String(bad)).toBe('workbench')
    }
    expect(normalizeWorkbenchScreensaver({ enabled: true, idleMinutes: 15, drift: false }).style).toBe('workbench')
  })

  it('随机外观只动屏保的外观：开关、时长、画面选择与信息卡开关都不变', () => {
    const before: WorkbenchScreensaverSettings = {
      ...DEFAULT_WORKBENCH_SCREENSAVER,
      enabled: false, idleMinutes: 33, style: 'workbench', accent: SCREENSAVER_ACCENTS[2],
      showSchedule: false, showRunning: false, showToday: false,
    }
    for (let i = 0; i < 40; i++) {
      const after = randomizeScreensaverAppearance(before)
      expect(after).toMatchObject({
        enabled: false, idleMinutes: 33, style: 'workbench',
        showSchedule: false, showRunning: false, showToday: false,
      })
      expect(after.accent).not.toBe(before.accent)
      expect(SCREENSAVER_ACCENTS).toContain(after.accent)
      expect(after.motion).toBeGreaterThanOrEqual(25)
      expect(after.motion).toBeLessThanOrEqual(90)
      expect(after.clockScale).toBeGreaterThanOrEqual(SCREENSAVER_CLOCK_RANGE.min)
      expect(after.clockScale).toBeLessThanOrEqual(SCREENSAVER_CLOCK_RANGE.max)
    }
  })
})

type StubEvent = {
  type: string
  defaultPrevented: boolean
  propagationStopped: boolean
  preventDefault: () => void
  stopPropagation: () => void
}
type Handler = (event: StubEvent) => void

/** window 替身：只拦截事件监听，定时器沿原型链落到 globalThis（由 fake timers 接管）。 */
function createWindowStub() {
  const listeners = new Map<string, Set<Handler>>()
  const win = Object.assign(Object.create(globalThis) as object, {
    addEventListener(type: string, handler: Handler) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(handler)
    },
    removeEventListener(type: string, handler: Handler) {
      listeners.get(type)?.delete(handler)
    },
  })
  return {
    win,
    dispatch(type: string) {
      const event: StubEvent = {
        type,
        defaultPrevented: false,
        propagationStopped: false,
        preventDefault() { this.defaultPrevented = true },
        stopPropagation() { this.propagationStopped = true },
      }
      for (const handler of [...(listeners.get(type) ?? [])]) handler(event)
      return event
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0
    },
  }
}

const T0 = new Date(2026, 10, 23, 14, 0, 0).getTime()
const IDLE_MS = DEFAULT_WORKBENCH_SCREENSAVER.idleMinutes * 60_000
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']

let lifecycle: HookLifecycle
let win: ReturnType<typeof createWindowStub>

function renderHook() {
  return lifecycle.render(() => useWorkbenchScreensaver())
}

async function advance(ms: number) {
  await vi.advanceTimersByTimeAsync(ms)
}

/** 无操作满配置时长，进入 idle 待机；形态变了要重渲染，监听器才会按新形态重注册。 */
async function toIdle() {
  await advance(IDLE_MS)
  expect(store.enterWorkbenchScreensaver).toHaveBeenCalledTimes(1)
  expect(store.enterWorkbenchScreensaver).toHaveBeenCalledWith('idle')
  expect(store.workbenchOpen).toBe(true)
  renderHook()
}

describe('工作台待机：触发与退出', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    store.workbenchScreensaver = { ...DEFAULT_WORKBENCH_SCREENSAVER }
    store.workbenchScreensaverMode = 'off'
    store.workbenchOpen = false
    storage.get.mockImplementation(async () => null)
    win = createWindowStub()
    vi.stubGlobal('window', win.win)
    lifecycle = new HookLifecycle()
    renderHook()
    await flushPromises()
  })

  afterEach(() => {
    lifecycle.unmount()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('没到点不触发；无操作满配置时长才进入 idle 待机', async () => {
    await advance(IDLE_MS - 5_000)
    expect(store.enterWorkbenchScreensaver).not.toHaveBeenCalled()

    await advance(5_000)
    expect(store.enterWorkbenchScreensaver).toHaveBeenCalledTimes(1)
    expect(store.enterWorkbenchScreensaver).toHaveBeenCalledWith('idle')
  })

  it('到点前有过真实输入就重新计时', async () => {
    await advance(IDLE_MS - 60_000)
    win.dispatch('pointerdown')

    await advance(IDLE_MS - 5_000)
    expect(store.enterWorkbenchScreensaver).not.toHaveBeenCalled()

    await advance(5_000)
    expect(store.enterWorkbenchScreensaver).toHaveBeenCalledTimes(1)
  })

  it('流式输出的自动滚动不算有人：不监听 scroll，五种真实输入各挂一个监听', async () => {
    expect(win.listenerCount('scroll')).toBe(0)
    for (const type of ACTIVITY_EVENTS) expect(win.listenerCount(type)).toBe(1)

    await advance(IDLE_MS - 60_000)
    win.dispatch('scroll')
    await advance(60_000)
    expect(store.enterWorkbenchScreensaver).toHaveBeenCalledTimes(1)
  })

  it('无操作时长跟着设置走：调成 1 分钟后一分钟就触发', async () => {
    store.workbenchScreensaver = { ...DEFAULT_WORKBENCH_SCREENSAVER, idleMinutes: 1 }
    renderHook()

    await advance(60_000)
    expect(store.enterWorkbenchScreensaver).toHaveBeenCalledWith('idle')
  })

  it('待机画面选了屏保：到点进入的是屏保形态，不是工作台待机', async () => {
    store.workbenchScreensaver = { ...DEFAULT_WORKBENCH_SCREENSAVER, style: 'screensaver' }
    renderHook()

    await advance(IDLE_MS - 5_000)
    expect(store.enterWorkbenchScreensaver).not.toHaveBeenCalled()

    await advance(5_000)
    expect(store.enterWorkbenchScreensaver).toHaveBeenCalledTimes(1)
    expect(store.enterWorkbenchScreensaver).toHaveBeenCalledWith('screensaver')
    expect(store.workbenchOpen).toBe(true)
  })

  it('待机画面是默认值（旧配置没有 style）：到点进工作台待机，老用户不会被突然切到屏保', async () => {
    store.workbenchScreensaver = { ...DEFAULT_WORKBENCH_SCREENSAVER }
    renderHook()

    await advance(IDLE_MS)
    expect(store.enterWorkbenchScreensaver).toHaveBeenCalledWith('idle')
  })

  it('到点前把画面从工作台改成屏保：到点进的是改后的屏保（引擎读的是最新设置，不是挂载时的快照）', async () => {
    await advance(IDLE_MS - 60_000)
    store.workbenchScreensaver = { ...DEFAULT_WORKBENCH_SCREENSAVER, style: 'screensaver' }
    renderHook()

    await advance(60_000)
    expect(store.enterWorkbenchScreensaver).toHaveBeenCalledTimes(1)
    expect(store.enterWorkbenchScreensaver).toHaveBeenCalledWith('screensaver')
  })

  it('手动打开着工作台时，到点也不会切进待机', async () => {
    store.workbenchOpen = true
    renderHook()

    await advance(IDLE_MS + 5_000)
    expect(store.enterWorkbenchScreensaver).not.toHaveBeenCalled()
  })

  it('idle 工作台待机中：动一下鼠标不关闭也不退出待机，点击 / 按键 / 滚轮 / 触摸保留工作台并平滑唤醒为常规工作台', async () => {
    await toIdle()
    vi.mocked(store.setWorkbenchOpen).mockClear()
    vi.mocked(store.wakeWorkbenchScreensaver).mockClear()

    const moveEvent = win.dispatch('pointermove')
    expect(moveEvent.defaultPrevented).toBe(false)
    expect(moveEvent.propagationStopped).toBe(false)
    expect(store.setWorkbenchOpen).not.toHaveBeenCalled()
    expect(store.workbenchOpen).toBe(true)
    expect(store.workbenchScreensaverMode).toBe('idle')

    const downEvent = win.dispatch('pointerdown')
    expect(downEvent.defaultPrevented).toBe(false)
    expect(downEvent.propagationStopped).toBe(false)
    expect(store.setWorkbenchOpen).not.toHaveBeenCalled()
    expect(store.workbenchScreensaverMode).toBe('idle')

    const clickEvent = win.dispatch('click')
    expect(clickEvent.defaultPrevented).toBe(false)
    expect(clickEvent.propagationStopped).toBe(false)
    expect(store.workbenchScreensaverMode).toBe('idle')
    await flushPromises()
    expect(store.setWorkbenchOpen).not.toHaveBeenCalled()
    expect(store.workbenchOpen).toBe(true)
    expect(store.workbenchScreensaverMode).toBe('off')

    for (const type of ['keydown', 'wheel', 'touchend'] as const) {
      store.enterWorkbenchScreensaver('idle')
      renderHook()
      const ev = win.dispatch(type)
      expect(ev.defaultPrevented, type).toBe(false)
      expect(ev.propagationStopped, type).toBe(false)
      await flushPromises()
      expect(store.workbenchOpen, type).toBe(true)
      expect(store.workbenchScreensaverMode, type).toBe('off')
    }
  })

  it('经典屏保形态中：移动鼠标与滚轮不退出，点击 / 按键 / 触摸才退出并拦截后续合成 click 防误点', async () => {
    vi.mocked(store.setWorkbenchOpen).mockClear()
    store.enterWorkbenchScreensaver('screensaver')
    renderHook()

    for (const type of ['pointermove', 'wheel'] as const) {
      const ev = win.dispatch(type)
      expect(ev.defaultPrevented, type).toBe(false)
      expect(store.workbenchScreensaverMode, type).toBe('screensaver')
      expect(store.workbenchOpen, type).toBe(true)
    }

    for (const type of ['pointerdown', 'keydown', 'touchstart'] as const) {
      store.enterWorkbenchScreensaver('screensaver')
      renderHook()
      const ev = win.dispatch(type)
      expect(ev.defaultPrevented, type).toBe(true)
      expect(ev.propagationStopped, type).toBe(true)
      expect(store.workbenchScreensaverMode, type).toBe('off')
      expect(store.workbenchOpen, type).toBe(false)

      if (type === 'pointerdown' || type === 'touchstart') {
        renderHook()
        const followUpClick = win.dispatch('click')
        expect(followUpClick.defaultPrevented, `${type} follow-up click`).toBe(true)
        expect(followUpClick.propagationStopped, `${type} follow-up click`).toBe(true)

        const laterClick = win.dispatch('click')
        expect(laterClick.defaultPrevented, `${type} later click`).toBe(false)
      }
    }
    expect(vi.mocked(store.setWorkbenchOpen).mock.calls.filter(([open]) => open === false)).toHaveLength(3)
  })

  it('屏保形态的预览（设置页点的全屏预览）：鼠标划过与滚轮不退出，点击 / 按键 / 触摸才退出', async () => {
    store.workbenchScreensaver = { ...DEFAULT_WORKBENCH_SCREENSAVER, style: 'screensaver' }
    store.enterWorkbenchScreensaver('preview')
    renderHook()
    vi.mocked(store.setWorkbenchOpen).mockClear()

    win.dispatch('pointermove')
    win.dispatch('wheel')
    expect(store.setWorkbenchOpen).not.toHaveBeenCalled()
    expect(store.workbenchScreensaverMode).toBe('preview')

    const down = win.dispatch('pointerdown')
    expect(down.defaultPrevented).toBe(true)
    expect(store.workbenchScreensaverMode).toBe('off')
  })

  it('工作台全屏预览中：鼠标划过与滚轮不退出，点击 / 按键 / 触摸才退出并拦截输入避免误点工作台按钮', async () => {
    store.enterWorkbenchScreensaver('preview')
    renderHook()
    vi.mocked(store.setWorkbenchOpen).mockClear()

    win.dispatch('pointermove')
    win.dispatch('wheel')
    expect(store.setWorkbenchOpen).not.toHaveBeenCalled()
    expect(store.workbenchScreensaverMode).toBe('preview')

    for (const type of ['pointerdown', 'keydown', 'touchstart'] as const) {
      store.enterWorkbenchScreensaver('preview')
      renderHook()
      const ev = win.dispatch(type)
      expect(ev.defaultPrevented, type).toBe(true)
      expect(ev.propagationStopped, type).toBe(true)
      expect(store.workbenchScreensaverMode, type).toBe('off')
    }
    expect(vi.mocked(store.setWorkbenchOpen).mock.calls.filter(([open]) => open === false)).toHaveLength(3)
  })

  it('待机中把开关关掉：自动退出，不会停在一张退不出的待机画面上', async () => {
    await toIdle()
    vi.mocked(store.setWorkbenchOpen).mockClear()

    store.workbenchScreensaver = { ...DEFAULT_WORKBENCH_SCREENSAVER, enabled: false }
    renderHook()

    expect(store.setWorkbenchOpen).toHaveBeenCalledWith(false)
    expect(store.workbenchScreensaverMode).toBe('off')
  })

  it('屏保形态中把开关关掉：同样自动退出', async () => {
    store.enterWorkbenchScreensaver('screensaver')
    renderHook()
    vi.mocked(store.setWorkbenchOpen).mockClear()

    store.workbenchScreensaver = { ...DEFAULT_WORKBENCH_SCREENSAVER, enabled: false, style: 'screensaver' }
    renderHook()

    expect(store.setWorkbenchOpen).toHaveBeenCalledWith(false)
    expect(store.workbenchScreensaverMode).toBe('off')
  })

  it('预览中把开关关掉：预览不动（是用户主动点的，不是自动接管）', async () => {
    store.enterWorkbenchScreensaver('preview')
    renderHook()
    vi.mocked(store.setWorkbenchOpen).mockClear()

    store.workbenchScreensaver = { ...DEFAULT_WORKBENCH_SCREENSAVER, enabled: false }
    renderHook()

    expect(store.setWorkbenchOpen).not.toHaveBeenCalled()
    expect(store.workbenchScreensaverMode).toBe('preview')
  })

  it('关着开关时无论闲置多久都不触发', async () => {
    storage.get.mockImplementation(async () => ({ enabled: false, idleMinutes: 1 }))
    lifecycle.unmount()
    lifecycle = new HookLifecycle()
    renderHook()
    await flushPromises()
    expect(store.workbenchScreensaver.enabled).toBe(false)

    await advance(10 * 60_000)
    expect(store.enterWorkbenchScreensaver).not.toHaveBeenCalled()
  })

  it('设置暂时读不到（AppStorage 未就绪）就每秒重试，读到后生效', async () => {
    storage.get.mockRejectedValueOnce(new Error('not ready'))
    storage.get.mockRejectedValueOnce(new Error('not ready'))
    storage.get.mockImplementation(async () => ({ enabled: true, idleMinutes: 7, drift: false }))
    lifecycle.unmount()
    lifecycle = new HookLifecycle()
    renderHook()
    await flushPromises()
    expect(store.workbenchScreensaver.idleMinutes).toBe(10)

    await advance(1_000)
    expect(store.workbenchScreensaver.idleMinutes).toBe(10)
    await advance(1_000)
    expect(store.workbenchScreensaver).toEqual({ ...DEFAULT_WORKBENCH_SCREENSAVER, idleMinutes: 7, drift: false })
  })

  it('卸载后不再监听输入，也不再巡检', async () => {
    for (const type of [...ACTIVITY_EVENTS, 'click', 'touchend']) expect(win.listenerCount(type)).toBe(1)
    lifecycle.unmount()
    for (const type of [...ACTIVITY_EVENTS, 'click', 'touchend']) expect(win.listenerCount(type)).toBe(0)

    await advance(IDLE_MS + 5_000)
    expect(store.enterWorkbenchScreensaver).not.toHaveBeenCalled()
  })

  it('App 启动即挂上这套引擎', () => {
    expect(appSource).toContain('useWorkbenchScreensaver()')
  })
})

describe('工作台待机：文案契约', () => {
  it('设置项与退出提示的键 en/zh 双份齐全，时长参数化', () => {
    const keys = [
      'workbenchScreensaverTitle', 'workbenchScreensaverHint', 'workbenchScreensaverEnable',
      'workbenchScreensaverIdle', 'workbenchScreensaverIdleNumber', 'workbenchScreensaverDrift',
      'workbenchScreensaverDriftHint', 'workbenchScreensaverFullPreview',
      'ssExitHint', 'wbStandbyHint', 'ssPreviewExitHint', 'ssMinutes',
    ]
    for (const key of keys) {
      expect(i18nSource.match(new RegExp(`${key}:`, 'g'))?.length, key).toBe(2)
    }
    expect(i18nSource).toContain('整个舞台缓慢游走')
    expect(i18nSource).toContain('无操作 {minutes} 分钟后进入待机；工作台可直接操作，经典屏保点击或按任意键返回')
    expect(i18nSource).toContain('点击任意处或按任意键返回工作区 · 无操作 {minutes} 分钟触发')
    expect(i18nSource).toContain('待机中 · 可直接操作工作台，按 Esc 返回 · 无操作 {minutes} 分钟触发')
    expect(i18nSource).toContain('点击任意处或按 Esc 退出预览')
    expect(i18nSource).not.toContain('无操作 30 分钟')
    const screensaverCss = readFileSync(new URL('../../src/components/workbench/workbench-screensaver.css', import.meta.url), 'utf8')
    expect(screensaverCss).not.toContain('cursor: none')
  })

  it('「待机画面」两个选项与屏保外观的键 en/zh 双份齐全', () => {
    const keys = [
      'workbenchScreensaverStyle', 'workbenchScreensaverStyleWorkbench', 'workbenchScreensaverStyleScreensaver',
      'workbenchScreensaverAccent', 'workbenchScreensaverMotion', 'workbenchScreensaverGlow',
      'workbenchScreensaverDensity', 'workbenchScreensaverClock', 'workbenchScreensaverPanels',
      'workbenchScreensaverPreview', 'workbenchScreensaverSample', 'workbenchScreensaverRandom',
      'workbenchScreensaverReset',
      'ssBadge', 'ssNextUp', 'ssNoSchedule', 'ssExitPreview', 'ssErrors',
      'ssAccentJade', 'ssAccentBlue', 'ssAccentAmber', 'ssAccentMagenta', 'ssAccentAcid', 'ssAccentCoral',
      'ssSampleMainBot', 'ssSampleDocBot', 'ssSampleQaBot', 'ssSampleDigestTask',
      'wbNow', 'wbNowEmpty', 'wbToday', 'wbTodaySessions', 'wbTodayTokens', 'wbTodayTasks', 'wbFleet',
    ]
    for (const key of keys) {
      expect(i18nSource.match(new RegExp(`${key}:`, 'g'))?.length, key).toBe(2)
    }
  })

  it('屏保画面实际用到的每个文案键都真实存在（否则屏上显示的是键名）', () => {
    const screensaverSource = readFileSync(new URL('../../src/components/workbench/WorkbenchScreensaver.tsx', import.meta.url), 'utf8')
    const used = new Set<string>()
    for (const match of screensaverSource.matchAll(/\bt\('([A-Za-z]+)'/g)) used.add(match[1]!)
    expect(used.size).toBeGreaterThan(15)
    for (const key of used) {
      expect(i18nSource.match(new RegExp(`${key}:`, 'g'))?.length, key).toBe(2)
    }
  })

  it('旧看板 v8 的专用键仍退役：屏保共存不等于把 v8 带回来', () => {
    for (const key of ['wbOverdue', 'wbLegendBots', 'wbLegendTasks', 'wbLegendHonest', 'wbaMaterialDay', 'wbaMaterialNight']) {
      expect(i18nSource, key).not.toContain(`${key}:`)
    }
  })
})
