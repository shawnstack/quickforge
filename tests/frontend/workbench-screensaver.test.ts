import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { HookLifecycle, flushPromises } from './helpers/hook-lifecycle'

/**
 * 空闲接管屏幕（工作台待机 / 经典屏保）：设置模型 + 触发 / 退出引擎的行为测试。
 *
 * 触发与退出以前只有「读源码断言字符串」的测试——改个写法就红、真出时序缺陷却不一定红。
 * 这里改成真的把 hook 跑起来：拨时钟、派发输入事件，断言 store 被怎么调用。
 * 两种画面由「待机画面」设置决定、共用同一套引擎：引擎只负责「到点进哪种形态」和「有输入就关」。
 * 到点时渲染的是哪种画面，那部分在 workbench.test.ts；设置页的卸载补写在
 * workbench-screensaver-settings.test.ts。
 */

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
  }
  // 与真实 ui-store 同一套语义：关闭即归 off；进入一次写入开合与形态。
  state.setWorkbenchOpen.mockImplementation((open) => {
    state.workbenchOpen = open
    if (!open) state.workbenchScreensaverMode = 'off'
  })
  state.setWorkbenchScreensaver.mockImplementation((value) => { state.workbenchScreensaver = value })
  state.enterWorkbenchScreensaver.mockImplementation((mode) => {
    state.workbenchOpen = true
    state.workbenchScreensaverMode = mode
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

  /**
   * 11-23 那轮把屏保画面的外观参数「读到即丢弃」；现在两种画面共存，外观参数是屏保画面的一部分，必须保留。
   * 判据可验：把 normalize 换回「只挑 enabled / idleMinutes / drift」的旧写法，下面第一条必须变红。
   */
  it('屏保画面的外观参数读到即保留：切到屏保就要能用，不能因为当前选的是工作台而被清掉', () => {
    const legacy = {
      enabled: true,
      idleMinutes: 15,
      drift: false,
      style: 'screensaver',
      accent: '#6cb6ff',
      motion: 20,
      glow: 90,
      density: 35,
      clockScale: 130,
      showSchedule: false,
      showRunning: true,
      showToday: false,
    }
    expect(normalizeWorkbenchScreensaver(legacy)).toEqual(legacy)

    // 当前选的是工作台，外观参数照样留着——用户切回去时主色不能被重置
    const asWorkbench = normalizeWorkbenchScreensaver({ ...legacy, style: 'workbench' })
    expect(asWorkbench.style).toBe('workbench')
    expect(asWorkbench.accent).toBe('#6cb6ff')
    expect(asWorkbench.clockScale).toBe(130)
    expect(asWorkbench.showSchedule).toBe(false)
  })

  it('外观参数非法时逐项回退默认：主色不在候选内、数值越界、开关不是布尔', () => {
    const normalized = normalizeWorkbenchScreensaver({
      accent: '#ff00ff',
      motion: 999,
      glow: -3,
      density: 'abc',
      clockScale: Number.NaN,
      showSchedule: 'yes',
    })
    expect(normalized.accent).toBe(SCREENSAVER_ACCENTS[0])
    expect(normalized.motion).toBe(SCREENSAVER_PERCENT_RANGE.max)
    expect(normalized.glow).toBe(SCREENSAVER_PERCENT_RANGE.min)
    expect(normalized.density).toBe(DEFAULT_WORKBENCH_SCREENSAVER.density)
    expect(normalized.clockScale).toBe(DEFAULT_WORKBENCH_SCREENSAVER.clockScale)
    expect(normalized.showSchedule).toBe(DEFAULT_WORKBENCH_SCREENSAVER.showSchedule)
    // 候选主色按不分大小写认：存成大写的 #6CB6FF 也是电蓝
    expect(normalizeWorkbenchScreensaver({ accent: '#6CB6FF' }).accent).toBe('#6cb6ff')
  })

  /** 判据可验：把 style 的读取换成「永远 workbench」，选了屏保的用户到点看到的还是工作台——这条必须变红。 */
  it('待机画面：认 screensaver，其它任何值（含旧配置里没有这一项）都回退到工作台', () => {
    expect(normalizeWorkbenchScreensaver({ style: 'screensaver' }).style).toBe('screensaver')
    for (const bad of [undefined, null, 'tower', 'SAVER', 1, true]) {
      expect(normalizeWorkbenchScreensaver({ style: bad }).style, String(bad)).toBe('workbench')
    }
    // 11-23 之前存下的配置没有 style 字段：读出来必须是工作台，老用户不会被突然切到屏保
    expect(normalizeWorkbenchScreensaver({ enabled: true, idleMinutes: 15, drift: false }).style).toBe('workbench')
  })

  it('随机外观只动屏保的外观：开关、时长、画面选择与信息卡开关都不变', () => {
    const before: WorkbenchScreensaverSettings = {
      ...DEFAULT_WORKBENCH_SCREENSAVER,
      enabled: false,
      idleMinutes: 33,
      style: 'workbench',
      accent: SCREENSAVER_ACCENTS[2],
      showSchedule: false,
      showRunning: false,
      showToday: false,
    }
    for (let i = 0; i < 40; i++) {
      const after = randomizeScreensaverAppearance(before)
      expect(after.enabled).toBe(false)
      expect(after.idleMinutes).toBe(33)
      expect(after.style).toBe('workbench')
      expect(after.showSchedule).toBe(false)
      expect(after.showRunning).toBe(false)
      expect(after.showToday).toBe(false)
      // 主色一定换了一个：骰子不该掷出原色
      expect(after.accent).not.toBe(before.accent)
      expect(SCREENSAVER_ACCENTS).toContain(after.accent)
      expect(after.motion).toBeGreaterThanOrEqual(25)
      expect(after.motion).toBeLessThanOrEqual(90)
      expect(after.clockScale).toBeGreaterThanOrEqual(SCREENSAVER_CLOCK_RANGE.min)
      expect(after.clockScale).toBeLessThanOrEqual(SCREENSAVER_CLOCK_RANGE.max)
    }
  })
})

