import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import type { SystemNotificationPermission } from '../../src/lib/system-notifications'

const harness = vi.hoisted(() => ({ states: [] as unknown[], refs: [] as { current: unknown }[], cursor: 0, refCursor: 0, effects: [] as (() => void)[] }))
const notifications = vi.hoisted(() => ({
  permission: vi.fn<() => Promise<SystemNotificationPermission>>(),
  request: vi.fn<() => Promise<SystemNotificationPermission>>(),
  show: vi.fn(async () => true),
}))
const settings = vi.hoisted(() => ({ saveToolDisplay: vi.fn(), saveAutoCompact: vi.fn() }))
const toolDisplay = vi.hoisted(() => ({
  load: vi.fn<() => Promise<unknown>>(),
  cached: { toolDisplayMode: 'detailed', showContextUsage: false, showConversationTrace: false } as Record<string, unknown>,
}))
const autoCompact = vi.hoisted(() => ({ load: vi.fn<() => Promise<unknown>>() }))
vi.mock('@/stores/ui-store', () => ({ useUIStore: (selector: (s: unknown) => unknown) => selector({ workbenchScreensaver: { enabled: false }, setWorkbenchScreensaver: () => {}, enterWorkbenchScreensaver: () => {} }) }))
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: (effect: () => void) => { harness.effects.push(effect) },
  useRef: (initial: unknown) => {
    const index = harness.refCursor++
    if (!(index in harness.refs)) harness.refs[index] = { current: initial }
    return harness.refs[index]
  },
  useState: (initial: unknown) => {
    const index = harness.cursor++
    if (!(index in harness.states)) harness.states[index] = typeof initial === 'function' ? initial() : initial
    return [harness.states[index], (value: unknown) => { harness.states[index] = typeof value === 'function' ? value(harness.states[index]) : value }]
  },
}))
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }))
vi.mock('@/storage', () => ({ getAppStorage: () => ({}) }))
vi.mock('@/lib/tool-display-settings', () => ({
  loadToolDisplaySettings: toolDisplay.load,
  saveToolDisplaySettings: settings.saveToolDisplay,
  getCachedToolDisplaySettings: () => ({ ...toolDisplay.cached }),
}))
vi.mock('@/lib/auto-compact-settings', () => ({
  loadAutoCompactSettings: autoCompact.load,
  saveAutoCompactSettings: settings.saveAutoCompact,
}))
vi.mock('@/lib/goal-settings', () => ({ loadGoalSettings: async () => ({ maxIterations: 20 }), saveGoalSettings: vi.fn() }))
vi.mock('@/lib/auto-archive-settings', () => ({ loadAutoArchiveSettings: async () => ({ enabled: false }), saveAutoArchiveSettings: vi.fn() }))
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key, getAppLanguage: () => 'zh', getDateLocale: () => 'zh-CN', applyAppLanguage: vi.fn() }))
vi.mock('@/lib/system-notifications', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/lib/system-notifications')>(),
  getSystemNotificationPermission: notifications.permission,
  requestSystemNotificationPermission: notifications.request,
  showTaskSystemNotification: notifications.show,
}))
vi.mock('@/components/ui/confirm-dialog', () => ({ showConfirm: vi.fn() }))
vi.mock('@/components/ui/info-tip', () => ({ InfoTip: () => null }))
vi.mock('@/components/settings/tabs/shared', () => ({ SettingsSwitch: () => null, SettingsSelect: () => null }))

import { DefaultOptionsSettingsTab } from '../../src/components/settings/tabs/DefaultOptionsSettingsTab'
import { SettingsSwitch } from '../../src/components/settings/tabs/shared'
import { isSystemNotificationsEnabled } from '../../src/lib/system-notifications'

