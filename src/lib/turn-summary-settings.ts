import { useSyncExternalStore } from 'react'
import type { AppStorage } from '@/storage'

export const TURN_SUMMARY_SETTINGS_KEY = 'turn-summary-settings'
export const TURN_SUMMARY_SUGGESTED_MIN = 5
export const TURN_SUMMARY_SUGGESTED_MAX = 100
export const TURN_SUMMARY_FORCE_MAX = 200
const TURN_SUMMARY_BROADCAST_CHANNEL = 'quickforge-turn-summary-settings'

export type TurnSummarySettings = {
  enabled: boolean
  suggestedTurns: number
  forceTurns: number
}

export const DEFAULT_TURN_SUMMARY_SETTINGS: TurnSummarySettings = {
  enabled: true,
  suggestedTurns: 20,
  forceTurns: 40,
}

let cachedTurnSummarySettings: TurnSummarySettings = { ...DEFAULT_TURN_SUMMARY_SETTINGS }

type TurnSummarySettingsListener = () => void
const turnSummarySettingsListeners = new Set<TurnSummarySettingsListener>()

let broadcastChannel: BroadcastChannel | null = null

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

/** 归一化轮次交接设置；forceTurns 为 0 表示关闭强制，非 0 时恒严格大于 suggestedTurns。 */
export function normalizeTurnSummarySettings(value: unknown): TurnSummarySettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_TURN_SUMMARY_SETTINGS }
  const settings = value as Partial<TurnSummarySettings>
  const suggestedTurns = clampNumber(
    settings.suggestedTurns,
    DEFAULT_TURN_SUMMARY_SETTINGS.suggestedTurns,
    TURN_SUMMARY_SUGGESTED_MIN,
    TURN_SUMMARY_SUGGESTED_MAX,
  )
  const rawForce: unknown = settings.forceTurns
  let forceTurns: number
  if (rawForce === undefined || rawForce === null || rawForce === '') {
    forceTurns = Math.min(
      TURN_SUMMARY_FORCE_MAX,
      Math.max(suggestedTurns + 1, DEFAULT_TURN_SUMMARY_SETTINGS.forceTurns),
    )
  } else {
    const parsedForce = Number(rawForce)
    if (!Number.isFinite(parsedForce)) {
      forceTurns = Math.min(
        TURN_SUMMARY_FORCE_MAX,
        Math.max(suggestedTurns + 1, DEFAULT_TURN_SUMMARY_SETTINGS.forceTurns),
      )
    } else if (Math.round(parsedForce) <= 0) {
      forceTurns = 0
    } else {
      forceTurns = Math.min(TURN_SUMMARY_FORCE_MAX, Math.max(suggestedTurns + 1, Math.round(parsedForce)))
    }
  }
  return {
    enabled: typeof settings.enabled === 'boolean' ? settings.enabled : DEFAULT_TURN_SUMMARY_SETTINGS.enabled,
    suggestedTurns,
    forceTurns,
  }
}

function writeCache(settings: TurnSummarySettings): TurnSummarySettings {
  cachedTurnSummarySettings = settings
  for (const listener of turnSummarySettingsListeners) listener()
  return settings
}

function ensureBroadcastChannel(): BroadcastChannel | null {
  if (broadcastChannel || typeof BroadcastChannel === 'undefined') return broadcastChannel
  try {
    broadcastChannel = new BroadcastChannel(TURN_SUMMARY_BROADCAST_CHANNEL)
    broadcastChannel.onmessage = (event: MessageEvent) => {
      writeCache(normalizeTurnSummarySettings(event.data))
    }
  } catch {
    broadcastChannel = null
  }
  return broadcastChannel
}

export function getCachedTurnSummarySettings(): TurnSummarySettings {
  return cachedTurnSummarySettings
}

/** 订阅设置缓存变更，保证拨动开关或修改轮次阈值无需刷新即刻生效。 */
export function subscribeTurnSummarySettings(listener: TurnSummarySettingsListener): () => void {
  ensureBroadcastChannel()
  turnSummarySettingsListeners.add(listener)
  return () => {
    turnSummarySettingsListeners.delete(listener)
  }
}

export function useTurnSummarySettings(): TurnSummarySettings {
  return useSyncExternalStore(
    subscribeTurnSummarySettings,
    getCachedTurnSummarySettings,
    getCachedTurnSummarySettings,
  )
}

export async function loadTurnSummarySettings(storage: AppStorage): Promise<TurnSummarySettings> {
  if (!storage?.settings?.get) return writeCache({ ...DEFAULT_TURN_SUMMARY_SETTINGS })
  const raw = await storage.settings.get<unknown>(TURN_SUMMARY_SETTINGS_KEY)
  return writeCache(normalizeTurnSummarySettings(raw))
}

export function applyTurnSummarySettingsValue(value: unknown): TurnSummarySettings {
  return writeCache(normalizeTurnSummarySettings(value))
}

export async function saveTurnSummarySettings(
  storage: AppStorage,
  settings: Partial<TurnSummarySettings>,
): Promise<TurnSummarySettings> {
  const normalized = normalizeTurnSummarySettings(settings)
  if (storage?.settings?.set) {
    await storage.settings.set(TURN_SUMMARY_SETTINGS_KEY, normalized)
  }
  writeCache(normalized)
  try {
    ensureBroadcastChannel()?.postMessage(normalized)
  } catch {
    return normalized
  }
  return normalized
}
