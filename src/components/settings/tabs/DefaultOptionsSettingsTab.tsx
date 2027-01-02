import { useEffect, useRef, useState } from 'react'
import { getAppStorage } from '@/storage'
import { loadToolDisplaySettings } from '@/lib/tool-display-settings'
import { loadAutoCompactSettings } from '@/lib/auto-compact-settings'
import { loadTurnSummarySettings } from '@/lib/turn-summary-settings'
import { loadNextIntentsSettings } from '@/lib/next-intents-settings'
import { loadGoalSettings } from '@/lib/goal-settings'
import { loadAutoArchiveSettings } from '@/lib/auto-archive-settings'
import { applyAppLanguage, getAppLanguage, t, type AppLanguage } from '@/lib/i18n'
import {
  getSystemNotificationPermission,
  isSystemNotificationsEnabled,
} from '@/lib/system-notifications'
import { InfoTip } from '@/components/ui/info-tip'
import { SettingsSelect } from './shared'
import { WorkbenchScreensaverSettings } from './WorkbenchScreensaverSettings'
import {
  CUSTOM_SHELL_OPTION,
  getSelectedTerminalShellProfileId,
  getTerminalShellOptions,
} from './default-options/helpers'
import { useToolDisplaySettings } from './default-options/useToolDisplaySettings'
import { useNextIntentsSettingsState } from './default-options/useNextIntentsSettingsState'
import { useTerminalShellSettings } from './default-options/useTerminalShellSettings'
import { useSystemNotificationSettings } from './default-options/useSystemNotificationSettings'
import { useSessionContextSettings } from './default-options/useSessionContextSettings'
import {
  renderBasicsSection,
  renderContextSection,
  renderInteractionSection,
} from './default-options/DefaultOptionsSections'

function DeleteIcon() {
  return (
    <svg className="size-3.5" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  )
}