type Node = ReactElement<{ children?: unknown; className?: string; checked?: boolean; disabled?: boolean; onChange?: (checked: boolean) => void; onClick?: () => void; role?: string }>
function nodes(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  if (!tree || typeof tree !== 'object' || !('props' in tree)) return []
  const node = tree as Node
  return [node, ...nodes(node.props.children)]
}
function text(tree: unknown): string {
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree)
  if (Array.isArray(tree)) return tree.map(text).join('')
  return tree && typeof tree === 'object' && 'props' in tree ? text((tree as Node).props.children) : ''
}
function render() {
  harness.cursor = 0
  harness.refCursor = 0
  harness.effects = []
  return nodes(DefaultOptionsSettingsTab())
}
function settingsSwitch(label: string) {
  const row = render().find((node) => node.props.className === 'quickforge-settings-row' && text(node).startsWith(label))
  const control = nodes(row).find((node) => node.type === SettingsSwitch)
  if (!control) throw new Error(`Missing switch ${label}`)
  return control
}
function notificationSwitch() {
  return settingsSwitch('systemNotifications')
}
/** 「Tool 显示模式」是两个 segment 按钮而不是开关，按出现顺序取（简洁 / 详细）。 */
function toolDisplayModeButtons() {
  return render().filter((node) => node.props.className?.toString().startsWith('quickforge-settings-segmented-option'))
}
/** 重新激活 tab：组件函数再读一遍（拿到最新 hook 状态），并执行 effect（即再次 loadSettings）。 */
function reactivate() {
  render()
  harness.effects.forEach((effect) => effect())
}
function testButton() {
  return render().find((node) => node.type === 'button' && text(node) === 'systemNotificationsTest')
}
function message(role: string) {
  return text(render().find((node) => node.props.role === role))
}
async function mount() {
  render()
  for (const effect of harness.effects) effect()
  await vi.waitFor(() => expect(render().some((node) => node.props.className === 'quickforge-settings-stack')).toBe(true))
}
const storageKey = 'quickforge:system-notifications-enabled'
beforeEach(() => {
  vi.clearAllMocks()
  harness.states = []
  harness.refs = []
  toolDisplay.cached = { toolDisplayMode: 'detailed', showContextUsage: false, showConversationTrace: false }
  toolDisplay.load.mockImplementation(async () => ({ ...toolDisplay.cached }))
  autoCompact.load.mockImplementation(async () => ({ enabled: true, thresholdPercent: 90 }))
  const values = new Map<string, string>([[storageKey, '0']])
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
  })
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })))
  notifications.permission.mockResolvedValue('prompt')
  notifications.request.mockResolvedValue('granted')
  notifications.show.mockResolvedValue(true)
})
afterEach(() => vi.unstubAllGlobals())

