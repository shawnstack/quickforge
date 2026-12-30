import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HookLifecycle, deferred, flushPromises } from './helpers/hook-lifecycle'
import { harness, nodes } from './settings-react-harness'

const storage = vi.hoisted(() => ({
  get: vi.fn<() => Promise<unknown>>(),
  set: vi.fn<(key: string, value: unknown) => Promise<void>>(),
}))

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
    workbenchScreensaverMode: 'off' as 'off' | 'idle' | 'preview' | 'screensaver',
    workbenchOpen: false,
    setWorkbenchOpen: vi.fn<(open: boolean) => void>(),
    setWorkbenchScreensaver: vi.fn<(value: Settings) => void>(),
    enterWorkbenchScreensaver: vi.fn<(mode: 'idle' | 'preview' | 'screensaver') => void>(),
    wakeWorkbenchScreensaver: vi.fn<() => void>(),
  }
  state.setWorkbenchScreensaver.mockImplementation((value) => { state.workbenchScreensaver = value })
  return state
})

let reactMode: 'settings' | 'hook' = 'settings'

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  const settingsHooks = (await import('./settings-react-harness')).hooks
  const { hookRuntime } = await import('./helpers/hook-lifecycle')
  return {
    ...actual,
    useState: (...args: Parameters<typeof actual.useState>) =>
      (reactMode === 'hook' ? hookRuntime.useState(...args) : settingsHooks.useState(...args)),
    useEffect: (...args: Parameters<typeof actual.useEffect>) =>
      (reactMode === 'hook' ? hookRuntime.useEffect(...args) : settingsHooks.useEffect(...args)),
    useRef: (...args: Parameters<typeof actual.useRef>) =>
      (reactMode === 'hook' ? hookRuntime.useRef(...args) : settingsHooks.useRef(...args)),
    useCallback: (...args: Parameters<typeof actual.useCallback>) =>
      (reactMode === 'hook' ? hookRuntime.useCallback(...args) : settingsHooks.useCallback(...args)),
    useMemo: (...args: Parameters<typeof actual.useMemo>) =>
      (reactMode === 'hook' ? hookRuntime.useMemo(...args) : settingsHooks.useMemo(...args)),
  }
})
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/storage', () => ({ getAppStorage: () => ({ settings: storage }) }))
vi.mock('@/stores/ui-store', () => ({
  useUIStore: Object.assign((selector: (state: typeof store) => unknown) => selector(store), { getState: () => store }),
}))

import {
  DEFAULT_WORKBENCH_SCREENSAVER,
  getCachedWorkbenchScreensaverSettings,
  loadWorkbenchScreensaverSettings,
  saveWorkbenchScreensaverSettings,
  type WorkbenchScreensaverSettings,
} from '@/lib/workbench-screensaver-settings'
import { useWorkbenchScreensaver } from '@/hooks/useWorkbenchScreensaver'
import { SettingsSwitch } from '@/components/settings/tabs/shared'
import { WorkbenchScreensaverSettings as WorkbenchScreensaverSettingsPanel } from '@/components/settings/tabs/WorkbenchScreensaverSettings'

const onError = vi.fn()

function createWindowStub() {
  return Object.assign(Object.create(globalThis) as object, {
    addEventListener: () => {},
    removeEventListener: () => {},
  })
}

function renderSettingsPanel() {
  reactMode = 'settings'
  harness.begin()
  return nodes(WorkbenchScreensaverSettingsPanel({ onError }))
}

function expandSettingsPanel() {
  const button = renderSettingsPanel().find(
    (node) => node.type === 'button' && node.props['aria-expanded'] === false,
  )
  if (!button) throw new Error('expand button not found')
  ;(button.props.onClick as () => void)()
}

function toggleSettingsSwitch(label: string, next: boolean) {
  const control = renderSettingsPanel().find(
    (node) => node.type === SettingsSwitch && node.props.label === label,
  )
  if (!control) throw new Error(`switch not found: ${label}`)
  ;(control.props.onChange as (value: boolean) => void)(next)
}