/** 默认选项设置页：编排基础、交互、上下文与默认终端等新会话默认配置。 */
export function DefaultOptionsSettingsTab({ active }: { active?: boolean } = {}) {
  const [selectedLanguage, setSelectedLanguage] = useState<AppLanguage>(() => getAppLanguage())
  const [loading, setLoading] = useState(true)
  const [saved, setSaved] = useState(false)
  const [savedMessage, setSavedMessage] = useState('')
  const [error, setError] = useState('')

  const loadRequestRef = useRef(0)
  const loadPendingRef = useRef(false)

  const markSaved = (message = t('defaultOptionsSaved')) => {
    setSaved(true)
    setSavedMessage(message)
    setError('')
  }

  const toolDisplay = useToolDisplaySettings({
    loadPendingRef,
    markSaved,
    setSaved,
    setError,
  })

  const nextIntents = useNextIntentsSettingsState({
    loadPendingRef,
    markSaved,
    setSaved,
    setError,
  })

  const sessionContext = useSessionContextSettings({
    loadPendingRef,
    markSaved,
    setSaved,
    setError,
  })
  const { flushTurnSummaryDraft } = sessionContext

  const notifications = useSystemNotificationSettings({
    markSaved,
    setSaved,
    setError,
  })

  const terminalShell = useTerminalShellSettings({
    markSaved,
    setError,
  })

  const loadSettings = async () => {
    const requestId = ++loadRequestRef.current
    loadPendingRef.current = true
    toolDisplay.resetToolDisplayEditedBeforeLoad()
    nextIntents.resetNextIntentsEditedBeforeLoad()
    sessionContext.resetTurnSummaryEditedBeforeLoad()
    try {
      const storage = getAppStorage()
      const [toolDisplaySettings, nextIntentsSettings, autoCompactSettings, turnSummarySettings, goalSettings, autoArchiveSettings] = await Promise.all([
        loadToolDisplaySettings(storage),
        loadNextIntentsSettings(storage),
        loadAutoCompactSettings(storage),
        loadTurnSummarySettings(storage),
        loadGoalSettings(storage),
        loadAutoArchiveSettings(storage),
      ])
      if (requestId !== loadRequestRef.current) return
      toolDisplay.applyLoadedToolDisplaySettings(toolDisplaySettings)
      nextIntents.applyLoadedNextIntentsSettings(nextIntentsSettings)
      void nextIntents.loadAvailableModels()
      sessionContext.applyLoadedSessionContextSettings({
        autoCompactSettings,
        turnSummarySettings,
        goalSettings,
        autoArchiveSettings,
      })
      let nextNotificationsEnabled = isSystemNotificationsEnabled()
      const permission = await getSystemNotificationPermission()
      notifications.setSystemNotificationPermission(permission)
      if (nextNotificationsEnabled && permission !== 'granted') {
        nextNotificationsEnabled = false
      }
      notifications.setSystemNotificationsEnabled(nextNotificationsEnabled)
      await terminalShell.loadTerminalShell()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'))
    } finally {
      if (requestId === loadRequestRef.current) {
        loadPendingRef.current = false
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    if (active === false) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadSettings()
    return () => {
      flushTurnSummaryDraft()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  useEffect(() => () => {
    flushTurnSummaryDraft()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const updateLanguage = (value: string) => {
    const next = value === 'zh' ? 'zh' : 'en'
    setSelectedLanguage(next)
    void applyAppLanguage(getAppStorage(), next)
  }

  const terminalShellSettings = () => {
    const config = terminalShell.terminalShellConfig
    const profiles = config.profiles
    const selectedProfileId = getSelectedTerminalShellProfileId(config)
    const selectedProfile = profiles.find((profile) => profile.id === selectedProfileId)
    const showCustomEditor = terminalShell.customShellEditorOpen || profiles.length === 0

    return (
      <section className="quickforge-settings-section" aria-label={t('terminalShell')}>
        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('terminalShellDefault')}
              <InfoTip label={t('terminalShellDescription')} />
            </div>
            <div className="quickforge-settings-row-description quickforge-settings-mono">
              {selectedProfile?.command || t('terminalShellNoDetected')}
            </div>
          </div>
          <div className="quickforge-settings-row-control quickforge-settings-row-control-wide">
            <SettingsSelect
              value={showCustomEditor ? CUSTOM_SHELL_OPTION : selectedProfileId}
              options={getTerminalShellOptions(config)}
              label={t('terminalShellDefault')}
              onChange={(value) => terminalShell.updateTerminalShellSelection(value)}
            />
            {selectedProfile && !selectedProfile.builtin && !showCustomEditor
              ? (
                <button
                  className="quickforge-settings-icon-action quickforge-settings-icon-action-danger"
                  type="button"
                  title={t('delete')}
                  aria-label={t('delete')}
                  onClick={() => void terminalShell.deleteCustomTerminalShell(selectedProfile.id)}
                >
                  <DeleteIcon />
                </button>
              )
              : null}
          </div>
        </div>

        {showCustomEditor
          ? (
            <div className="quickforge-settings-row">
              <div className="quickforge-settings-row-main">
                <div className="quickforge-settings-row-title">
                  {t('terminalShellCommand')}
                  <InfoTip label={t('terminalShellCustomDescription')} />
                </div>
              </div>
              <div className="quickforge-settings-row-control quickforge-settings-row-control-wide quickforge-terminal-shell-command-control">
                <input
                  className="quickforge-settings-input quickforge-settings-mono"
                  type="text"
                  value={terminalShell.customShellCommand}
                  placeholder={t('terminalShellCommandPlaceholder')}
                  aria-label={t('terminalShellCommand')}
                  onChange={(event) => terminalShell.setCustomShellCommand(event.currentTarget.value)}
                />
                <button
                  className="quickforge-settings-button quickforge-settings-button-primary"
                  type="button"
                  title={t('terminalShellAdd')}
                  aria-label={t('terminalShellAdd')}
                  onClick={() => void terminalShell.addCustomTerminalShell()}
                >
                  {t('terminalShellAdd')}
                </button>
              </div>
            </div>
          )
          : null}
      </section>
    )
  }

  if (loading) {
    return <div className="text-sm text-muted-foreground">{t('loading')}</div>
  }

  return (
    <div className="quickforge-settings-stack">
      {renderBasicsSection({
        selectedLanguage,
        onUpdateLanguage: updateLanguage,
      })}

      <WorkbenchScreensaverSettings onError={setError} />

      {renderInteractionSection({
        toolDisplayMode: toolDisplay.toolDisplayMode,
        showContextUsage: toolDisplay.showContextUsage,
        showConversationTrace: toolDisplay.showConversationTrace,
        systemNotificationsEnabled: notifications.systemNotificationsEnabled,
        systemNotificationPermission: notifications.systemNotificationPermission,
        systemNotificationBusy: notifications.systemNotificationBusy,
        nextIntentsEnabled: nextIntents.nextIntentsEnabled,
        nextIntentsMode: nextIntents.nextIntentsMode,
        nextIntentsInlineEnabled: nextIntents.nextIntentsInlineEnabled,
        nextIntentsPillsEnabled: nextIntents.nextIntentsPillsEnabled,
        nextIntentsModelKey: nextIntents.nextIntentsModelKey,
        nextIntentsModelOptions: nextIntents.nextIntentsModelOptions,
        onUpdateToolDisplayMode: toolDisplay.updateToolDisplayMode,
        onUpdateSystemNotifications: notifications.updateSystemNotifications,
        onSendTestSystemNotification: notifications.sendTestSystemNotification,
        onUpdateShowContextUsage: toolDisplay.updateShowContextUsage,
        onUpdateShowConversationTrace: toolDisplay.updateShowConversationTrace,
        onUpdateNextIntentsEnabled: nextIntents.updateNextIntentsEnabled,
        onUpdateNextIntentsMode: nextIntents.updateNextIntentsMode,
        onUpdateNextIntentsInlineEnabled: nextIntents.updateNextIntentsInlineEnabled,
        onUpdateNextIntentsPillsEnabled: nextIntents.updateNextIntentsPillsEnabled,
        onUpdateNextIntentsModelKey: nextIntents.updateNextIntentsModelRefByKey,
      })}

      {renderContextSection({
        autoArchiveEnabled: sessionContext.autoArchiveEnabled,
        autoCompactEnabled: sessionContext.autoCompactEnabled,
        autoCompactThresholdPercentInput: sessionContext.autoCompactThresholdPercentInput,
        turnSummaryEnabled: sessionContext.turnSummaryEnabled,
        turnSummarySuggestedTurnsInput: sessionContext.turnSummarySuggestedTurnsInput,
        turnSummaryForceTurnsInput: sessionContext.turnSummaryForceTurnsInput,
        goalMaxIterationsInput: sessionContext.goalMaxIterationsInput,
        onUpdateAutoArchiveEnabled: sessionContext.updateAutoArchiveEnabled,
        onUpdateAutoCompactEnabled: sessionContext.updateAutoCompactEnabled,
        onUpdateAutoCompactThresholdPercent: sessionContext.updateAutoCompactThresholdPercent,
        onCommitAutoCompactThresholdPercent: sessionContext.commitAutoCompactThresholdPercent,
        onUpdateTurnSummaryEnabled: sessionContext.updateTurnSummaryEnabled,
        onUpdateTurnSummarySuggestedTurns: sessionContext.updateTurnSummarySuggestedTurns,
        onCommitTurnSummarySuggestedTurns: sessionContext.commitTurnSummarySuggestedTurns,
        onUpdateTurnSummaryForceTurns: sessionContext.updateTurnSummaryForceTurns,
        onCommitTurnSummaryForceTurns: sessionContext.commitTurnSummaryForceTurns,
        onUpdateGoalMaxIterations: sessionContext.updateGoalMaxIterations,
        onCommitGoalMaxIterations: sessionContext.commitGoalMaxIterations,
      })}

      <div className="quickforge-settings-group" data-mobile-hidden="true">
        <h3 className="quickforge-settings-group-title">{t('settingsSectionTerminal')}</h3>
        {terminalShellSettings()}
      </div>

      {saved ? <div className="quickforge-settings-message" role="status">{savedMessage || t('defaultOptionsSaved')}</div> : null}
      {error ? <div className="quickforge-settings-alert" role="alert">{error}</div> : null}
    </div>
  )
}
