import { readStore } from '../storage.mjs'

export const AUTO_COMPACT_SETTINGS_KEY = 'auto-compact-settings'

export const DEFAULT_AUTO_COMPACT_SETTINGS = {
  enabled: true,
  thresholdPercent: 80,
}

export const TURN_SUMMARY_SETTINGS_KEY = 'turn-summary-settings'
export const TURN_SUMMARY_SUGGESTED_MIN = 5
export const TURN_SUMMARY_SUGGESTED_MAX = 100
export const TURN_SUMMARY_FORCE_MAX = 200

export const DEFAULT_TURN_SUMMARY_SETTINGS = {
  enabled: true,
  suggestedTurns: 20,
  forceTurns: 40,
}

function clampNumber(value, fallback, min, max) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

export function normalizeAutoCompactSettings(value) {
  if (!value || typeof value !== 'object') return { ...DEFAULT_AUTO_COMPACT_SETTINGS }
  return {
    enabled: value.enabled !== false,
    thresholdPercent: clampNumber(value.thresholdPercent, DEFAULT_AUTO_COMPACT_SETTINGS.thresholdPercent, 50, 95),
  }
}

export async function readAutoCompactSettings() {
  const settings = await readStore('settings')
  return normalizeAutoCompactSettings(settings?.[AUTO_COMPACT_SETTINGS_KEY])
}

/** 归一化按轮次总结设置；与前端口径一致，供服务端判断 bot 自动原地整理阈值。 */
export function normalizeTurnSummarySettings(value) {
  if (!value || typeof value !== 'object') return { ...DEFAULT_TURN_SUMMARY_SETTINGS }
  const suggestedTurns = clampNumber(
    value.suggestedTurns,
    DEFAULT_TURN_SUMMARY_SETTINGS.suggestedTurns,
    TURN_SUMMARY_SUGGESTED_MIN,
    TURN_SUMMARY_SUGGESTED_MAX,
  )
  const rawForce = value.forceTurns
  let forceTurns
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
    enabled: typeof value.enabled === 'boolean' ? value.enabled : DEFAULT_TURN_SUMMARY_SETTINGS.enabled,
    suggestedTurns,
    forceTurns,
  }
}

export async function readTurnSummarySettings() {
  const settings = await readStore('settings')
  return normalizeTurnSummarySettings(settings?.[TURN_SUMMARY_SETTINGS_KEY])
}
