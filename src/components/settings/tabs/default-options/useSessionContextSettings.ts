import { useRef, useState } from 'react'
import { getAppStorage } from '@/storage'
import { saveAutoCompactSettings } from '@/lib/auto-compact-settings'
import {
  DEFAULT_TURN_SUMMARY_SETTINGS,
  normalizeTurnSummarySettings,
  saveTurnSummarySettings,
  type TurnSummarySettings,
} from '@/lib/turn-summary-settings'
import { saveGoalSettings } from '@/lib/goal-settings'
import { saveAutoArchiveSettings } from '@/lib/auto-archive-settings'
import { t } from '@/lib/i18n'
import { broadcastSettingsChanged } from './helpers'

type SessionContextSettingsParams = {
  loadPendingRef: { current: boolean }
  markSaved: (message?: string) => void
  setSaved: (value: boolean) => void
  setError: (message: string) => void
}

type LoadedSessionContextPayload = {
  autoCompactSettings: { enabled: boolean; thresholdPercent: number }
  turnSummarySettings: TurnSummarySettings
  goalSettings: { maxIterations: number }
  autoArchiveSettings: { enabled: boolean }
}

/** 管理会话上下文分组状态（自动归档、自动压缩、轮次总结、Goal 最大轮次）及卸载前草稿刷盘。 */
export function useSessionContextSettings({
  loadPendingRef,
  markSaved,
  setSaved,
  setError,
}: SessionContextSettingsParams) {
  const [autoCompactEnabled, setAutoCompactEnabled] = useState(true)
  const [autoCompactThresholdPercent, setAutoCompactThresholdPercent] = useState(80)
  const [autoCompactThresholdPercentInput, setAutoCompactThresholdPercentInput] = useState('80')
  const [turnSummaryEnabled, setTurnSummaryEnabled] = useState(DEFAULT_TURN_SUMMARY_SETTINGS.enabled)
  const [turnSummarySuggestedTurns, setTurnSummarySuggestedTurns] = useState(DEFAULT_TURN_SUMMARY_SETTINGS.suggestedTurns)
  const [turnSummarySuggestedTurnsInput, setTurnSummarySuggestedTurnsInput] = useState(
    String(DEFAULT_TURN_SUMMARY_SETTINGS.suggestedTurns),
  )
  const [turnSummaryForceTurns, setTurnSummaryForceTurns] = useState(DEFAULT_TURN_SUMMARY_SETTINGS.forceTurns)
  const [turnSummaryForceTurnsInput, setTurnSummaryForceTurnsInput] = useState(
    String(DEFAULT_TURN_SUMMARY_SETTINGS.forceTurns),
  )
  const [goalMaxIterations, setGoalMaxIterations] = useState(20)
  const [goalMaxIterationsInput, setGoalMaxIterationsInput] = useState('20')
  const [autoArchiveEnabled, setAutoArchiveEnabled] = useState(false)

  const autoCompactRef = useRef({ enabled: autoCompactEnabled, thresholdPercent: autoCompactThresholdPercent })
  const turnSummaryRef = useRef({
    enabled: turnSummaryEnabled,
    suggestedTurns: turnSummarySuggestedTurns,
    forceTurns: turnSummaryForceTurns,
  })
  const goalMaxIterationsRef = useRef(goalMaxIterations)
  const autoArchiveEnabledRef = useRef(autoArchiveEnabled)
  const turnSummaryEditedBeforeLoadRef = useRef(false)
  const turnSummaryDraftDirtyRef = useRef(false)

  const flushTurnSummaryDraft = () => {
    if (!turnSummaryDraftDirtyRef.current) return
    turnSummaryDraftDirtyRef.current = false
    const normalized = normalizeTurnSummarySettings(turnSummaryRef.current)
    turnSummaryRef.current = normalized
    void saveTurnSummarySettings(getAppStorage(), normalized).catch((err) => {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    })
  }

  const resetTurnSummaryEditedBeforeLoad = () => {
    turnSummaryEditedBeforeLoadRef.current = false
  }

  const applyLoadedSessionContextSettings = ({
    autoCompactSettings,
    turnSummarySettings,
    goalSettings,
    autoArchiveSettings,
  }: LoadedSessionContextPayload) => {
    if (!turnSummaryEditedBeforeLoadRef.current) {
      setTurnSummaryEnabled(turnSummarySettings.enabled)
      setTurnSummarySuggestedTurns(turnSummarySettings.suggestedTurns)
      setTurnSummarySuggestedTurnsInput(String(turnSummarySettings.suggestedTurns))
      setTurnSummaryForceTurns(turnSummarySettings.forceTurns)
      setTurnSummaryForceTurnsInput(String(turnSummarySettings.forceTurns))
      turnSummaryRef.current = turnSummarySettings
      turnSummaryDraftDirtyRef.current = false
    }
    turnSummaryEditedBeforeLoadRef.current = false
    setAutoCompactEnabled(autoCompactSettings.enabled)
    setAutoCompactThresholdPercent(autoCompactSettings.thresholdPercent)
    setAutoCompactThresholdPercentInput(String(autoCompactSettings.thresholdPercent))
    setGoalMaxIterations(goalSettings.maxIterations)
    setGoalMaxIterationsInput(String(goalSettings.maxIterations))
    setAutoArchiveEnabled(autoArchiveSettings.enabled)
    autoCompactRef.current = autoCompactSettings
    goalMaxIterationsRef.current = goalSettings.maxIterations
    autoArchiveEnabledRef.current = autoArchiveSettings.enabled
  }

  const saveAutoCompactOptions = async () => {
    try {
      await saveAutoCompactSettings(getAppStorage(), {
        enabled: autoCompactRef.current.enabled,
        thresholdPercent: autoCompactRef.current.thresholdPercent,
      })
      markSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    }
  }

  const saveTurnSummaryOptions = async () => {
    try {
      const normalized = normalizeTurnSummarySettings(turnSummaryRef.current)
      turnSummaryRef.current = normalized
      await saveTurnSummarySettings(getAppStorage(), normalized)
      markSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    }
  }

  const saveGoalOptions = async () => {
    try {
      await saveGoalSettings(getAppStorage(), {
        maxIterations: goalMaxIterationsRef.current,
      })
      markSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    }
  }

  const saveAutoArchiveOptions = async () => {
    try {
      await saveAutoArchiveSettings(getAppStorage(), { enabled: autoArchiveEnabledRef.current })
      markSaved(t('autoArchiveSaved'))
      broadcastSettingsChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    }
  }

  /** 加载还没返回时修改了轮次交接设置：晚到的加载结果不许盖掉用户的新值。 */
  const markTurnSummaryEdited = () => {
    if (loadPendingRef.current) turnSummaryEditedBeforeLoadRef.current = true
  }

  const updateAutoCompactEnabled = (checked: boolean) => {
    setAutoCompactEnabled(checked)
    autoCompactRef.current = { ...autoCompactRef.current, enabled: checked }
    setSaved(false)
    void saveAutoCompactOptions()
  }

  const updateAutoCompactThresholdPercent = (value: string) => {
    setAutoCompactThresholdPercentInput(value)
    const parsed = Number(value)
    if (value !== '' && Number.isFinite(parsed)) {
      setAutoCompactThresholdPercent(parsed)
      autoCompactRef.current = { ...autoCompactRef.current, thresholdPercent: parsed }
    }
    setSaved(false)
  }

  const commitAutoCompactThresholdPercent = (value: string) => {
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) {
      setAutoCompactThresholdPercentInput(String(autoCompactThresholdPercent))
      return
    }
    const normalized = Math.max(50, Math.min(95, Math.round(parsed)))
    setAutoCompactThresholdPercent(normalized)
    setAutoCompactThresholdPercentInput(String(normalized))
    autoCompactRef.current = { ...autoCompactRef.current, thresholdPercent: normalized }
    void saveAutoCompactOptions()
  }

  const updateTurnSummaryEnabled = (checked: boolean) => {
    markTurnSummaryEdited()
    setTurnSummaryEnabled(checked)
    turnSummaryRef.current = { ...turnSummaryRef.current, enabled: checked }
    turnSummaryDraftDirtyRef.current = false
    setSaved(false)
    void saveTurnSummaryOptions()
  }

  const updateTurnSummarySuggestedTurns = (value: string) => {
    markTurnSummaryEdited()
    setTurnSummarySuggestedTurnsInput(value)
    const parsed = Number(value)
    if (value !== '' && Number.isFinite(parsed)) {
      setTurnSummarySuggestedTurns(parsed)
      turnSummaryRef.current = { ...turnSummaryRef.current, suggestedTurns: parsed }
      turnSummaryDraftDirtyRef.current = true
    }
    setSaved(false)
  }

  const commitTurnSummarySuggestedTurns = (value: string) => {
    const parsed = Number(value)
    if (value.trim() === '' || !Number.isFinite(parsed)) {
      setTurnSummarySuggestedTurnsInput(String(turnSummaryRef.current.suggestedTurns))
      return
    }
    markTurnSummaryEdited()
    const normalized = normalizeTurnSummarySettings({
      ...turnSummaryRef.current,
      suggestedTurns: parsed,
    })
    setTurnSummarySuggestedTurns(normalized.suggestedTurns)
    setTurnSummarySuggestedTurnsInput(String(normalized.suggestedTurns))
    setTurnSummaryForceTurns(normalized.forceTurns)
    setTurnSummaryForceTurnsInput(String(normalized.forceTurns))
    turnSummaryRef.current = normalized
    turnSummaryDraftDirtyRef.current = false
    void saveTurnSummaryOptions()
  }

  const updateTurnSummaryForceTurns = (value: string) => {
    markTurnSummaryEdited()
    setTurnSummaryForceTurnsInput(value)
    const parsed = Number(value)
    if (value !== '' && Number.isFinite(parsed)) {
      setTurnSummaryForceTurns(parsed)
      turnSummaryRef.current = { ...turnSummaryRef.current, forceTurns: parsed }
      turnSummaryDraftDirtyRef.current = true
    }
    setSaved(false)
  }

  const commitTurnSummaryForceTurns = (value: string) => {
    const parsed = Number(value)
    if (value.trim() === '' || !Number.isFinite(parsed)) {
      setTurnSummaryForceTurnsInput(String(turnSummaryRef.current.forceTurns))
      return
    }
    markTurnSummaryEdited()
    const normalized = normalizeTurnSummarySettings({
      ...turnSummaryRef.current,
      forceTurns: parsed,
    })
    setTurnSummarySuggestedTurns(normalized.suggestedTurns)
    setTurnSummarySuggestedTurnsInput(String(normalized.suggestedTurns))
    setTurnSummaryForceTurns(normalized.forceTurns)
    setTurnSummaryForceTurnsInput(String(normalized.forceTurns))
    turnSummaryRef.current = normalized
    turnSummaryDraftDirtyRef.current = false
    void saveTurnSummaryOptions()
  }

  const updateGoalMaxIterations = (value: string) => {
    setGoalMaxIterationsInput(value)
    const parsed = Number(value)
    if (value !== '' && Number.isFinite(parsed)) {
      setGoalMaxIterations(parsed)
      goalMaxIterationsRef.current = parsed
    }
    setSaved(false)
  }

  const commitGoalMaxIterations = (value: string) => {
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) {
      setGoalMaxIterationsInput(String(goalMaxIterations))
      return
    }
    const normalized = Math.max(1, Math.min(100, Math.round(parsed)))
    setGoalMaxIterations(normalized)
    setGoalMaxIterationsInput(String(normalized))
    goalMaxIterationsRef.current = normalized
    void saveGoalOptions()
  }

  const updateAutoArchiveEnabled = (checked: boolean) => {
    setAutoArchiveEnabled(checked)
    autoArchiveEnabledRef.current = checked
    setSaved(false)
    void saveAutoArchiveOptions()
  }

  return {
    autoCompactEnabled,
    autoCompactThresholdPercentInput,
    turnSummaryEnabled,
    turnSummarySuggestedTurnsInput,
    turnSummaryForceTurnsInput,
    goalMaxIterationsInput,
    autoArchiveEnabled,
    flushTurnSummaryDraft,
    resetTurnSummaryEditedBeforeLoad,
    applyLoadedSessionContextSettings,
    updateAutoCompactEnabled,
    updateAutoCompactThresholdPercent,
    commitAutoCompactThresholdPercent,
    updateTurnSummaryEnabled,
    updateTurnSummarySuggestedTurns,
    commitTurnSummarySuggestedTurns,
    updateTurnSummaryForceTurns,
    commitTurnSummaryForceTurns,
    updateGoalMaxIterations,
    commitGoalMaxIterations,
    updateAutoArchiveEnabled,
  }
}
