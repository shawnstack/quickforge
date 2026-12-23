import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_AUTO_ARCHIVE_SETTINGS,
  loadAutoArchiveSettings,
  normalizeAutoArchiveSettings,
  saveAutoArchiveSettings,
} from '../../src/lib/auto-archive-settings'
import {
  DEFAULT_AUTO_COMPACT_SETTINGS,
  loadAutoCompactSettings,
  normalizeAutoCompactSettings,
  saveAutoCompactSettings,
} from '../../src/lib/auto-compact-settings'
import {
  DEFAULT_GOAL_SETTINGS,
  loadGoalSettings,
  normalizeGoalSettings,
  saveGoalSettings,
} from '../../src/lib/goal-settings'
import {
  DEFAULT_MEMORY_SETTINGS,
  loadMemorySettings,
  normalizeMemorySettings,
  saveMemorySettings,
} from '../../src/lib/memory-settings'
import {
  applyAppearanceSettings,
  CHAT_CONTENT_WIDTH_MAX_WIDTH,
  DEFAULT_APPEARANCE_SETTINGS,
  getCachedAppearanceSettings,
  getCurrentChatContentWidth,
  getCurrentTheme,
  loadAndApplyAppearanceSettings,
  loadAppearanceSettings,
  normalizeAppearanceSettings,
  saveAppearanceSettings,
  subscribeAppearanceSettings,
} from '../../src/lib/appearance-settings'
import {
  DEFAULT_FONT_SIZE_SETTINGS,
  getCodeFontMetrics,
  getTerminalFontMetrics,
  loadFontSizeSettings,
  normalizeFontSizeSettings,
  saveFontSizeSettings,
} from '../../src/lib/font-size-settings'
import {
  DEFAULT_TOOL_DISPLAY_SETTINGS,
  getCachedToolDisplaySettings,
  loadToolDisplaySettings,
  saveToolDisplaySettings,
  subscribeToolDisplaySettings,
} from '../../src/lib/tool-display-settings'
import {
  DEFAULT_UPDATE_CHECK_SETTINGS,
  loadUpdateCheckSettings,
  normalizeUpdateCheckSettings,
  saveUpdateCheckSettings,
  shouldCheckAtStartup,
} from '../../src/lib/update-check-settings'

type FakeStorage = {
  settings: {
    get: <T>(key: string) => Promise<T | undefined>
    set: (key: string, value: unknown) => Promise<void>
  }
}

function createStorage(initial: Record<string, unknown> = {}) {
  const values = new Map(Object.entries(initial))
  const storage: FakeStorage = {
    settings: {
      get: async <T,>(key: string) => values.get(key) as T | undefined,
      set: async (key: string, value: unknown) => {
        values.set(key, value)
      },
    },
  }
  return { storage, values }
}

