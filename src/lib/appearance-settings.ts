import type { AppStorage } from '@/storage'

const APPEARANCE_SETTINGS_KEY = 'appearance-settings'

export type AppTheme = 'light' | 'dark'

type AppearanceSettings = {
  theme: AppTheme
}

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = {
  theme: 'light',
}

export function normalizeAppearanceSettings(value: unknown): AppearanceSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_APPEARANCE_SETTINGS }
  const settings = value as Partial<AppearanceSettings>
  return {
    theme: settings.theme === 'dark' ? 'dark' : 'light',
  }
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
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', isDark ? DARK_THEME_COLOR : LIGHT_THEME_COLOR)
  const bridge = (window as Window & { QuickForgeBridge?: QuickForgeNativeBridge }).QuickForgeBridge
  try {
    bridge?.setSystemBarTheme?.(isDark)
  } catch {
    return
  }
}

/**
 * Apply an appearance setting to the DOM.
 * Theme switching works by toggling the `dark` class on <html>: the light/dark
 * semantic tokens are self-hosted by `src/styles/foundation.css` (unlayered `:root` / `.dark`
 * blocks) and `src/styles/index.css` binds Tailwind's `dark:` variant to `.dark`.
 * `color-scheme` keeps native scrollbars and form controls in sync with the theme.
 */
export function applyAppearanceSettings(settings: AppearanceSettings) {
  if (typeof document === 'undefined') return
  const normalized = normalizeAppearanceSettings(settings)
  const root = document.documentElement
  root.classList.toggle('dark', normalized.theme === 'dark')
  root.style.setProperty('color-scheme', normalized.theme)
  syncSystemBarTheme(normalized.theme)
}

/** Read the currently active theme straight from the DOM (always in sync). */
export function getCurrentTheme(): AppTheme {
  if (typeof document === 'undefined') return DEFAULT_APPEARANCE_SETTINGS.theme
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

export async function loadAppearanceSettings(storage: AppStorage): Promise<AppearanceSettings> {
  return normalizeAppearanceSettings(await storage.settings.get<unknown>(APPEARANCE_SETTINGS_KEY))
}

export async function loadAndApplyAppearanceSettings(storage: AppStorage): Promise<AppearanceSettings> {
  const settings = await loadAppearanceSettings(storage)
  applyAppearanceSettings(settings)
  return settings
}

export async function saveAppearanceSettings(storage: AppStorage, settings: AppearanceSettings): Promise<void> {
  const normalized = normalizeAppearanceSettings(settings)
  await storage.settings.set(APPEARANCE_SETTINGS_KEY, normalized)
  applyAppearanceSettings(normalized)
}