describe('D-16 屏保设置异步加载与用户编辑双向竞态', () => {
  beforeEach(() => {
    harness.reset()
    vi.clearAllMocks()
    storage.get.mockReset()
    storage.set.mockReset()
    storage.set.mockResolvedValue(undefined)
    store.workbenchScreensaver = { ...store.defaults }
    store.workbenchScreensaverMode = 'off'
    store.workbenchOpen = false
    vi.stubGlobal('window', createWindowStub())
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('首载在设置页挂载之后才完成，随后仅改一项开关时必须保留其余已加载的服务端配置', async () => {
    vi.useFakeTimers()
    renderSettingsPanel()

    const loadedFromServer: WorkbenchScreensaverSettings = {
      ...DEFAULT_WORKBENCH_SCREENSAVER,
      idleMinutes: 30,
      style: 'screensaver',
      accent: '#6cb6ff',
      clockScale: 130,
      showToday: false,
      drift: true,
    }
    store.workbenchScreensaver = loadedFromServer
    renderSettingsPanel()

    expandSettingsPanel()
    toggleSettingsSwitch('workbenchScreensaverDrift', false)
    await vi.advanceTimersByTimeAsync(300)

    expect(store.workbenchScreensaver).toEqual({
      ...loadedFromServer,
      drift: false,
    })
    expect(storage.set).toHaveBeenCalledTimes(1)
    expect(storage.set).toHaveBeenLastCalledWith('workbenchScreensaver', {
      ...loadedFromServer,
      drift: false,
    })
  })

  it('load 在途期间用户已保存新设置，晚到的 load 响应不得覆写新值', async () => {
    const slowLoad = deferred<unknown>()
    storage.get.mockReturnValueOnce(slowLoad.promise)

    const loadPromise = loadWorkbenchScreensaverSettings()
    const edited: WorkbenchScreensaverSettings = {
      ...DEFAULT_WORKBENCH_SCREENSAVER,
      enabled: false,
      idleMinutes: 25,
      style: 'screensaver',
      accent: '#e8a020',
    }
    await saveWorkbenchScreensaverSettings(edited)

    slowLoad.resolve({ enabled: true, idleMinutes: 5, style: 'workbench', accent: '#3aa981' })
    const resolved = await loadPromise

    expect(resolved).toEqual(edited)
  })

  it('并发两次 load 先发后到时，晚到的旧 load 不得盖回旧值', async () => {
    const firstLoad = deferred<unknown>()
    const secondLoad = deferred<unknown>()
    storage.get.mockReturnValueOnce(firstLoad.promise).mockReturnValueOnce(secondLoad.promise)

    const p1 = loadWorkbenchScreensaverSettings()
    const p2 = loadWorkbenchScreensaverSettings()

    secondLoad.resolve({ idleMinutes: 45, style: 'screensaver' })
    expect((await p2).idleMinutes).toBe(45)

    firstLoad.resolve({ idleMinutes: 5, style: 'workbench' })
    expect((await p1).idleMinutes).toBe(45)
  })

  it('并发两次 save 先发后到时，晚到的旧 save 不得把新保存的值盖回去', async () => {
    const firstSave = deferred<void>()
    const secondSave = deferred<void>()
    storage.set.mockReturnValueOnce(firstSave.promise).mockReturnValueOnce(secondSave.promise)

    const older = { ...DEFAULT_WORKBENCH_SCREENSAVER, idleMinutes: 15 }
    const newer = { ...DEFAULT_WORKBENCH_SCREENSAVER, idleMinutes: 40 }

    const p1 = saveWorkbenchScreensaverSettings(older)
    const p2 = saveWorkbenchScreensaverSettings(newer)

    secondSave.resolve()
    await p2
    firstSave.resolve()
    await p1
    expect(getCachedWorkbenchScreensaverSettings().idleMinutes).toBe(40)

    const staleLoad = deferred<unknown>()
    storage.get.mockReturnValueOnce(staleLoad.promise)
    const loadDuringWrite = loadWorkbenchScreensaverSettings()
    const latest = { ...DEFAULT_WORKBENCH_SCREENSAVER, idleMinutes: 55 }
    storage.set.mockResolvedValueOnce(undefined)
    await saveWorkbenchScreensaverSettings(latest)
    staleLoad.resolve({ idleMinutes: 1 })
    expect((await loadDuringWrite).idleMinutes).toBe(55)
  })

  it('useWorkbenchScreensaver 启动 load 仍在途时，用户在防抖窗口内改动设置，晚到的 load 不得把 store 冲回旧值', async () => {
    vi.useFakeTimers()
    const slowLoad = deferred<unknown>()
    storage.get.mockReturnValueOnce(slowLoad.promise)

    const hookLifecycle = new HookLifecycle()
    reactMode = 'hook'
    hookLifecycle.render(() => useWorkbenchScreensaver())

    renderSettingsPanel()
    toggleSettingsSwitch('workbenchScreensaverEnable', false)
    expect(store.workbenchScreensaver.enabled).toBe(false)

    slowLoad.resolve({ enabled: true, idleMinutes: 15, style: 'workbench' })
    await flushPromises()

    expect(store.workbenchScreensaver.enabled).toBe(false)

    reactMode = 'hook'
    hookLifecycle.unmount()
  })
})
