import { useSyncExternalStore } from 'react'
import type { AppStorage } from '@/storage'
import type { ModelReference } from '@/lib/model-reference'

export const NEXT_INTENTS_SETTINGS_KEY = 'next-intent-settings'
const NEXT_INTENTS_BROADCAST_CHANNEL = 'quickforge-next-intents-settings'

export type NextIntentsMode = 'auto' | 'sidecar' | 'rules'

export type NextIntentsDisplayStyle = 'inline' | 'pills'

export type NextIntentsSettings = {
  enabled: boolean
  mode: NextIntentsMode
  displayStyle: NextIntentsDisplayStyle
  modelRef: ModelReference | null
}

export const DEFAULT_NEXT_INTENTS_SETTINGS: NextIntentsSettings = {
  enabled: true,
  mode: 'auto',
  displayStyle: 'inline',
  modelRef: null,
}

const VALID_MODES = new Set<NextIntentsMode>(['auto', 'sidecar', 'rules'])
const VALID_DISPLAY_STYLES = new Set<NextIntentsDisplayStyle>(['inline', 'pills'])

let cachedNextIntentsSettings: NextIntentsSettings = { ...DEFAULT_NEXT_INTENTS_SETTINGS }
let latestWriteSeq = 0
let latestLoadSeq = 0
let cacheVersion = 0

type NextIntentsSettingsListener = () => void
const nextIntentsSettingsListeners = new Set<NextIntentsSettingsListener>()

let broadcastChannel: BroadcastChannel | null = null

function normalizeModelRef(value: unknown): ModelReference | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const candidate = value as Record<string, unknown>
  if (candidate.source === 'custom' && typeof candidate.providerId === 'string' && typeof candidate.modelId === 'string') {
    const providerId = candidate.providerId.trim()
    const modelId = candidate.modelId.trim()
    if (!providerId || !modelId) return null
    return { version: 1, source: 'custom', providerId, modelId }
  }
  if (candidate.source === 'legacy-custom' && typeof candidate.provider === 'string' && typeof candidate.modelId === 'string') {
    const provider = candidate.provider.trim()
    const modelId = candidate.modelId.trim()
    if (!provider || !modelId) return null
    return {
      version: 1,
      source: 'legacy-custom',
      provider,
      modelId,
      ...(typeof candidate.api === 'string' && candidate.api.trim() ? { api: candidate.api.trim() } : {}),
      ...(typeof candidate.baseUrl === 'string' && candidate.baseUrl.trim() ? { baseUrl: candidate.baseUrl.trim() } : {}),
    }
  }
  return null
}

/** Normalize persisted or user-edited next-intent settings into a valid shape. */
export function normalizeNextIntentsSettings(value: unknown): NextIntentsSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...DEFAULT_NEXT_INTENTS_SETTINGS }
  }
  const source = value as Partial<NextIntentsSettings>
  const mode = typeof source.mode === 'string' && VALID_MODES.has(source.mode as NextIntentsMode)
    ? (source.mode as NextIntentsMode)
    : DEFAULT_NEXT_INTENTS_SETTINGS.mode
  const displayStyle = typeof source.displayStyle === 'string' && VALID_DISPLAY_STYLES.has(source.displayStyle as NextIntentsDisplayStyle)
    ? (source.displayStyle as NextIntentsDisplayStyle)
    : DEFAULT_NEXT_INTENTS_SETTINGS.displayStyle
  return {
    enabled: source.enabled !== false,
    mode,
    displayStyle,
    modelRef: normalizeModelRef(source.modelRef),
  }
}

function writeCache(settings: NextIntentsSettings): NextIntentsSettings {
  cacheVersion += 1
  cachedNextIntentsSettings = settings
  for (const listener of [...nextIntentsSettingsListeners]) listener()
  return settings
}

function ensureBroadcastChannel(): BroadcastChannel | null {
  if (broadcastChannel || typeof BroadcastChannel === 'undefined') return broadcastChannel
  try {
    broadcastChannel = new BroadcastChannel(NEXT_INTENTS_BROADCAST_CHANNEL)
    broadcastChannel.onmessage = (event: MessageEvent) => {
      latestWriteSeq += 1
      writeCache(normalizeNextIntentsSettings(event.data))
    }
  } catch {
    broadcastChannel = null
  }
  return broadcastChannel
}

export function getCachedNextIntentsSettings(): NextIntentsSettings {
  return cachedNextIntentsSettings
}

/** Subscribe to next-intent settings cache updates so toggles take effect without reloading. */
export function subscribeNextIntentsSettings(listener: NextIntentsSettingsListener): () => void {
  ensureBroadcastChannel()
  nextIntentsSettingsListeners.add(listener)
  return () => {
    nextIntentsSettingsListeners.delete(listener)
  }
}

export function useNextIntentsSettings(): NextIntentsSettings {
  return useSyncExternalStore(
    subscribeNextIntentsSettings,
    getCachedNextIntentsSettings,
    getCachedNextIntentsSettings,
  )
}

export async function loadNextIntentsSettings(storage: AppStorage): Promise<NextIntentsSettings> {
  const loadSeq = ++latestLoadSeq
  const writeSeqAtStart = latestWriteSeq
  const versionAtStart = cacheVersion
  if (!storage?.settings?.get) return writeCache({ ...DEFAULT_NEXT_INTENTS_SETTINGS })
  const raw = await storage.settings.get<unknown>(NEXT_INTENTS_SETTINGS_KEY)
  const normalized = normalizeNextIntentsSettings(raw)
  if (loadSeq !== latestLoadSeq || writeSeqAtStart !== latestWriteSeq || versionAtStart !== cacheVersion) {
    return cachedNextIntentsSettings
  }
  return writeCache(normalized)
}

export function applyNextIntentsSettingsValue(value: unknown): NextIntentsSettings {
  latestWriteSeq += 1
  return writeCache(normalizeNextIntentsSettings(value))
}

export async function saveNextIntentsSettings(
  storage: AppStorage,
  settings: NextIntentsSettings,
): Promise<NextIntentsSettings> {
  const writeSeq = ++latestWriteSeq
  const normalized = normalizeNextIntentsSettings(settings)
  await storage.settings.set(NEXT_INTENTS_SETTINGS_KEY, normalized)
  if (writeSeq !== latestWriteSeq) {
    return normalized
  }
  writeCache(normalized)
  try {
    ensureBroadcastChannel()?.postMessage(normalized)
  } catch {
    void 0
  }
  return normalized
}