describe('settings normalizers', () => {
  it('normalizes, loads, and saves auto archive settings with disabled by default', async () => {
    expect(normalizeAutoArchiveSettings(undefined)).toEqual(DEFAULT_AUTO_ARCHIVE_SETTINGS)
    expect(normalizeAutoArchiveSettings({})).toEqual({ enabled: false })
    expect(normalizeAutoArchiveSettings({ enabled: true })).toEqual({ enabled: true })
    expect(normalizeAutoArchiveSettings({ enabled: 'true' })).toEqual({ enabled: false })

    const { storage, values } = createStorage({ 'auto-archive-settings': { enabled: true } })
    await expect(loadAutoArchiveSettings(storage)).resolves.toEqual({ enabled: true })
    await saveAutoArchiveSettings(storage, { enabled: false })
    expect(values.get('auto-archive-settings')).toEqual({ enabled: false })
  })

  it('normalizes auto compact settings with defaults, clamps, and booleans', () => {
    expect(normalizeAutoCompactSettings(null)).toEqual(DEFAULT_AUTO_COMPACT_SETTINGS)
    expect(normalizeAutoCompactSettings({})).toEqual({
      enabled: true,
      thresholdPercent: 80,
    })
    expect(normalizeAutoCompactSettings({ enabled: false })).toEqual({
      enabled: false,
      thresholdPercent: 80,
    })
    expect(normalizeAutoCompactSettings({
      enabled: true,
      thresholdPercent: 99.7,
    })).toEqual({
      enabled: true,
      thresholdPercent: 95,
    })
    expect(normalizeAutoCompactSettings({ thresholdPercent: 49.2, keepRecentTurns: 20.4, minSourceChars: -1 })).toMatchObject({
      thresholdPercent: 50,
    })
    expect(normalizeAutoCompactSettings({ keepRecentTurns: 7 })).not.toHaveProperty('keepRecentTurns')
  })

  it('loads and saves normalized auto compact settings', async () => {
    const { storage, values } = createStorage({
      'auto-compact-settings': { enabled: true, thresholdPercent: 120, keepRecentTurns: 3, minSourceChars: 100, requireConfirmation: false },
    })

    await expect(loadAutoCompactSettings(storage)).resolves.toMatchObject({ thresholdPercent: 95 })
    await saveAutoCompactSettings(storage, { enabled: true, thresholdPercent: 60.8 })
    expect(values.get('auto-compact-settings')).toEqual({
      enabled: true,
      thresholdPercent: 61,
    })
  })

  it('normalizes, loads, and saves goal settings with defaults, clamps, and load/save roundtrip', async () => {
    expect(normalizeGoalSettings(undefined)).toEqual(DEFAULT_GOAL_SETTINGS)
    expect(normalizeGoalSettings(null)).toEqual({ maxIterations: 20 })
    expect(normalizeGoalSettings({})).toEqual({ maxIterations: 20 })
    expect(normalizeGoalSettings({ maxIterations: 0 })).toEqual({ maxIterations: 1 })
    expect(normalizeGoalSettings({ maxIterations: 120.6 })).toEqual({ maxIterations: 100 })
    expect(normalizeGoalSettings({ maxIterations: 'bad' })).toEqual({ maxIterations: 20 })

    const { storage, values } = createStorage({ 'goal-settings': { maxIterations: 50 } })
    await expect(loadGoalSettings(storage)).resolves.toEqual({ maxIterations: 50 })
    await expect(loadGoalSettings(createStorage().storage)).resolves.toEqual(DEFAULT_GOAL_SETTINGS)
    await saveGoalSettings(storage, { maxIterations: 250 })
    expect(values.get('goal-settings')).toEqual({ maxIterations: 100 })
  })

  it('normalizes, loads, and saves memory settings', async () => {
    expect(normalizeMemorySettings(undefined)).toEqual(DEFAULT_MEMORY_SETTINGS)
    expect(normalizeMemorySettings({})).toEqual({ enabled: true })
    expect(normalizeMemorySettings({ enabled: false })).toEqual({ enabled: false })

    const { storage, values } = createStorage({ 'memory-settings': { enabled: false } })
    await expect(loadMemorySettings(storage)).resolves.toEqual({ enabled: false })
    await saveMemorySettings(storage, { enabled: true })
    expect(values.get('memory-settings')).toEqual({ enabled: true })
  })

  it('normalizes, loads, and saves tool display settings, dropping the retired expand-stage field', async () => {
    expect(DEFAULT_TOOL_DISPLAY_SETTINGS).toEqual({
      toolDisplayMode: 'compact',
      showContextUsage: true,
      showConversationTrace: false,
    })

    const empty = createStorage()
    await expect(loadToolDisplaySettings(empty.storage)).resolves.toEqual(DEFAULT_TOOL_DISPLAY_SETTINGS)
    await saveToolDisplaySettings(empty.storage, { showContextUsage: false })
    await expect(loadToolDisplaySettings(empty.storage)).resolves.toMatchObject({ showContextUsage: false })

    const legacy = createStorage({
      'tool-display-settings': {
        showToolDetails: true,
        expandToolsByDefault: true,
        expandToolDetailsByDefault: true,
        expandProcessStageByDefault: false,
        showContextUsage: true,
      },
    })
    await expect(loadToolDisplaySettings(legacy.storage)).resolves.toEqual({
      toolDisplayMode: 'compact',
      showContextUsage: true,
      showConversationTrace: false,
    })

    const invalid = createStorage({
      'tool-display-settings': { toolDisplayMode: 'expanded' },
    })
    await expect(loadToolDisplaySettings(invalid.storage)).resolves.toEqual(DEFAULT_TOOL_DISPLAY_SETTINGS)

    for (const stale of [true, false]) {
      const storage = createStorage({ 'tool-display-settings': { expandProcessStageByDefault: stale } })
      await expect(loadToolDisplaySettings(storage.storage)).resolves.toEqual(DEFAULT_TOOL_DISPLAY_SETTINGS)
    }

    await saveToolDisplaySettings(legacy.storage, {
      toolDisplayMode: 'detailed',
      showContextUsage: true,
    })
    expect(legacy.values.get('tool-display-settings')).toEqual({
      toolDisplayMode: 'detailed',
      showContextUsage: true,
      showConversationTrace: false,
    })
  })

  it('keeps the conversation trace entry off by default and only accepts a real true', async () => {
    for (const stored of [undefined, null, {}, { showConversationTrace: 1 }, { showConversationTrace: 'true' }]) {
      const { storage } = createStorage(stored === undefined ? {} : { 'tool-display-settings': stored })
      const loaded = await loadToolDisplaySettings(storage)
      expect(loaded.showConversationTrace).toBe(false)
      expect(getCachedToolDisplaySettings().showConversationTrace).toBe(false)
    }

    const enabled = createStorage({ 'tool-display-settings': { showConversationTrace: true } })
    await expect(loadToolDisplaySettings(enabled.storage)).resolves.toMatchObject({ showConversationTrace: true })
    expect(getCachedToolDisplaySettings().showConversationTrace).toBe(true)
  })

  it('saves the conversation trace switch without dropping its sibling tool display fields', async () => {
    const { storage, values } = createStorage({
      'tool-display-settings': { toolDisplayMode: 'detailed', showContextUsage: true },
    })
    const loaded = await loadToolDisplaySettings(storage)
    await saveToolDisplaySettings(storage, { ...loaded, showConversationTrace: true })
    expect(values.get('tool-display-settings')).toEqual({
      toolDisplayMode: 'detailed',
      showContextUsage: true,
      showConversationTrace: true,
    })
  })

  it('treats a partial save as "missing fields go back to default", never a merge with stored data', async () => {
    const { storage, values } = createStorage({
      'tool-display-settings': { toolDisplayMode: 'detailed', showContextUsage: true, showConversationTrace: true },
    })
    await loadToolDisplaySettings(storage)
    await saveToolDisplaySettings(storage, { showContextUsage: false })
    expect(values.get('tool-display-settings')).toEqual({
      toolDisplayMode: 'compact',
      showContextUsage: false,
      showConversationTrace: false,
    })
    await loadToolDisplaySettings(createStorage().storage)
  })

  it('notifies tool display subscribers only after a save actually persisted', async () => {
    const { storage, values } = createStorage({ 'tool-display-settings': { showConversationTrace: true } })
    await loadToolDisplaySettings(storage)
    expect(getCachedToolDisplaySettings().showConversationTrace).toBe(true)

    let notified = 0
    const unsubscribe = subscribeToolDisplaySettings(() => { notified += 1 })
    try {
      const failing = {
        settings: {
          get: storage.settings.get,
          set: async () => { throw new Error('offline') },
        },
      } as unknown as typeof storage
      await expect(saveToolDisplaySettings(failing, { showConversationTrace: false })).rejects.toThrow('offline')
      expect(getCachedToolDisplaySettings().showConversationTrace).toBe(true)
      expect(notified).toBe(0)

      notified = 0
      await saveToolDisplaySettings(storage, { showConversationTrace: false })
      expect(values.get('tool-display-settings')).toMatchObject({ showConversationTrace: false })
      expect(getCachedToolDisplaySettings().showConversationTrace).toBe(false)
      expect(notified).toBe(1)
    } finally {
      unsubscribe()
    }
    notified = 0
    await saveToolDisplaySettings(storage, { showConversationTrace: true })
    expect(notified).toBe(0)
    await loadToolDisplaySettings(createStorage().storage)
  })

  it('normalizes appearance settings and is a no-op in node without document', async () => {
    expect(DEFAULT_APPEARANCE_SETTINGS.contentWidth).toBe('wide')
    expect(CHAT_CONTENT_WIDTH_MAX_WIDTH).toEqual({ standard: '56rem', wide: '72rem' })
    expect(normalizeAppearanceSettings(undefined)).toEqual(DEFAULT_APPEARANCE_SETTINGS)
    expect(normalizeAppearanceSettings({ theme: 'dark' })).toEqual({ theme: 'dark', contentWidth: 'wide' })
    expect(normalizeAppearanceSettings({ theme: 'dark', contentWidth: 'standard' })).toEqual({ theme: 'dark', contentWidth: 'standard' })
    expect(normalizeAppearanceSettings({ theme: 'system', contentWidth: 'ultra' })).toEqual({ theme: 'light', contentWidth: 'wide' })
    expect(getCurrentTheme()).toBe('light')
    expect(getCurrentChatContentWidth()).toBe('wide')

    const { storage, values } = createStorage({ 'appearance-settings': { theme: 'dark', contentWidth: 'wide' } })
    await expect(loadAppearanceSettings(storage)).resolves.toEqual({ theme: 'dark', contentWidth: 'wide' })
    await saveAppearanceSettings(storage, { theme: 'dark', contentWidth: 'wide' })
    expect(values.get('appearance-settings')).toEqual({ theme: 'dark', contentWidth: 'wide' })
  })

  it('applies chat content width to DOM, broadcasts updates, and ignores stale late responses', async () => {
    const classes = new Set<string>()
    const attrs = new Map<string, string>()
    const props = new Map<string, string>()
    vi.stubGlobal('document', {
      documentElement: {
        classList: {
          toggle: (name: string, force?: boolean) => {
            if (force) classes.add(name)
            else classes.delete(name)
          },
          contains: (name: string) => classes.has(name),
        },
        style: {
          setProperty: (key: string, value: string) => { props.set(key, value) },
        },
        setAttribute: (key: string, value: string) => { attrs.set(key, value) },
        getAttribute: (key: string) => attrs.get(key) ?? null,
      },
      querySelector: () => null,
    })

    const notifications: Array<ReturnType<typeof getCachedAppearanceSettings>> = []
    const unsubscribe = subscribeAppearanceSettings(() => {
      notifications.push(getCachedAppearanceSettings())
    })

    try {
      expect(getCurrentChatContentWidth()).toBe('wide')
      applyAppearanceSettings({ contentWidth: 'standard' })
      expect(getCurrentChatContentWidth()).toBe('standard')
      applyAppearanceSettings({ theme: 'dark' })
      expect(getCurrentTheme()).toBe('dark')
      expect(getCurrentChatContentWidth()).toBe('wide')
      expect(props.get('--quickforge-chat-content-max-width')).toBe(CHAT_CONTENT_WIDTH_MAX_WIDTH.wide)
      expect(attrs.get('data-chat-content-width')).toBe('wide')

      let resolveSlowSave!: () => void
      let resolveFastSave!: () => void
      let saveCall = 0
      const raceStorage: FakeStorage = {
        settings: {
          get: async () => ({ theme: 'light', contentWidth: 'standard' }) as never,
          set: () => new Promise<void>((resolve) => {
            saveCall += 1
            if (saveCall === 1) resolveSlowSave = resolve
            else resolveFastSave = resolve
          }),
        },
      }

      const firstSave = saveAppearanceSettings(raceStorage, { theme: 'light', contentWidth: 'standard' })
      const secondSave = saveAppearanceSettings(raceStorage, { theme: 'dark', contentWidth: 'wide' })
      resolveFastSave()
      await secondSave
      expect(getCachedAppearanceSettings()).toEqual({ theme: 'dark', contentWidth: 'wide' })
      expect(props.get('--quickforge-chat-content-max-width')).toBe(CHAT_CONTENT_WIDTH_MAX_WIDTH.wide)

      const countBeforeStale = notifications.length
      resolveSlowSave()
      await firstSave
      expect(getCachedAppearanceSettings()).toEqual({ theme: 'dark', contentWidth: 'wide' })
      expect(props.get('--quickforge-chat-content-max-width')).toBe(CHAT_CONTENT_WIDTH_MAX_WIDTH.wide)
      expect(attrs.get('data-chat-content-width')).toBe('wide')
      expect(notifications.length).toBe(countBeforeStale)

      let resolveStaleLoad!: (value: unknown) => void
      const staleLoadStorage: FakeStorage = {
        settings: {
          get: <T,>() => new Promise<T>((resolve) => { resolveStaleLoad = resolve as (value: unknown) => void }),
          set: async () => undefined,
        },
      }
      const pendingLoad = loadAndApplyAppearanceSettings(staleLoadStorage)
      await saveAppearanceSettings(createStorage().storage, { theme: 'light', contentWidth: 'wide' })
      resolveStaleLoad({ theme: 'dark', contentWidth: 'standard' })
      await expect(pendingLoad).resolves.toEqual({ theme: 'light', contentWidth: 'wide' })
      expect(getCachedAppearanceSettings()).toEqual({ theme: 'light', contentWidth: 'wide' })
      expect(props.get('--quickforge-chat-content-max-width')).toBe(CHAT_CONTENT_WIDTH_MAX_WIDTH.wide)
    } finally {
      unsubscribe()
      vi.unstubAllGlobals()
    }
  })

  it('normalizes font size settings with rounding, clamps, and legacy keys', async () => {
    expect(normalizeFontSizeSettings(null)).toEqual(DEFAULT_FONT_SIZE_SETTINGS)
    expect(normalizeFontSizeSettings({ interfaceFontSizePx: 11, messageFontSizePx: 18.6 })).toEqual({
      interfaceFontSizePx: 12,
      messageFontSizePx: 18,
    })
    expect(normalizeFontSizeSettings({ interfaceFontSizePx: 'bad', messageFontSizePx: Number.NaN })).toEqual({
      interfaceFontSizePx: DEFAULT_FONT_SIZE_SETTINGS.interfaceFontSizePx,
      messageFontSizePx: DEFAULT_FONT_SIZE_SETTINGS.messageFontSizePx,
    })
    expect(normalizeFontSizeSettings({ baseFontSizePx: 16, bodyFontSizePx: 13, messageFontSizePx: 20 })).toEqual({
      interfaceFontSizePx: 16,
      messageFontSizePx: 18,
    })
    expect(getCodeFontMetrics(14)).toEqual({ fontSize: 13, lineHeight: 20 })
    expect(getCodeFontMetrics(18)).toEqual({ fontSize: 17, lineHeight: 26 })
    expect(getTerminalFontMetrics(14)).toEqual({ fontSize: 12, lineHeight: 1.2 })
    expect(getTerminalFontMetrics(18)).toEqual({ fontSize: 16, lineHeight: 1.2 })

    const { storage, values } = createStorage({ 'font-size-settings': { baseFontSizePx: 20 } })
    await expect(loadFontSizeSettings(storage)).resolves.toEqual(DEFAULT_FONT_SIZE_SETTINGS)
    expect(values.get('font-size-settings')).toEqual(DEFAULT_FONT_SIZE_SETTINGS)
    expect(values.get('font-size-settings-force-13px-v1')).toBe(true)

    const migrated = createStorage({
      'font-size-settings-force-13px-v1': true,
      'font-size-settings': { baseFontSizePx: 20 },
    })
    await expect(loadFontSizeSettings(migrated.storage)).resolves.toMatchObject({ interfaceFontSizePx: 18 })
    await saveFontSizeSettings(migrated.storage, { interfaceFontSizePx: 13.7, messageFontSizePx: 21 })
    expect(migrated.values.get('font-size-settings')).toEqual({ interfaceFontSizePx: 14, messageFontSizePx: 18 })
  })

  it('normalizes update check settings and decides startup checks', async () => {
    const now = Date.parse('2026-01-08T00:00:00.000Z')
    expect(normalizeUpdateCheckSettings(undefined)).toEqual(DEFAULT_UPDATE_CHECK_SETTINGS)
    expect(normalizeUpdateCheckSettings({ frequency: 'daily', lastCheckAt: 'x', ignoredVersion: 123 })).toEqual({
      frequency: 'daily',
      lastCheckAt: 'x',
      ignoredVersion: null,
    })
    expect(normalizeUpdateCheckSettings({ frequency: 'never' })).toEqual(DEFAULT_UPDATE_CHECK_SETTINGS)

    expect(shouldCheckAtStartup({ frequency: 'off', lastCheckAt: null, ignoredVersion: null }, now)).toBe(false)
    expect(shouldCheckAtStartup({ frequency: 'startup', lastCheckAt: null, ignoredVersion: null }, now)).toBe(true)
    expect(shouldCheckAtStartup({ frequency: 'daily', lastCheckAt: null, ignoredVersion: null }, now)).toBe(true)
    expect(shouldCheckAtStartup({ frequency: 'daily', lastCheckAt: 'invalid', ignoredVersion: null }, now)).toBe(true)
    expect(shouldCheckAtStartup({ frequency: 'daily', lastCheckAt: '2026-01-07T12:00:00.000Z', ignoredVersion: null }, now)).toBe(false)
    expect(shouldCheckAtStartup({ frequency: 'daily', lastCheckAt: '2026-01-06T23:59:59.000Z', ignoredVersion: null }, now)).toBe(true)
    expect(shouldCheckAtStartup({ frequency: 'weekly', lastCheckAt: '2026-01-02T00:00:00.000Z', ignoredVersion: null }, now)).toBe(false)
    expect(shouldCheckAtStartup({ frequency: 'weekly', lastCheckAt: '2026-01-01T00:00:00.000Z', ignoredVersion: null }, now)).toBe(true)

    const { storage, values } = createStorage({ 'update-check-settings': { frequency: 'weekly', ignoredVersion: '1.2.3' } })
    await expect(loadUpdateCheckSettings(storage)).resolves.toEqual({ frequency: 'weekly', lastCheckAt: null, ignoredVersion: '1.2.3' })
    await saveUpdateCheckSettings(storage, { frequency: 'off', lastCheckAt: '2026-01-01T00:00:00.000Z', ignoredVersion: null })
    expect(values.get('update-check-settings')).toEqual({ frequency: 'off', lastCheckAt: '2026-01-01T00:00:00.000Z', ignoredVersion: null })
  })

  it('并发记录检查时间、忽略版本和切换频率时，保留各字段及最后一次选择', async () => {
    const { storage } = createStorage({})
    const lastCheckAt = '2026-01-02T00:00:00.000Z'
    await Promise.all([
      saveUpdateCheckSettings(storage, { frequency: 'daily' }),
      saveUpdateCheckSettings(storage, { lastCheckAt }),
      saveUpdateCheckSettings(storage, { ignoredVersion: '2.4.0' }),
      saveUpdateCheckSettings(storage, { frequency: 'weekly' }),
    ])
    expect(await loadUpdateCheckSettings(storage)).toEqual({ frequency: 'weekly', lastCheckAt, ignoredVersion: '2.4.0' })
  })
})
