import { useSyncExternalStore } from 'react'
import type { AppStorage } from '@/storage'

export const SSH_SETTINGS_KEY = 'ssh-settings'
const SSH_SETTINGS_BROADCAST_CHANNEL = 'quickforge-ssh-settings'

export type SshSettings = {
  enabled: boolean
}

export const DEFAULT_SSH_SETTINGS: SshSettings = {
  enabled: true,
}

let cachedSshSettings: SshSettings = { ...DEFAULT_SSH_SETTINGS }
let settingsVersion = 0

type SshSettingsListener = () => void
const sshSettingsListeners = new Set<SshSettingsListener>()

let broadcastChannel: BroadcastChannel | null = null

/** Normalize persisted or user-edited SSH feature settings into a valid complete shape. */
export function normalizeSshSettings(value: unknown): SshSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...DEFAULT_SSH_SETTINGS }
  }
  const source = value as Partial<SshSettings>
  return {
    enabled: source.enabled !== false,
  }
}

function writeCache(settings: SshSettings): SshSettings {
  cachedSshSettings = settings
  for (const listener of [...sshSettingsListeners]) listener()
  return settings
}

function ensureBroadcastChannel(): BroadcastChannel | null {
  if (broadcastChannel || typeof BroadcastChannel === 'undefined') return broadcastChannel
  try {
    broadcastChannel = new BroadcastChannel(SSH_SETTINGS_BROADCAST_CHANNEL)
    broadcastChannel.onmessage = (event: MessageEvent) => {
      settingsVersion += 1
      writeCache(normalizeSshSettings(event.data))
    }
  } catch {
    broadcastChannel = null
  }
  return broadcastChannel
}

/** Read the latest cached SSH feature settings synchronously. */
export function getCachedSshSettings(): SshSettings {
  return cachedSshSettings
}

/** Subscribe to SSH feature settings cache updates so toggles take effect immediately. */
export function subscribeSshSettings(listener: SshSettingsListener): () => void {
  ensureBroadcastChannel()
  sshSettingsListeners.add(listener)
  return () => {
    sshSettingsListeners.delete(listener)
  }
}

/** React hook subscribing to live SSH feature settings changes. */
export function useSshSettings(): SshSettings {
  return useSyncExternalStore(
    subscribeSshSettings,
    getCachedSshSettings,
    getCachedSshSettings,
  )
}

/** Load persisted SSH feature settings from storage without letting stale responses overwrite newer updates. */
export async function loadSshSettings(storage: AppStorage): Promise<SshSettings> {
  const startVersion = settingsVersion
  if (!storage?.settings?.get) {
    return settingsVersion === startVersion
      ? writeCache({ ...DEFAULT_SSH_SETTINGS })
      : getCachedSshSettings()
  }
  const raw = await storage.settings.get<unknown>(SSH_SETTINGS_KEY)
  if (settingsVersion !== startVersion) return getCachedSshSettings()
  return writeCache(normalizeSshSettings(raw))
}

/** Apply an SSH feature settings value directly to the in-memory cache and notify subscribers. */
export function applySshSettingsValue(value: unknown): SshSettings {
  settingsVersion += 1
  return writeCache(normalizeSshSettings(value))
}

/** Persist SSH feature settings, update cache, and broadcast changes across tabs. */
export async function saveSshSettings(
  storage: AppStorage,
  settings: Partial<SshSettings>,
): Promise<SshSettings> {
  const normalized = normalizeSshSettings(settings)
  const requestVersion = ++settingsVersion
  await storage.settings.set(SSH_SETTINGS_KEY, normalized)
  if (requestVersion !== settingsVersion) return getCachedSshSettings()
  writeCache(normalized)
  try {
    ensureBroadcastChannel()?.postMessage(normalized)
  } catch {
    void 0
  }
  return normalized
}
