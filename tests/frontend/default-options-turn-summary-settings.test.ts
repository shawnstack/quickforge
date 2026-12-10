import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { harness, nodes } from './settings-react-harness'

vi.mock('@/stores/ui-store', () => ({
  useUIStore: (selector: (s: unknown) => unknown) => selector({
    workbenchScreensaver: { enabled: false },
    setWorkbenchScreensaver: () => {},
    enterWorkbenchScreensaver: () => {},
  }),
}))
vi.mock('react', async (original) => ({
  ...await original<typeof import('react')>(),
  ...(await import('./settings-react-harness')).hooks,
}))

const mocks = vi.hoisted(() => ({
  loadTurnSummary: vi.fn(),
  saveTurnSummary: vi.fn(),
}))

vi.mock('@/storage', () => ({ getAppStorage: () => ({}) }))
vi.mock('@/lib/tool-display-settings', () => ({
  loadToolDisplaySettings: async () => ({ toolDisplayMode: 'compact', showContextUsage: false, showConversationTrace: false }),
  saveToolDisplaySettings: vi.fn(),
  getCachedToolDisplaySettings: () => ({ toolDisplayMode: 'compact', showContextUsage: false, showConversationTrace: false }),
}))
vi.mock('@/lib/auto-compact-settings', () => ({
  loadAutoCompactSettings: async () => ({ enabled: true, thresholdPercent: 80 }),
  saveAutoCompactSettings: vi.fn(),
}))
vi.mock('@/lib/turn-summary-settings', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/lib/turn-summary-settings')>(),
  loadTurnSummarySettings: mocks.loadTurnSummary,
  saveTurnSummarySettings: mocks.saveTurnSummary,
}))
vi.mock('@/lib/goal-settings', () => ({ loadGoalSettings: async () => ({ maxIterations: 20 }), saveGoalSettings: vi.fn() }))
vi.mock('@/lib/auto-archive-settings', () => ({ loadAutoArchiveSettings: async () => ({ enabled: false }), saveAutoArchiveSettings: vi.fn() }))
vi.mock('@/lib/i18n', () => ({ applyAppLanguage: vi.fn(), getAppLanguage: () => 'zh', getDateLocale: () => 'zh-CN', t: (key: string) => key }))
vi.mock('@/lib/system-notifications', () => ({
  getSystemNotificationPermission: async () => 'denied',
  isSystemNotificationsEnabled: () => false,
  requestSystemNotificationPermission: vi.fn(),
  setSystemNotificationsEnabled: vi.fn(),
  showTaskSystemNotification: vi.fn(),
}))
vi.mock('@/components/ui/confirm-dialog', () => ({ showConfirm: vi.fn() }))
vi.mock('@/components/ui/info-tip', () => ({ InfoTip: () => null }))
vi.mock('@/components/settings/tabs/shared', () => ({ SettingsSelect: () => null, SettingsSwitch: () => null }))

import { DefaultOptionsSettingsTab } from '../../src/components/settings/tabs/DefaultOptionsSettingsTab'
import { SettingsSwitch } from '../../src/components/settings/tabs/shared'

function render(active?: boolean) {
  harness.begin()
  return nodes(DefaultOptionsSettingsTab(active === undefined ? undefined : { active }))
}

function numberInput(label: string) {
  return render().find((node) => node.props['aria-label'] === label)!
}

function textOf(tree: unknown): string {
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree)
  if (Array.isArray(tree)) return tree.map(textOf).join('')
  return tree && typeof tree === 'object' && 'props' in tree ? textOf((tree as { props: { children?: unknown } }).props.children) : ''
}

function switchFor(label: string) {
  const row = render().find((node) => node.props.className === 'quickforge-settings-row' && textOf(node).startsWith(label))
  return nodes(row).find((node) => node.type === SettingsSwitch)!
}

function collectCleanups(): Array<() => void> {
  const cleanups: Array<() => void> = []
  for (const effect of harness.effects) {
    const cleanup = effect()
    if (typeof cleanup === 'function') cleanups.push(cleanup)
  }
  return cleanups
}

