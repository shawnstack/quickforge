import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { harness, nodes, text } from './settings-react-harness'

/**
 * 待机画面设置页：写入时机 + 「待机画面」二选一。
 *
 * 改动走 300ms 防抖。卸载（切 tab / 关设置页）时如果防抖还没到期，待写值必须补写出去——
 * 否则界面显示的是新值，库里还是旧值（AGENTS.md Definition of Done「延迟写的动作在卸载路径上必须补写」）。
 * 判据可验：把卸载补写删掉、或改成卸载后再起一个定时器去写，下面「防抖窗口内卸载」三条必须变红。
 *
 * 「待机画面」是两种画面共存的开关：选了屏保才展开外观参数与缩略预览，但外观参数无论选哪种都原样保留。
 * 判据可验：把「切到工作台」写成「顺手清掉外观参数」，或把外观区写成永远显示，对应用例必须变红。
 *
 * harness.effects 只把 effect 收进数组、不执行也不替你调 cleanup：卸载语义必须自己还原（照
 * project-commands-settings-tab.test.ts 的 mountWithCleanups）。
 */

const storage = vi.hoisted(() => {
  const saved: unknown[] = []
  return {
    saved,
    get: vi.fn<() => Promise<unknown>>(async () => null),
    set: vi.fn(async (_key: string, value: unknown) => { saved.push(value) }),
  }
})

const store = vi.hoisted(() => {
  type Style = 'workbench' | 'screensaver'
  type Settings = {
    enabled: boolean; idleMinutes: number; drift: boolean; style: Style
    accent: string; motion: number; glow: number; density: number; clockScale: number
    showSchedule: boolean; showRunning: boolean; showToday: boolean
  }
  const defaults: Settings = {
    enabled: true, idleMinutes: 10, drift: true, style: 'workbench',
    accent: '#3aa981', motion: 55, glow: 62, density: 55, clockScale: 100,
    showSchedule: true, showRunning: true, showToday: true,
  }
  const state = {
    defaults,
    workbenchScreensaver: { ...defaults } as Settings,
    setWorkbenchScreensaver: vi.fn<(value: Settings) => void>(),
    enterWorkbenchScreensaver: vi.fn<(mode: 'idle' | 'preview' | 'screensaver') => void>(),
  }
  state.setWorkbenchScreensaver.mockImplementation((value) => { state.workbenchScreensaver = value })
  return state
})

vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  ...(await import('./settings-react-harness')).hooks,
}))
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/storage', () => ({ getAppStorage: () => ({ settings: storage }) }))
vi.mock('@/stores/ui-store', () => ({ useUIStore: (selector: (state: typeof store) => unknown) => selector(store) }))

import { SettingsNumberInput } from '../../src/components/settings/tabs/SettingsNumberInput'
import { SettingsSwitch } from '../../src/components/settings/tabs/shared'
import { WorkbenchScreensaver } from '../../src/components/workbench/WorkbenchScreensaver'
import { WorkbenchScreensaverSettings } from '../../src/components/settings/tabs/WorkbenchScreensaverSettings'

const onError = vi.fn()

function render() {
  harness.begin()
  return nodes(WorkbenchScreensaverSettings({ onError }))
}

/** 挂载并自行收集 effect cleanup：harness.effects.forEach 会把 cleanup 丢掉，卸载语义必须自己还原。 */
function mountWithCleanups() {
  render()
  return harness.effects
    .map((effect) => effect())
    .filter((cleanup): cleanup is () => void => typeof cleanup === 'function')
}

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`not found: ${what}`)
  return value
}

function numberInput() {
  return must(render().find((node) => node.type === SettingsNumberInput), 'idle number input')
}

function toggleSwitch(label: string, next: boolean) {
  const control = must(
    render().find((node) => node.type === SettingsSwitch && node.props.label === label),
    `switch ${label}`,
  )
  ;(control.props.onChange as (next: boolean) => void)(next)
}

function buttonContaining(label: string) {
  return must(
    render().find((node) => node.type === 'button' && text(node).includes(label)),
    `button ${label}`,
  )
}

