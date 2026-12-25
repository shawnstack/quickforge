import { readStore } from '../storage.mjs'
import { normalizeModelReference } from '../model-catalog.mjs'

export const NEXT_INTENTS_SETTINGS_KEY = 'next-intent-settings'

export const NEXT_INTENTS_MODES = Object.freeze(['auto', 'sidecar', 'rules'])

export const DEFAULT_NEXT_INTENTS_SETTINGS = Object.freeze({
  enabled: true,
  mode: 'auto',
  inlineEnabled: true,
  pillsEnabled: true,
  modelRef: null,
})

const VALID_MODES = new Set(NEXT_INTENTS_MODES)

let nextIntentsSettingsRevision = 1
let cachedNextIntentsSettings = { ...DEFAULT_NEXT_INTENTS_SETTINGS }
let cachedNextIntentsLoaded = false

/** Return the monotonic revision bumped whenever next-intent settings change. */
export function getNextIntentsSettingsRevision() {
  return nextIntentsSettingsRevision
}

/** Bump revision and refresh the synchronous cache when settings are updated via storage routes. */
export function bumpNextIntentsSettingsRevision(nextValue = undefined) {
  nextIntentsSettingsRevision += 1
  if (nextValue !== undefined) {
    cachedNextIntentsSettings = normalizeNextIntentsSettings(nextValue)
    cachedNextIntentsLoaded = true
  } else {
    cachedNextIntentsLoaded = false
  }
  return nextIntentsSettingsRevision
}

/** Return the latest in-memory normalized next-intent settings synchronously. */
export function getCachedNextIntentsSettings() {
  return cachedNextIntentsSettings
}

/** Whether the in-memory settings cache has been hydrated from storage. */
export function isNextIntentsSettingsCacheLoaded() {
  return cachedNextIntentsLoaded
}

/** Normalize persisted or client-supplied next-intent settings. */
export function normalizeNextIntentsSettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...DEFAULT_NEXT_INTENTS_SETTINGS }
  }
  const mode = typeof value.mode === 'string' && VALID_MODES.has(value.mode)
    ? value.mode
    : DEFAULT_NEXT_INTENTS_SETTINGS.mode
  return {
    enabled: value.enabled !== false,
    mode,
    inlineEnabled: value.inlineEnabled !== false,
    pillsEnabled: value.pillsEnabled !== false,
    modelRef: normalizeModelReference(value.modelRef),
  }
}

/** Read normalized next-intent settings from the settings store and refresh the cache. */
export async function readNextIntentsSettings() {
  try {
    const store = await readStore('settings')
    cachedNextIntentsSettings = normalizeNextIntentsSettings(store?.[NEXT_INTENTS_SETTINGS_KEY])
    cachedNextIntentsLoaded = true
    return cachedNextIntentsSettings
  } catch {
    return { ...DEFAULT_NEXT_INTENTS_SETTINGS }
  }
}

/** Whether at least one presentation carrier (inline prediction or suggestion pills) is enabled. */
export function hasActiveNextIntentsCarrier(settings) {
  const normalized = normalizeNextIntentsSettings(settings)
  return normalized.enabled && (normalized.inlineEnabled || normalized.pillsEnabled)
}

/** Whether the system prompt should instruct the main model to append a <next> trailer. */
export function isNextIntentsPromptEnabled(settings) {
  const normalized = normalizeNextIntentsSettings(settings)
  return hasActiveNextIntentsCarrier(normalized) && normalized.mode === 'auto'
}
