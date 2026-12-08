import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import type { SystemNotificationPermission } from '../../src/lib/system-notifications'

// Exercise the new tab's rendered callbacks and real persistence without a DOM dependency.
const harness = vi.hoisted(() => ({ states: [] as unknown[], refs: [] as { current: unknown }[], cursor: 0, refCursor: 0, effects: [] as (() => void)[] }))
const notifications = vi.hoisted(() => ({
  permission: vi.fn<() => Promise<SystemNotificationPermission>>(),
  request: vi.fn<() => Promise<SystemNotificationPermission>>(),
  show: vi.fn(async () => true),
}))
const settings = vi.hoisted(() => ({ saveToolDisplay: vi.fn(), saveAutoCompact: vi.fn() }))
// 可控的工具展示设置加载：默认立即返回；需要构造「加载晚到」时序的用例自行替换实现。
const toolDisplay = vi.hoisted(() => ({
  load: vi.fn<() => Promise<unknown>>(),
  cached: { toolDisplayMode: 'detailed', showContextUsage: false, showConversationTrace: false } as Record<string, unknown>,
}))
// 自动压缩同理：重载带回与首屏不同的阈值，才能证明「别的分组照常刷新」。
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
  it('preserves loaded sibling settings when rendered callbacks save a toggle', async () => {
    await mount()
    settingsSwitch('showContextUsage').props.onChange!(true)
    expect(settings.saveToolDisplay).toHaveBeenCalledWith({}, { toolDisplayMode: 'detailed', showContextUsage: true, showConversationTrace: false })
    settingsSwitch('autoCompactEnabled').props.onChange!(false)
    expect(settings.saveAutoCompact).toHaveBeenCalledWith({}, { enabled: false, thresholdPercent: 90 })
  })

  it('saves the conversation trace switch together with its loaded siblings', async () => {
    // 三处开关共用一条保存：拨「对话轨迹」不能把旁边两项写回默认。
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
    // 先发后到：切回 tab 触发的重载先发出并挂起；用户在它返回前拨了「对话轨迹」；
    // 旧加载随后才带着磁盘上的旧值回来——不许把它盖回去。
    await mount()
    expect(settingsSwitch('showConversationTrace').props.checked).toBe(false)

    // 其余三项立即返回，只让 tool-display 这一路挂起，精确卡在 Promise.all 之前。
    let releaseToolDisplay!: (value: unknown) => void
    toolDisplay.load.mockImplementationOnce(() => new Promise((done) => { releaseToolDisplay = done }))
    // 首屏是 detailed；重载必须挂起在 Promise.all 之前，此时 compact 仍未被选中。
    expect(toolDisplayModeButtons().map((node) => node.props['aria-pressed'])).toEqual(['false', 'true'])
    reactivate()
    expect(toolDisplay.load).toHaveBeenCalledTimes(2)

    settingsSwitch('showConversationTrace').props.onChange!(true)
    expect(settings.saveToolDisplay).toHaveBeenLastCalledWith({}, { toolDisplayMode: 'detailed', showContextUsage: false, showConversationTrace: true })

    // 旧加载这才落定（越过 Promise.all 后必读一次通知权限，首屏那次已计 1）。
    releaseToolDisplay({ toolDisplayMode: 'compact', showContextUsage: false, showConversationTrace: false })
    await vi.waitFor(() => expect(notifications.permission).toHaveBeenCalledTimes(2))

    // 用户编辑过 tool-display 这一组：整组让位，旧加载带来的值一个都不写。
    // 「对话轨迹」保持用户刚拨的开启，工具显示模式也保持首屏的详细而不是被改成简洁。
    expect(settingsSwitch('showConversationTrace').props.checked).toBe(true)
    expect(toolDisplayModeButtons().map((node) => node.props['aria-pressed'])).toEqual(['false', 'true'])
    expect(message('alert')).toBe('')
  })

  it('still refreshes settings the user has not touched while a stale tool display load is dropped', async () => {
    // 让位只限 tool-display 这一组；别的分组（自动压缩）要照常刷新，不能被连坐。
    await mount()
    expect(settingsSwitch('autoCompactEnabled').props.checked).toBe(true)
    let releaseToolDisplay!: (value: unknown) => void
    toolDisplay.load.mockImplementationOnce(() => new Promise((done) => { releaseToolDisplay = done }))
    // 同一份重载里，自动压缩带回一份和首屏不同的值。
    autoCompact.load.mockImplementationOnce(async () => ({ enabled: false, thresholdPercent: 50 }))
    reactivate()
    settingsSwitch('showConversationTrace').props.onChange!(true)

    releaseToolDisplay({ toolDisplayMode: 'compact', showContextUsage: false, showConversationTrace: false })
    await vi.waitFor(() => expect(settingsSwitch('autoCompactEnabled').props.checked).toBe(false))

    // 用户拨的值留下；没碰过的分组刷新到了新值。
    expect(settingsSwitch('showConversationTrace').props.checked).toBe(true)
    settingsSwitch('autoCompactEnabled').props.onChange!(true)
    expect(settings.saveAutoCompact).toHaveBeenLastCalledWith({}, { enabled: true, thresholdPercent: 50 })
  })

  it('drops a superseded reload entirely when a newer one has taken over', async () => {
    // 两次重载先后发出、先发的后到：旧的那份连兄弟设置都不许写，整份丢弃。
    await mount()
    let releaseFirst!: (value: unknown) => void
    toolDisplay.load.mockImplementationOnce(() => new Promise((done) => { releaseFirst = done }))
    reactivate()
    toolDisplay.load.mockImplementationOnce(async () => ({ toolDisplayMode: 'compact', showContextUsage: true, showConversationTrace: false }))
    reactivate()

    // 新加载已落定（每次 loadSettings 都会读一次通知权限，调用次数即已越过 Promise.all 的加载数）。
    await vi.waitFor(() => expect(notifications.permission).toHaveBeenCalledTimes(2))
    expect(toolDisplayModeButtons().map((node) => node.props['aria-pressed'])).toEqual(['true', 'false'])
    expect(settingsSwitch('showContextUsage').props.checked).toBe(true)

    // 旧加载此时才到，带着一份过时的值：不得覆盖新状态。
    releaseFirst({ toolDisplayMode: 'detailed', showContextUsage: false, showConversationTrace: false })
    // 被取代的加载没有任何可观测的完成信号（它在 Promise.all 后直接 return），
    // 留出事件循环让它彻底跑完，再确认状态纹丝未动。
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(toolDisplayModeButtons().map((node) => node.props['aria-pressed'])).toEqual(['true', 'false'])
    expect(settingsSwitch('showContextUsage').props.checked).toBe(true)
  })

  it('still refreshes the sibling settings from that reload', async () => {
    // 同一份加载里，用户没碰过的兄弟设置要照常刷新——不能为了保住一个开关把整份结果丢掉。
    await mount()
    toolDisplay.load.mockImplementationOnce(async () => ({ toolDisplayMode: 'compact', showContextUsage: true, showConversationTrace: false }))
    reactivate()
    await vi.waitFor(() => expect(toolDisplayModeButtons().map((node) => node.props['aria-pressed'])).toEqual(['true', 'false']))
    expect(settingsSwitch('showContextUsage').props.checked).toBe(true)
    expect(settingsSwitch('showConversationTrace').props.checked).toBe(false)
  })

  it('reverts the tool display switches to the persisted value when the save fails', async () => {
    // 保存失败：界面不能停在「看着已开、其实没存」，要退回缓存里的真实值并报错。
    await mount()
    settings.saveToolDisplay.mockRejectedValueOnce(new Error('offline'))
    settingsSwitch('showConversationTrace').props.onChange!(true)
    expect(settingsSwitch('showConversationTrace').props.checked).toBe(true)
    await vi.waitFor(() => expect(message('alert')).toBe('offline'))
    expect(settingsSwitch('showConversationTrace').props.checked).toBe(false)
    // 失败后镜像 ref 同步回退：紧接着再拨别的开关不会把没存成功的值捎带出去。
    settingsSwitch('showContextUsage').props.onChange!(true)
    expect(settings.saveToolDisplay).toHaveBeenLastCalledWith({}, {
      toolDisplayMode: 'detailed',
      showContextUsage: true,
      showConversationTrace: false,
    })
  })

  it('no longer renders the retired expand-process-stage-default switch', async () => {
    await mount()
    // 「工具调用列表默认展开」已固化为渲染常量，设置页不再提供开关。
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
