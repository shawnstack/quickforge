import { useSyncExternalStore } from 'react'
import type { AppStorage } from '@/storage'

export const APPEARANCE_SETTINGS_KEY = 'appearance-settings'
const APPEARANCE_SETTINGS_BROADCAST_CHANNEL = 'quickforge-appearance-settings'

export type AppTheme = 'light' | 'dark'
export type ChatContentWidth = 'standard' | 'wide'

export type AppearanceSettings = {
  theme: AppTheme
  contentWidth: ChatContentWidth
}

export const CHAT_CONTENT_WIDTH_MAX_WIDTH: Record<ChatContentWidth, string> = {
  standard: '56rem',
  wide: '72rem',
}

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = {
  theme: 'light',
  contentWidth: 'wide',
}

function normalizeChatContentWidth(value: unknown): ChatContentWidth {
  return value === 'standard' || value === 'wide' ? value : DEFAULT_APPEARANCE_SETTINGS.contentWidth
}

let cachedAppearanceSettings: AppearanceSettings = { ...DEFAULT_APPEARANCE_SETTINGS }
let settingsVersion = 0

type AppearanceSettingsListener = () => void
const appearanceSettingsListeners = new Set<AppearanceSettingsListener>()

let broadcastChannel: BroadcastChannel | null = null

/** Normalize persisted or partial appearance settings into a complete shape. */
export function normalizeAppearanceSettings(value: unknown): AppearanceSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_APPEARANCE_SETTINGS }
  const settings = value as Partial<AppearanceSettings>
  return {
    theme: settings.theme === 'dark' ? 'dark' : 'light',
    contentWidth: normalizeChatContentWidth(settings.contentWidth),
  }
}

function writeCache(settings: AppearanceSettings): AppearanceSettings {
  cachedAppearanceSettings = settings
  for (const listener of [...appearanceSettingsListeners]) listener()
  return settings
}

function ensureBroadcastChannel(): BroadcastChannel | null {
  if (broadcastChannel || typeof BroadcastChannel === 'undefined') return broadcastChannel
  try {
    broadcastChannel = new BroadcastChannel(APPEARANCE_SETTINGS_BROADCAST_CHANNEL)
    broadcastChannel.onmessage = (event: MessageEvent) => {
      settingsVersion += 1
      const normalized = normalizeAppearanceSettings(event.data)
      writeCache(normalized)
      applyAppearanceSettings(normalized)
    }
  } catch {
    broadcastChannel = null
  }
  return broadcastChannel
}

/** Read the latest cached appearance settings synchronously. */
export function getCachedAppearanceSettings(): AppearanceSettings {
  return cachedAppearanceSettings
}

/** Subscribe to appearance settings cache updates across this tab and BroadcastChannel peers. */
export function subscribeAppearanceSettings(listener: AppearanceSettingsListener): () => void {
  ensureBroadcastChannel()
  appearanceSettingsListeners.add(listener)
  return () => {
    appearanceSettingsListeners.delete(listener)
  }
}

/** React hook subscribing to live appearance settings changes. */
export function useAppearanceSettings(): AppearanceSettings {
  return useSyncExternalStore(
    subscribeAppearanceSettings,
    getCachedAppearanceSettings,
    getCachedAppearanceSettings,
  )
}

const LIGHT_THEME_COLOR = '#ffffff'
const DARK_THEME_COLOR = '#141518'

type QuickForgeNativeBridge = {
  setSystemBarTheme?: (dark: boolean) => void
}

/** Sync browser theme-color meta tag and Android native system bar icons with the active theme. */
export function syncSystemBarTheme(theme: AppTheme) {
  if (typeof document === 'undefined') return
  const isDark = theme === 'dark'
  const meta = document.querySelector?.('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', isDark ? DARK_THEME_COLOR : LIGHT_THEME_COLOR)
  const bridge = (typeof window !== 'undefined'
    ? (window as Window & { QuickForgeBridge?: QuickForgeNativeBridge }).QuickForgeBridge
    : undefined)
  try {
    bridge?.setSystemBarTheme?.(isDark)
  } catch {
    return
  }
}

/**
 * Apply appearance settings (theme and chat content width) to the DOM.
 * Theme switching toggles the `dark` class on <html>; chat content width updates
 * both `--quickforge-chat-content-max-width` and `data-chat-content-width` on <html>.
 */
export function applyAppearanceSettings(settings: Partial<AppearanceSettings>) {
  if (typeof document === 'undefined') return
  const normalized = normalizeAppearanceSettings(settings)
  const root = document.documentElement
  root.classList?.toggle('dark', normalized.theme === 'dark')
  root.style?.setProperty('color-scheme', normalized.theme)
  root.style?.setProperty('--quickforge-chat-content-max-width', CHAT_CONTENT_WIDTH_MAX_WIDTH[normalized.contentWidth])
  root.setAttribute?.('data-chat-content-width', normalized.contentWidth)
  syncSystemBarTheme(normalized.theme)
}

/** Read the currently active theme straight from the DOM (always in sync). */
export function getCurrentTheme(): AppTheme {
  if (typeof document === 'undefined') return DEFAULT_APPEARANCE_SETTINGS.theme
  return document.documentElement.classList?.contains('dark') ? 'dark' : 'light'
}

/** Read the currently active chat content width straight from the DOM (always in sync). */
export function getCurrentChatContentWidth(): ChatContentWidth {
  if (typeof document === 'undefined') return DEFAULT_APPEARANCE_SETTINGS.contentWidth
  return normalizeChatContentWidth(document.documentElement.getAttribute?.('data-chat-content-width'))
}

/** Load persisted appearance settings without letting stale responses overwrite newer updates. */
export async function loadAppearanceSettings(storage: AppStorage): Promise<AppearanceSettings> {
  const startVersion = settingsVersion
  const raw = await storage.settings.get<unknown>(APPEARANCE_SETTINGS_KEY)
  if (settingsVersion !== startVersion) return getCachedAppearanceSettings()
  return writeCache(normalizeAppearanceSettings(raw))
}

/** Load persisted appearance settings and apply them to the DOM unless superseded by a newer update. */
export async function loadAndApplyAppearanceSettings(storage: AppStorage): Promise<AppearanceSettings> {
  const startVersion = settingsVersion
  const settings = await loadAppearanceSettings(storage)
  if (settingsVersion === startVersion) {
    applyAppearanceSettings(settings)
  }
  return settings
}

/** Persist appearance settings, update cache and DOM, and broadcast changes across tabs. */
export async function saveAppearanceSettings(
  storage: AppStorage,
  settings: Partial<AppearanceSettings>,
): Promise<AppearanceSettings> {
  const normalized = normalizeAppearanceSettings(settings)
  const requestVersion = ++settingsVersion
  await storage.settings.set(APPEARANCE_SETTINGS_KEY, normalized)
  if (requestVersion !== settingsVersion) return getCachedAppearanceSettings()
  writeCache(normalized)
  applyAppearanceSettings(normalized)
  try {
    ensureBroadcastChannel()?.postMessage(normalized)
  } catch {
    void 0
  }
  return normalized
}
