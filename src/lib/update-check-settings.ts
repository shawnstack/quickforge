import type { AppStorage } from '@/storage'

const UPDATE_CHECK_SETTINGS_KEY = 'update-check-settings'

export type UpdateCheckFrequency = 'startup' | 'daily' | 'weekly' | 'off'

type UpdateCheckSettings = {
  frequency: UpdateCheckFrequency
  lastCheckAt: string | null
  ignoredVersion: string | null
}

export const DEFAULT_UPDATE_CHECK_SETTINGS: UpdateCheckSettings = {
  frequency: 'startup',
  lastCheckAt: null,
  ignoredVersion: null,
}

export function normalizeUpdateCheckSettings(value: unknown): UpdateCheckSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_UPDATE_CHECK_SETTINGS }
  const settings = value as Partial<UpdateCheckSettings>
  const validFrequencies: UpdateCheckFrequency[] = ['startup', 'daily', 'weekly', 'off']
  const frequency = validFrequencies.includes(settings.frequency as UpdateCheckFrequency)
    ? (settings.frequency as UpdateCheckFrequency)
    : DEFAULT_UPDATE_CHECK_SETTINGS.frequency
  return {
    frequency,
    lastCheckAt: typeof settings.lastCheckAt === 'string' ? settings.lastCheckAt : null,
    ignoredVersion: typeof settings.ignoredVersion === 'string' ? settings.ignoredVersion : null,
  }
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Decide whether a background update check should run at startup, based on the
 * configured frequency and the timestamp of the last successful check.
 */
export function shouldCheckAtStartup(settings: UpdateCheckSettings, now = Date.now()): boolean {
  switch (settings.frequency) {
    case 'off':
      return false
    case 'startup':
      return true
    case 'daily':
    case 'weekly': {
      if (!settings.lastCheckAt) return true
      const last = Date.parse(settings.lastCheckAt)
      if (Number.isNaN(last)) return true
      const interval = settings.frequency === 'daily' ? DAY_MS : 7 * DAY_MS
      return now - last >= interval
    }
    default:
      return false
  }
}

export async function loadUpdateCheckSettings(storage: AppStorage): Promise<UpdateCheckSettings> {
  return normalizeUpdateCheckSettings(await storage.settings.get<unknown>(UPDATE_CHECK_SETTINGS_KEY))
}

const pendingWrites = new WeakMap<AppStorage, Promise<void>>()

/** 同一实例的检查时间、检查频率和忽略版本按提交顺序合并，避免互相覆盖。 */
export function saveUpdateCheckSettings(storage: AppStorage, patch: Partial<UpdateCheckSettings>): Promise<void> {
  const previous = pendingWrites.get(storage) ?? Promise.resolve()
  const write = previous.then(async () => {
    const settings = await loadUpdateCheckSettings(storage)
    await storage.settings.set(UPDATE_CHECK_SETTINGS_KEY, normalizeUpdateCheckSettings({ ...settings, ...patch }))
  })
  pendingWrites.set(storage, write.catch(() => {}))
  return write
}