describe('工作台待机设置：写入时机', () => {
  beforeEach(() => {
    harness.reset()
    vi.clearAllMocks()
    storage.saved.length = 0
    store.workbenchScreensaver = { ...store.defaults }
    vi.stubGlobal('window', globalThis)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('防抖窗口内卸载（切 tab / 关设置页）：待写值必须落库，而不是随定时器一起消失', () => {
    vi.useFakeTimers()
    const unmount = mountWithCleanups()

    numberInput().props.onCommit('25')
    // 300ms 防抖还没到期：此刻库里什么都没有
    expect(storage.set).not.toHaveBeenCalled()

    unmount.forEach((cleanup) => cleanup())
    expect(storage.saved).toEqual([{ ...store.defaults, idleMinutes: 25 }])
  })

  it('同一个防抖窗口里连改两项再卸载：两项都要写出去', () => {
    vi.useFakeTimers()
    const unmount = mountWithCleanups()

    toggleSwitch('workbenchScreensaverEnable', false)
    toggleSwitch('workbenchScreensaverDrift', false)
    unmount.forEach((cleanup) => cleanup())

    expect(storage.saved).toEqual([{ ...store.defaults, enabled: false, drift: false }])
  })

  it('窗口内改了两次再卸载：落库的是最后一次', () => {
    vi.useFakeTimers()
    const unmount = mountWithCleanups()

    numberInput().props.onCommit('25')
    numberInput().props.onCommit('45')
    unmount.forEach((cleanup) => cleanup())

    expect(storage.saved).toEqual([{ ...store.defaults, idleMinutes: 45 }])
  })

  it('防抖已到期落库的值，卸载时不重复写', async () => {
    vi.useFakeTimers()
    const unmount = mountWithCleanups()

    numberInput().props.onCommit('25')
    await vi.advanceTimersByTimeAsync(300)
    expect(storage.saved).toEqual([{ ...store.defaults, idleMinutes: 25 }])

    unmount.forEach((cleanup) => cleanup())
    expect(storage.saved).toHaveLength(1)
  })

  it('没有改动就离开：不写库', () => {
    vi.useFakeTimers()
    const unmount = mountWithCleanups()

    unmount.forEach((cleanup) => cleanup())
    expect(storage.set).not.toHaveBeenCalled()
  })

  it('改动立刻反映到界面上：数字框读新时长，命中的预设高亮', () => {
    vi.useFakeTimers()
    mountWithCleanups()

    buttonContaining('30').props.onClick()
    expect(numberInput().props.value).toBe('30')
    expect(buttonContaining('30').props['aria-pressed']).toBe(true)
    expect(buttonContaining('10').props['aria-pressed']).toBe(false)
    expect(store.workbenchScreensaver.idleMinutes).toBe(30)
  })

  it('全屏预览按钮：进入 preview 形态（画哪种画面由「待机画面」决定，Portal 负责分叉）', () => {
    vi.useFakeTimers()
    mountWithCleanups()

    buttonContaining('workbenchScreensaverFullPreview').props.onClick()
    expect(store.enterWorkbenchScreensaver).toHaveBeenCalledTimes(1)
    expect(store.enterWorkbenchScreensaver).toHaveBeenCalledWith('preview')
    expect(storage.set).not.toHaveBeenCalled()
  })

  it('落库失败时把错误交给设置页提示，不吞掉', async () => {
    vi.useFakeTimers()
    mountWithCleanups()
    storage.set.mockRejectedValueOnce(new Error('disk full'))

    numberInput().props.onCommit('25')
    await vi.advanceTimersByTimeAsync(300)

    expect(onError).toHaveBeenCalledWith('requestFailed')
    expect(store.workbenchScreensaver.idleMinutes).toBe(25)
  })
})

describe('待机画面设置：工作台与屏保二选一', () => {
  /** 按 aria-label 找到「待机画面」那组分段按钮，返回「键名 → 是否选中」。 */
  function styleOptions(): Record<string, boolean> {
    const tree = render()
    const group = must(
      nodes(tree).find((node) => node.type === 'div' && node.props.role === 'group' && node.props['aria-label'] === 'workbenchScreensaverStyle'),
      'style segmented group',
    )
    const out: Record<string, boolean> = {}
    for (const node of nodes(group)) {
      if (node.type !== 'button') continue
      out[text(node)] = Boolean(node.props['aria-pressed'])
    }
    return out
  }

  function clickStyle(label: 'workbenchScreensaverStyleWorkbench' | 'workbenchScreensaverStyleScreensaver') {
    const control = must(
      render().find((node) => node.type === 'button' && text(node) === label),
      `style option ${label}`,
    )
    ;(control.props.onClick as () => void)()
  }

  const hasThumb = () => render().some((node) => node.type === WorkbenchScreensaver)
  const hasAccentSwatches = () => render().some((node) => node.props.className === 'quickforge-screensaver-swatches')
  /** 只数设置页自己的 chip（时长预设 / 信息卡开关）：缩略预览里渲染的是真实屏保画面，它内部也有按钮。 */
  const chips = () => {
    const controls = must(
      nodes(render()).find((node) => node.type === 'div' && node.props.className === 'quickforge-screensaver-controls'),
      'controls column',
    )
    return nodes(controls).filter((node) => node.type === 'button' && node.props.className?.startsWith('quickforge-screensaver-chip')).map((node) => text(node))
  }

  beforeEach(() => {
    harness.reset()
    vi.clearAllMocks()
    storage.saved.length = 0
    store.workbenchScreensaver = { ...store.defaults }
    vi.stubGlobal('window', globalThis)
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('默认选的是工作台：两个选项都在，屏保的外观参数与缩略预览不显示', () => {
    mountWithCleanups()

    expect(styleOptions()).toEqual({ workbenchScreensaverStyleWorkbench: true, workbenchScreensaverStyleScreensaver: false })
    expect(hasThumb()).toBe(false)
    expect(hasAccentSwatches()).toBe(false)
    // 只有时长预设，没有信息卡的开关
    expect(chips()).toEqual(['5', '10', '15', '30', '60'])
  })

  /** 判据可验：把外观区写成「不管选了什么都显示」，或把缩略预览写成常驻，这条必须变红。 */
  it('切到屏保：外观参数与缩略预览展开，时长预设仍在；落库的是 style: screensaver', async () => {
    mountWithCleanups()

    clickStyle('workbenchScreensaverStyleScreensaver')
    expect(store.workbenchScreensaver.style).toBe('screensaver')
    expect(styleOptions()).toEqual({ workbenchScreensaverStyleWorkbench: false, workbenchScreensaverStyleScreensaver: true })
    expect(hasThumb()).toBe(true)
    expect(hasAccentSwatches()).toBe(true)
    expect(chips()).toEqual(['5', '10', '15', '30', '60', 'ssNextUp', 'wbNow', 'wbToday'])

    await vi.advanceTimersByTimeAsync(300)
    expect(storage.saved).toEqual([{ ...store.defaults, style: 'screensaver' }])
  })

  /**
   * 外观参数是屏保画面的一部分：切回工作台时不能被顺手清掉，否则用户来回切一次主色就丢了。
   * 判据可验：把「切到工作台」写成 update({ style, ...外观默认值 })，这条必须变红。
   */
  it('改了主色再切回工作台：外观参数收起但原样保留；再切回屏保，主色还是改过的那个', () => {
    store.workbenchScreensaver = { ...store.defaults, style: 'screensaver', accent: '#e8a020', showToday: false }
    mountWithCleanups()
    expect(hasThumb()).toBe(true)

    clickStyle('workbenchScreensaverStyleWorkbench')
    expect(store.workbenchScreensaver).toEqual({ ...store.defaults, style: 'workbench', accent: '#e8a020', showToday: false })
    expect(hasThumb()).toBe(false)
    expect(hasAccentSwatches()).toBe(false)

    clickStyle('workbenchScreensaverStyleScreensaver')
    expect(store.workbenchScreensaver.accent).toBe('#e8a020')
    expect(store.workbenchScreensaver.showToday).toBe(false)
    // 缩略预览拿到的就是当前设置：主色变量来自改过的琥珀
    const thumb = must(render().find((node) => node.type === WorkbenchScreensaver), 'thumbnail')
    expect(thumb.props.settings).toMatchObject({ accent: '#e8a020', showToday: false })
    expect(thumb.props.mode).toBe('preview')
    expect(thumb.props.embedded).toBe(true)
  })

  it('缩略预览用示例数据，不发请求；全屏预览按钮在屏保模式下也在', () => {
    store.workbenchScreensaver = { ...store.defaults, style: 'screensaver' }
    mountWithCleanups()

    const thumb = must(render().find((node) => node.type === WorkbenchScreensaver), 'thumbnail')
    expect(thumb.props.data.schedule).toHaveLength(3)
    expect(thumb.props.data.running).toHaveLength(1)
    expect(buttonContaining('workbenchScreensaverFullPreview')).toBeDefined()
  })

  it('屏保模式下点「信息卡」开关：只翻那一张卡的显示，并落库', async () => {
    store.workbenchScreensaver = { ...store.defaults, style: 'screensaver' }
    mountWithCleanups()

    const card = must(render().find((node) => node.type === 'button' && text(node) === 'wbToday'), 'today card chip')
    ;(card.props.onClick as () => void)()
    expect(store.workbenchScreensaver.showToday).toBe(false)

    await vi.advanceTimersByTimeAsync(300)
    expect(storage.saved).toEqual([{ ...store.defaults, style: 'screensaver', showToday: false }])
  })

  /** 判据可验：把恢复默认写成「连 style 一起重置」，或写成「把开关也重置」，这条必须变红。 */
  it('屏保模式下的「恢复默认」：只重置外观与时长，画面选择和开关保持不变', async () => {
    store.workbenchScreensaver = { ...store.defaults, enabled: false, style: 'screensaver', idleMinutes: 33, accent: '#e8a020', clockScale: 140 }
    mountWithCleanups()

    const reset = must(render().find((node) => node.type === 'button' && text(node) === 'workbenchScreensaverReset'), 'reset button')
    ;(reset.props.onClick as () => void)()

    expect(store.workbenchScreensaver).toEqual({ ...store.defaults, enabled: false, style: 'screensaver' })
    await vi.advanceTimersByTimeAsync(300)
    expect(storage.saved).toEqual([{ ...store.defaults, enabled: false, style: 'screensaver' }])
  })

  it('「随机外观」不动画面选择：选着屏保时点随机，仍是屏保', () => {
    store.workbenchScreensaver = { ...store.defaults, style: 'screensaver' }
    mountWithCleanups()

    const random = must(render().find((node) => node.type === 'button' && text(node) === 'workbenchScreensaverRandom'), 'randomize button')
    ;(random.props.onClick as () => void)()

    expect(store.workbenchScreensaver.style).toBe('screensaver')
    expect(store.workbenchScreensaver.enabled).toBe(true)
    expect(store.workbenchScreensaver.idleMinutes).toBe(10)
  })

  /**
   * 缩略预览的秒针是个定时器：选工作台时没有缩略图可动，不该空转；选了屏保才挂，卸载时必须清掉。
   * 卸载语义要自己从 harness 收集 effect 的 cleanup（它不替你调）。
   */
  it('缩略预览的秒针只在选了屏保时走：卸载时清掉，不留空转的定时器', () => {
    mountWithCleanups()
    // 没有任何改动：此刻除了不该有的东西，没有定时器
    expect(vi.getTimerCount(), '选工作台时不起秒针').toBe(0)

    clickStyle('workbenchScreensaverStyleScreensaver')
    // 重新渲染一次，把组件声明的 effect 按顺序执行并收集各自的 cleanup。
    const effects = (() => {
      harness.begin()
      render()
      return harness.effects.map((effect) => effect()).filter((cleanup): cleanup is () => void => typeof cleanup === 'function')
    })()
    // 防抖 1 个 + 秒针 1 个
    expect(vi.getTimerCount(), '选屏保后：防抖 + 秒针').toBe(2)

    // React 卸载按 effect 声明顺序正向跑 cleanup：先清秒针，再走卸载补写
    for (const cleanup of effects) cleanup()
    expect(vi.getTimerCount(), '卸载后防抖被清、秒针被清；补写是同步落库，不再起定时器').toBe(0)
    expect(storage.saved).toEqual([{ ...store.defaults, style: 'screensaver' }])
  })
})
