import { atomicUpdate, readStore } from '../storage.mjs'

export const DREAMING_SETTINGS_KEY = 'dreaming-settings'

export const DEFAULT_DREAMING_SETTINGS = Object.freeze({
  enabled: true,
  executeTime: '03:00',
  modelRef: null,
  allowSensitive: true,
  contentLanguage: 'auto',
  nextRunAt: null,
  lastRunAt: null,
})

const CONTENT_LANGUAGES = new Set(['auto', 'zh', 'en'])

function normalizeContentLanguage(value) {
  return CONTENT_LANGUAGES.has(value) ? value : DEFAULT_DREAMING_SETTINGS.contentLanguage
}

function normalizeExecuteTime(value) {
  const match = /^(\d{1,2}):(\d{1,2})$/.exec(String(value || '').trim())
  if (!match) return DEFAULT_DREAMING_SETTINGS.executeTime
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours > 23 || minutes > 59) return DEFAULT_DREAMING_SETTINGS.executeTime
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

function normalizeModelRef(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value
}

function normalizeTimestamp(value) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

export function normalizeDreamingSettings(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  return {
    enabled: source.enabled === undefined ? DEFAULT_DREAMING_SETTINGS.enabled : source.enabled === true,
    executeTime: normalizeExecuteTime(source.executeTime),
    modelRef: normalizeModelRef(source.modelRef),
    allowSensitive: source.allowSensitive !== false,
    contentLanguage: normalizeContentLanguage(source.contentLanguage),
    nextRunAt: normalizeTimestamp(source.nextRunAt),
    lastRunAt: normalizeTimestamp(source.lastRunAt),
  }
}

export async function readDreamingSettings() {
  const settings = await readStore('settings')
  return normalizeDreamingSettings(settings?.[DREAMING_SETTINGS_KEY])
}

/**
 * Partial update on top of the normalized current value. `nextRunAt`/`lastRunAt`
 * are written by the runner, so they must survive a settings-page save that
 * only carries the user-visible fields.
 */
export async function saveDreamingSettings(patch) {
  let saved = null
  await atomicUpdate('settings', (data) => {
    const current = normalizeDreamingSettings(data?.[DREAMING_SETTINGS_KEY])
    saved = normalizeDreamingSettings({ ...current, ...(patch && typeof patch === 'object' ? patch : {}) })
    return { ...data, [DREAMING_SETTINGS_KEY]: saved }
  })
  return saved
}