describe('React default options notification persistence', () => {
  it('keeps the cached context usage switch when loading settings fails', async () => {
    toolDisplay.cached.showContextUsage = true
    toolDisplay.load.mockRejectedValueOnce(new Error('offline'))
    await mount()
    expect(settingsSwitch('showContextUsage').props.checked).toBe(true)
  })

  it('preserves loaded sibling settings when rendered callbacks save a toggle', async () => {
    await mount()
    settingsSwitch('showContextUsage').props.onChange!(true)
    expect(settings.saveToolDisplay).toHaveBeenCalledWith({}, { toolDisplayMode: 'detailed', showContextUsage: true, showConversationTrace: false })
    settingsSwitch('autoCompactEnabled').props.onChange!(false)
    expect(settings.saveAutoCompact).toHaveBeenCalledWith({}, { enabled: false, thresholdPercent: 90 })
  })

  it('saves the conversation trace switch together with its loaded siblings', async () => {
    toolDisplay.cached = { toolDisplayMode: 'compact', showContextUsage: true, showConversationTrace: false }
    await mount()
    expect(settingsSwitch('showConversationTrace').props.checked).toBe(false)
    settingsSwitch('showConversationTrace').props.onChange!(true)
    expect(settings.saveToolDisplay).toHaveBeenLastCalledWith({}, {
      toolDisplayMode: 'compact',
      showContextUsage: true,
      showConversationTrace: true,
    })
    expect(settingsSwitch('showConversationTrace').props.checked).toBe(true)
  })

  it('lets a toggle issued before a reload finishes win over that reload (stale response must not overwrite)', async () => {
    await mount()
    expect(settingsSwitch('showConversationTrace').props.checked).toBe(false)

    let releaseToolDisplay!: (value: unknown) => void
    toolDisplay.load.mockImplementationOnce(() => new Promise((done) => { releaseToolDisplay = done }))
    expect(toolDisplayModeButtons().map((node) => node.props['aria-pressed'])).toEqual(['false', 'true'])
    reactivate()
    expect(toolDisplay.load).toHaveBeenCalledTimes(2)

    settingsSwitch('showConversationTrace').props.onChange!(true)
    expect(settings.saveToolDisplay).toHaveBeenLastCalledWith({}, { toolDisplayMode: 'detailed', showContextUsage: false, showConversationTrace: true })

    releaseToolDisplay({ toolDisplayMode: 'compact', showContextUsage: false, showConversationTrace: false })
    await vi.waitFor(() => expect(notifications.permission).toHaveBeenCalledTimes(2))

    expect(settingsSwitch('showConversationTrace').props.checked).toBe(true)
    expect(toolDisplayModeButtons().map((node) => node.props['aria-pressed'])).toEqual(['false', 'true'])
    expect(message('alert')).toBe('')
  })

  it('still refreshes settings the user has not touched while a stale tool display load is dropped', async () => {
    await mount()
    expect(settingsSwitch('autoCompactEnabled').props.checked).toBe(true)
    let releaseToolDisplay!: (value: unknown) => void
    toolDisplay.load.mockImplementationOnce(() => new Promise((done) => { releaseToolDisplay = done }))
    autoCompact.load.mockImplementationOnce(async () => ({ enabled: false, thresholdPercent: 50 }))
    reactivate()
    settingsSwitch('showConversationTrace').props.onChange!(true)

    releaseToolDisplay({ toolDisplayMode: 'compact', showContextUsage: false, showConversationTrace: false })
    await vi.waitFor(() => expect(settingsSwitch('autoCompactEnabled').props.checked).toBe(false))

    expect(settingsSwitch('showConversationTrace').props.checked).toBe(true)
    settingsSwitch('autoCompactEnabled').props.onChange!(true)
    expect(settings.saveAutoCompact).toHaveBeenLastCalledWith({}, { enabled: true, thresholdPercent: 50 })
  })

  it('drops a superseded reload entirely when a newer one has taken over', async () => {
    await mount()
    let releaseFirst!: (value: unknown) => void
    toolDisplay.load.mockImplementationOnce(() => new Promise((done) => { releaseFirst = done }))
    reactivate()
    toolDisplay.load.mockImplementationOnce(async () => ({ toolDisplayMode: 'compact', showContextUsage: true, showConversationTrace: false }))
    reactivate()

    await vi.waitFor(() => expect(notifications.permission).toHaveBeenCalledTimes(2))
    expect(toolDisplayModeButtons().map((node) => node.props['aria-pressed'])).toEqual(['true', 'false'])
    expect(settingsSwitch('showContextUsage').props.checked).toBe(true)

    releaseFirst({ toolDisplayMode: 'detailed', showContextUsage: false, showConversationTrace: false })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(toolDisplayModeButtons().map((node) => node.props['aria-pressed'])).toEqual(['true', 'false'])
    expect(settingsSwitch('showContextUsage').props.checked).toBe(true)
  })

  it('still refreshes the sibling settings from that reload', async () => {
    await mount()
    toolDisplay.load.mockImplementationOnce(async () => ({ toolDisplayMode: 'compact', showContextUsage: true, showConversationTrace: false }))
    reactivate()
    await vi.waitFor(() => expect(toolDisplayModeButtons().map((node) => node.props['aria-pressed'])).toEqual(['true', 'false']))
    expect(settingsSwitch('showContextUsage').props.checked).toBe(true)
    expect(settingsSwitch('showConversationTrace').props.checked).toBe(false)
  })

  it('reverts the tool display switches to the persisted value when the save fails', async () => {
    await mount()
    settings.saveToolDisplay.mockRejectedValueOnce(new Error('offline'))
    settingsSwitch('showConversationTrace').props.onChange!(true)
    expect(settingsSwitch('showConversationTrace').props.checked).toBe(true)
    await vi.waitFor(() => expect(message('alert')).toBe('offline'))
    expect(settingsSwitch('showConversationTrace').props.checked).toBe(false)
    settingsSwitch('showContextUsage').props.onChange!(true)
    expect(settings.saveToolDisplay).toHaveBeenLastCalledWith({}, {
      toolDisplayMode: 'detailed',
      showContextUsage: true,
      showConversationTrace: false,
    })
  })

  it('no longer renders the retired expand-process-stage-default switch', async () => {
    await mount()
    const labels = render()
      .filter((node) => node.props.className === 'quickforge-settings-row')
      .map((node) => text(node))
    expect(labels.some((label) => label.startsWith('expandProcessStageByDefault'))).toBe(false)
  })

  it('persists disable and hides the test action without requesting permission', async () => {
    localStorage.setItem(storageKey, '1')
    notifications.permission.mockResolvedValue('granted')
    await mount()
    expect(notificationSwitch().props.checked).toBe(true)
    expect(testButton()).toBeDefined()
    notificationSwitch().props.onChange!(false)
    expect(localStorage.getItem(storageKey)).toBe('0')
    expect(isSystemNotificationsEnabled()).toBe(false)
    expect(notificationSwitch().props.checked).toBe(false)
    expect(testButton()).toBeUndefined()
    expect(notifications.request).not.toHaveBeenCalled()
    expect(message('status')).toBe('systemNotificationsDisabled')
  })

  it('persists enable before permission initialization, disables the pending control, then reflects grant', async () => {
    let resolve!: (permission: SystemNotificationPermission) => void
    notifications.request.mockImplementation(() => {
      expect(localStorage.getItem(storageKey)).toBe('1')
      return new Promise((done) => { resolve = done })
    })
    await mount()
    notificationSwitch().props.onChange!(true)
    expect(notificationSwitch().props.disabled).toBe(true)
    expect(testButton()).toBeUndefined()
    resolve('granted')
    await vi.waitFor(() => expect(notificationSwitch().props.disabled).toBe(false))
    expect(localStorage.getItem(storageKey)).toBe('1')
    expect(isSystemNotificationsEnabled()).toBe(true)
    expect(notificationSwitch().props.checked).toBe(true)
    expect(testButton()).toBeDefined()
    expect(message('status')).toBe('systemNotificationsEnabled')
    expect(message('alert')).toBe('')
  })

  it.each([
    ['denied', 'systemNotificationsDeniedHelp', false],
    ['unsupported', 'systemNotificationsUnsupported', true],
    ['prompt', '', false],
  ] as const)('keeps the enabled preference stored while reflecting %s permission in the UI', async (permission, error, disabled) => {
    notifications.request.mockResolvedValue(permission)
    await mount()
    notificationSwitch().props.onChange!(true)
    await vi.waitFor(() => {
      expect(message('alert')).toBe(error)
      expect(notificationSwitch().props.disabled).toBe(disabled)
    })
    expect(localStorage.getItem(storageKey)).toBe('1')
    expect(isSystemNotificationsEnabled()).toBe(true)
    expect(notificationSwitch().props.checked).toBe(false)
    expect(testButton()).toBeUndefined()
    expect(message('status')).toBe('')
  })

  it('keeps the enabled preference stored when the permission request throws', async () => {
    notifications.request.mockRejectedValue(new Error('permission failed'))
    await mount()
    notificationSwitch().props.onChange!(true)
    await vi.waitFor(() => expect(message('alert')).toBe('permission failed'))
    expect(localStorage.getItem(storageKey)).toBe('1')
    expect(isSystemNotificationsEnabled()).toBe(true)
    expect(notificationSwitch().props.checked).toBe(false)
    expect(notificationSwitch().props.disabled).toBe(false)
    expect(testButton()).toBeUndefined()
  })

  it.each(['denied', 'prompt', 'unsupported'] as const)('keeps the stored enable preference while showing %s permission as off on load', async (permission) => {
    localStorage.setItem(storageKey, '1')
    notifications.permission.mockResolvedValue(permission)
    await mount()
    expect(localStorage.getItem(storageKey)).toBe('1')
    expect(isSystemNotificationsEnabled()).toBe(true)
    expect(notificationSwitch().props.checked).toBe(false)
    expect(notificationSwitch().props.disabled).toBe(permission === 'unsupported')
    expect(testButton()).toBeUndefined()
    expect(notifications.request).not.toHaveBeenCalled()
  })

  it('keeps an explicit disabled choice even when permission is already granted', async () => {
    notifications.permission.mockResolvedValue('granted')
    await mount()
    expect(localStorage.getItem(storageKey)).toBe('0')
    expect(notificationSwitch().props.checked).toBe(false)
    expect(notifications.request).not.toHaveBeenCalled()
  })

  it('keeps the test notification callback and failure feedback', async () => {
    localStorage.setItem(storageKey, '1')
    notifications.permission.mockResolvedValue('granted')
    notifications.show.mockResolvedValue(false)
    await mount()
    testButton()!.props.onClick!()
    await vi.waitFor(() => expect(message('alert')).toBe('systemNotificationTestFailed'))
    expect(notifications.show).toHaveBeenCalledWith({ key: expect.stringMatching(/^test:/), title: 'systemNotificationTestTitle', status: 'idle', force: true })
    expect(notificationSwitch().props.checked).toBe(true)
    expect(localStorage.getItem(storageKey)).toBe('1')
    expect(testButton()!.props.disabled).toBe(false)
  })
})