type Handler = (event: { type: string }) => void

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
      for (const handler of [...(listeners.get(type) ?? [])]) handler({ type })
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

    // 距离那次点击还差 5 秒才满时长：不触发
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

  /**
   * 两种画面共存的行为主体。判据可验：把到点那一行换回写死的 enterWorkbenchScreensaver('idle')，
   * 下面前两条必须变红——选了屏保的用户到点看到的还是工作台。
   */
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

  it('idle 待机中：动一下鼠标立即退出（pointermove 也算），形态归 off', async () => {
    await toIdle()

    win.dispatch('pointermove')
    expect(store.setWorkbenchOpen).toHaveBeenCalledWith(false)
    expect(store.workbenchOpen).toBe(false)
    expect(store.workbenchScreensaverMode).toBe('off')
  })

  /** 判据可验：把退出判定换回「只有 idle 才退出」，屏保到点后会变成一张退不出的画面——这条必须变红。 */
  it('屏保形态中：同样是碰一下就退出（含 pointermove），形态归 off', async () => {
    vi.mocked(store.setWorkbenchOpen).mockClear()
    for (const type of ACTIVITY_EVENTS) {
      store.enterWorkbenchScreensaver('screensaver')
      renderHook()
      win.dispatch(type)
      expect(store.workbenchScreensaverMode, type).toBe('off')
      expect(store.workbenchOpen, type).toBe(false)
    }
    expect(vi.mocked(store.setWorkbenchOpen).mock.calls.filter(([open]) => open === false)).toHaveLength(ACTIVITY_EVENTS.length)
  })

  it('屏保形态的预览（设置页点的全屏预览）：鼠标划过不退出，点击 / 按键 / 滚轮 / 触摸才退出', async () => {
    // 预览进的是 preview 形态（Portal 再按 style 决定画哪种画面），所以退出规则与工作台预览一致。
    // 这里钉住的是：引擎不会因为「当前选了屏保」就把预览也当成到点画面、动一下鼠标就关掉。
    store.workbenchScreensaver = { ...DEFAULT_WORKBENCH_SCREENSAVER, style: 'screensaver' }
    store.enterWorkbenchScreensaver('preview')
    renderHook()
    vi.mocked(store.setWorkbenchOpen).mockClear()

    win.dispatch('pointermove')
    expect(store.setWorkbenchOpen).not.toHaveBeenCalled()
    expect(store.workbenchScreensaverMode).toBe('preview')

    win.dispatch('pointerdown')
    expect(store.workbenchScreensaverMode).toBe('off')
  })

  it('预览中：鼠标划过不退出，点击 / 按键 / 滚轮 / 触摸才退出', async () => {
    store.enterWorkbenchScreensaver('preview')
    renderHook()
    vi.mocked(store.setWorkbenchOpen).mockClear()

    win.dispatch('pointermove')
    expect(store.setWorkbenchOpen).not.toHaveBeenCalled()
    expect(store.workbenchScreensaverMode).toBe('preview')

    for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
      store.enterWorkbenchScreensaver('preview')
      renderHook()
      win.dispatch(type)
      expect(store.workbenchScreensaverMode, type).toBe('off')
    }
    expect(vi.mocked(store.setWorkbenchOpen).mock.calls.filter(([open]) => open === false)).toHaveLength(4)
  })

  it('待机中把开关关掉：自动退出，不会停在一张退不出的待机画面上', async () => {
    await toIdle()
    vi.mocked(store.setWorkbenchOpen).mockClear()

    store.workbenchScreensaver = { ...DEFAULT_WORKBENCH_SCREENSAVER, enabled: false }
    renderHook()

    expect(store.setWorkbenchOpen).toHaveBeenCalledWith(false)
    expect(store.workbenchScreensaverMode).toBe('off')
  })

  /** 判据可验：把关开关的退出判定换回「只认 idle」，屏保到点后在设置里关掉开关，屏保会留在屏幕上——这条必须变红。 */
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
    for (const type of ACTIVITY_EVENTS) expect(win.listenerCount(type)).toBe(1)
    lifecycle.unmount()
    for (const type of ACTIVITY_EVENTS) expect(win.listenerCount(type)).toBe(0)

    await advance(IDLE_MS + 5_000)
    expect(store.enterWorkbenchScreensaver).not.toHaveBeenCalled()
  })

  it('App 启动即挂上这套引擎', () => {
    // 引擎只在 App 根挂一次，没有可观察的「挂载行为」，这里钉住调用点本身。
    expect(appSource).toContain('useWorkbenchScreensaver()')
  })
})