beforeEach(() => {
  harness.reset()
  vi.clearAllMocks()
  mocks.loadTurnSummary.mockResolvedValue({ enabled: false, suggestedTurns: 20, forceTurns: 30 })
  mocks.saveTurnSummary.mockResolvedValue({ enabled: true, suggestedTurns: 20, forceTurns: 30 })
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })))
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('DefaultOptionsSettingsTab turn summary settings', () => {
  it('enables inputs when toggled, raises forceTurns when suggestedTurns exceeds it, and allows 0 to disable forceTurns', async () => {
    render()
    collectCleanups()
    await vi.waitFor(() => expect(numberInput('turnSummarySuggestedTurns')).toBeDefined())

    expect(switchFor('turnSummaryEnabled').props.checked).toBe(false)
    expect(numberInput('turnSummarySuggestedTurns').props.disabled).toBe(true)
    expect(numberInput('turnSummaryForceTurns').props.disabled).toBe(true)

    switchFor('turnSummaryEnabled').props.onChange(true)
    expect(mocks.saveTurnSummary).toHaveBeenLastCalledWith({}, { enabled: true, suggestedTurns: 20, forceTurns: 30 })
    expect(numberInput('turnSummarySuggestedTurns').props.disabled).toBe(false)

    numberInput('turnSummarySuggestedTurns').props.onInput('35')
    expect(mocks.saveTurnSummary).toHaveBeenCalledTimes(1)
    numberInput('turnSummarySuggestedTurns').props.onCommit('35')
    expect(numberInput('turnSummarySuggestedTurns').props.value).toBe('35')
    expect(numberInput('turnSummaryForceTurns').props.value).toBe('36')
    expect(mocks.saveTurnSummary).toHaveBeenLastCalledWith({}, { enabled: true, suggestedTurns: 35, forceTurns: 36 })

    numberInput('turnSummaryForceTurns').props.onInput('0')
    numberInput('turnSummaryForceTurns').props.onCommit('0')
    expect(numberInput('turnSummaryForceTurns').props.value).toBe('0')
    expect(mocks.saveTurnSummary).toHaveBeenLastCalledWith({}, { enabled: true, suggestedTurns: 35, forceTurns: 0 })
  })

  it('does not let a late initial load overwrite edits made while loading', async () => {
    let resolveLoad!: (value: { enabled: boolean; suggestedTurns: number; forceTurns: number }) => void
    mocks.loadTurnSummary.mockImplementation(
      () => new Promise((resolve) => { resolveLoad = resolve }),
    )

    render()
    collectCleanups()
    resolveLoad({ enabled: false, suggestedTurns: 20, forceTurns: 30 })
    await vi.waitFor(() => expect(numberInput('turnSummarySuggestedTurns')).toBeDefined())

    let resolveReload!: (value: { enabled: boolean; suggestedTurns: number; forceTurns: number }) => void
    mocks.loadTurnSummary.mockImplementation(
      () => new Promise((resolve) => { resolveReload = resolve }),
    )

    render(true)
    collectCleanups()
    await vi.waitFor(() => expect(typeof resolveReload).toBe('function'))
    switchFor('turnSummaryEnabled').props.onChange(true)
    numberInput('turnSummarySuggestedTurns').props.onInput('15')
    numberInput('turnSummarySuggestedTurns').props.onCommit('15')

    resolveReload({ enabled: false, suggestedTurns: 20, forceTurns: 30 })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    expect(switchFor('turnSummaryEnabled').props.checked).toBe(true)
    expect(numberInput('turnSummarySuggestedTurns').props.value).toBe('15')
  })

  it('flushes uncommitted turn number draft on unmount', async () => {
    render()
    const cleanups = collectCleanups()
    await vi.waitFor(() => expect(numberInput('turnSummarySuggestedTurns')).toBeDefined())

    switchFor('turnSummaryEnabled').props.onChange(true)
    mocks.saveTurnSummary.mockClear()

    numberInput('turnSummarySuggestedTurns').props.onInput('25')
    expect(mocks.saveTurnSummary).not.toHaveBeenCalled()

    for (const cleanup of cleanups) cleanup()
    expect(mocks.saveTurnSummary).toHaveBeenCalledTimes(1)
    expect(mocks.saveTurnSummary).toHaveBeenCalledWith({}, { enabled: true, suggestedTurns: 25, forceTurns: 30 })
  })
})
