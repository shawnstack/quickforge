import { describe, expect, it } from 'vitest'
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
  DEFAULT_APPEARANCE_SETTINGS,
  getCurrentTheme,
  loadAppearanceSettings,
  normalizeAppearanceSettings,
  saveAppearanceSettings,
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
    // Legacy `keepRecentTurns` / `minSourceChars` in stored settings are dropped
    // by the normalizer: the cut is anchored to the compaction point now.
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
      showContextUsage: false,
      showConversationTrace: false,
    })

    const empty = createStorage()
    await expect(loadToolDisplaySettings(empty.storage)).resolves.toEqual(DEFAULT_TOOL_DISPLAY_SETTINGS)

    // legacy / 已移除字段（showToolDetails / expandToolsByDefault / expandToolDetailsByDefault）
    // 与已固化为常量的 expandProcessStageByDefault 一律当作未知字段丢弃。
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

    // 非法 toolDisplayMode 回默认。
    const invalid = createStorage({
      'tool-display-settings': { toolDisplayMode: 'expanded' },
    })
    await expect(loadToolDisplaySettings(invalid.storage)).resolves.toEqual(DEFAULT_TOOL_DISPLAY_SETTINGS)

    // 老数据里存过的 expandProcessStageByDefault（无论 true/false）都不再进入归一化结果。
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
    // 轨迹入口默认关闭：没存过、存了非布尔、存了字符串 'true'，都不能让它自己打开。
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
    // 设置页三处开关共用同一条保存，且 saveToolDisplaySettings 对缺失字段一律回默认、
    // 从不与磁盘旧值合并——所以调用方（设置页）必须把三项一起传全。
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
    // 把这条契约钉死：如果哪天有人把 save 改成「读-改-写合并」，这里会红。
    // 合并会带来经典的并发覆盖问题（整表读出再写回，吞掉另一处刚写的字段）。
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
    // 顶栏的轨迹入口靠订阅即时显隐。保存失败（服务不可达）时缓存必须纹丝不动、也不通知，
    // 否则界面会显示「已关闭」而实际没存。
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
    // 退订后不再收到通知。
    notified = 0
    await saveToolDisplaySettings(storage, { showConversationTrace: true })
    expect(notified).toBe(0)
    // 复位，避免影响同文件其它用例读到的模块缓存。
    await loadToolDisplaySettings(createStorage().storage)
  })

  it('normalizes appearance settings and is a no-op in node without document', async () => {
    expect(normalizeAppearanceSettings(undefined)).toEqual(DEFAULT_APPEARANCE_SETTINGS)
    expect(normalizeAppearanceSettings({ theme: 'dark' })).toEqual({ theme: 'dark' })
    expect(normalizeAppearanceSettings({ theme: 'system' })).toEqual({ theme: 'light' })
    expect(getCurrentTheme()).toBe('light')

    const { storage, values } = createStorage({ 'appearance-settings': { theme: 'dark' } })
    await expect(loadAppearanceSettings(storage)).resolves.toEqual({ theme: 'dark' })
    await saveAppearanceSettings(storage, { theme: 'dark' })
    expect(values.get('appearance-settings')).toEqual({ theme: 'dark' })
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
})