describe('工作台待机：文案契约', () => {
  it('设置项与退出提示的键 en/zh 双份齐全，时长参数化', () => {
    const keys = [
      'workbenchScreensaverTitle', 'workbenchScreensaverHint', 'workbenchScreensaverEnable',
      'workbenchScreensaverIdle', 'workbenchScreensaverIdleNumber', 'workbenchScreensaverDrift',
      'workbenchScreensaverDriftHint', 'workbenchScreensaverFullPreview',
      'ssExitHint', 'ssPreviewExitHint', 'ssMinutes',
    ]
    for (const key of keys) {
      expect(i18nSource.match(new RegExp(`${key}:`, 'g'))?.length, key).toBe(2)
    }
    // 漂移说明不再只说「机身」：选了屏保时游走的是整个舞台
    expect(i18nSource).toContain('画面缓慢游走')
    expect(i18nSource).toContain('无操作 {minutes} 分钟后接管全屏')
    expect(i18nSource).toContain('移动鼠标或按任意键退出 · 无操作 {minutes} 分钟触发')
    expect(i18nSource).toContain('点击任意处或按 Esc 退出预览')
    expect(i18nSource).not.toContain('无操作 30 分钟')
  })

  it('「待机画面」两个选项与屏保外观的键 en/zh 双份齐全', () => {
    const keys = [
      'workbenchScreensaverStyle', 'workbenchScreensaverStyleWorkbench', 'workbenchScreensaverStyleScreensaver',
      'workbenchScreensaverAccent', 'workbenchScreensaverMotion', 'workbenchScreensaverGlow',
      'workbenchScreensaverDensity', 'workbenchScreensaverClock', 'workbenchScreensaverPanels',
      'workbenchScreensaverPreview', 'workbenchScreensaverSample', 'workbenchScreensaverRandom',
      'workbenchScreensaverReset',
      'ssBadge', 'ssNextUp', 'ssNoSchedule', 'ssExitPreview', 'ssAnyKey', 'ssErrors',
      'ssAccentJade', 'ssAccentBlue', 'ssAccentAmber', 'ssAccentMagenta', 'ssAccentAcid', 'ssAccentCoral',
      'ssSampleMainBot', 'ssSampleDocBot', 'ssSampleQaBot', 'ssSampleDigestTask',
      'wbNow', 'wbNowEmpty', 'wbToday', 'wbTodaySessions', 'wbTodayTokens', 'wbTodayTasks', 'wbFleet',
    ]
    for (const key of keys) {
      expect(i18nSource.match(new RegExp(`${key}:`, 'g'))?.length, key).toBe(2)
    }
  })

  /**
   * 屏保画面用到的文案键是它的硬依赖：11-23 退役屏保时这些键被一并删掉，画面若被恢复而键没跟上，
   * 屏上就会出现一排键名。这里从组件源码里把它实际用到的键抠出来，逐个核对都存在。
   */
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
    // wbDeparturesSub / wbColCountdown 自 v9「调度台」起被重新启用（副标题 / 列名，语义已不同），不再列入退役名单。
    for (const key of ['wbOverdue', 'wbLegendBots', 'wbLegendTasks', 'wbLegendHonest', 'wbaMaterialDay', 'wbaMaterialNight']) {
      expect(i18nSource, key).not.toContain(`${key}:`)
    }
  })
})
