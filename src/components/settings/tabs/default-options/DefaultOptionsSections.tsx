import type { ToolDisplayMode } from '@/lib/tool-display-settings'
import type { NextIntentsMode } from '@/lib/next-intents-settings'
import {
  TURN_SUMMARY_FORCE_MAX,
  TURN_SUMMARY_SUGGESTED_MAX,
  TURN_SUMMARY_SUGGESTED_MIN,
} from '@/lib/turn-summary-settings'
import type { NextIntentsModelOption } from './useNextIntentsSettingsState'
import { t, type AppLanguage } from '@/lib/i18n'
import type { SystemNotificationPermission } from '@/lib/system-notifications'
import { InfoTip } from '@/components/ui/info-tip'
import { SettingsSelect, SettingsSwitch } from '../shared'
import { SettingsNumberInput } from '../SettingsNumberInput'
import {
  TOOL_DISPLAY_MODE_OPTIONS,
  getLanguageOptions,
  getSystemNotificationStatusText,
} from './helpers'

export type BasicsSectionProps = {
  selectedLanguage: AppLanguage
  onUpdateLanguage: (value: string) => void
}

export type InteractionSectionProps = {
  toolDisplayMode: ToolDisplayMode
  showContextUsage: boolean
  showConversationTrace: boolean
  systemNotificationsEnabled: boolean
  systemNotificationPermission: SystemNotificationPermission
  systemNotificationBusy: boolean
  nextIntentsEnabled: boolean
  nextIntentsMode: NextIntentsMode
  nextIntentsInlineEnabled: boolean
  nextIntentsPillsEnabled: boolean
  nextIntentsModelKey: string
  nextIntentsModelOptions: NextIntentsModelOption[]
  onUpdateToolDisplayMode: (next: ToolDisplayMode) => void
  onUpdateSystemNotifications: (checked: boolean) => Promise<void>
  onSendTestSystemNotification: () => Promise<void>
  onUpdateShowContextUsage: (checked: boolean) => void
  onUpdateShowConversationTrace: (checked: boolean) => void
  onUpdateNextIntentsEnabled: (checked: boolean) => void
  onUpdateNextIntentsMode: (next: NextIntentsMode) => void
  onUpdateNextIntentsInlineEnabled: (checked: boolean) => void
  onUpdateNextIntentsPillsEnabled: (checked: boolean) => void
  onUpdateNextIntentsModelKey: (key: string) => void
}

export type ContextSectionProps = {
  autoArchiveEnabled: boolean
  autoCompactEnabled: boolean
  autoCompactThresholdPercentInput: string
  turnSummaryEnabled: boolean
  turnSummarySuggestedTurnsInput: string
  turnSummaryForceTurnsInput: string
  goalMaxIterationsInput: string
  onUpdateAutoArchiveEnabled: (checked: boolean) => void
  onUpdateAutoCompactEnabled: (checked: boolean) => void
  onUpdateAutoCompactThresholdPercent: (value: string) => void
  onCommitAutoCompactThresholdPercent: (value: string) => void
  onUpdateTurnSummaryEnabled: (checked: boolean) => void
  onUpdateTurnSummarySuggestedTurns: (value: string) => void
  onCommitTurnSummarySuggestedTurns: (value: string) => void
  onUpdateTurnSummaryForceTurns: (value: string) => void
  onCommitTurnSummaryForceTurns: (value: string) => void
  onUpdateGoalMaxIterations: (value: string) => void
  onCommitGoalMaxIterations: (value: string) => void
}

/** 渲染基础设置分区（界面语言）。 */
export function renderBasicsSection({ selectedLanguage, onUpdateLanguage }: BasicsSectionProps) {
  return (
    <div className="quickforge-settings-group">
      <h3 className="quickforge-settings-group-title">{t('settingsSectionBasics')}</h3>
      <section className="quickforge-settings-section" aria-label={t('settingsSectionBasics')}>
        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('language')}
              <InfoTip label={t('languageDescription')} />
            </div>
          </div>
          <div className="quickforge-settings-row-control quickforge-settings-row-control-compact">
            <SettingsSelect
              value={selectedLanguage}
              options={getLanguageOptions()}
              label={t('language')}
              onChange={(value) => onUpdateLanguage(value)}
            />
          </div>
        </div>
      </section>
    </div>
  )
}

/** 渲染交互体验分区（工具展示、系统通知、上下文用量与对话追踪）。 */
export function renderInteractionSection({
  toolDisplayMode,
  showContextUsage,
  showConversationTrace,
  systemNotificationsEnabled,
  systemNotificationPermission,
  systemNotificationBusy,
  nextIntentsEnabled,
  nextIntentsMode,
  nextIntentsInlineEnabled,
  nextIntentsPillsEnabled,
  nextIntentsModelKey,
  nextIntentsModelOptions,
  onUpdateToolDisplayMode,
  onUpdateSystemNotifications,
  onSendTestSystemNotification,
  onUpdateShowContextUsage,
  onUpdateShowConversationTrace,
  onUpdateNextIntentsEnabled,
  onUpdateNextIntentsMode,
  onUpdateNextIntentsInlineEnabled,
  onUpdateNextIntentsPillsEnabled,
  onUpdateNextIntentsModelKey,
}: InteractionSectionProps) {
  const nextIntentsModeOptions: Array<{ value: NextIntentsMode; label: string }> = [
    { value: 'auto', label: t('nextIntentsModeAuto') },
    { value: 'sidecar', label: t('nextIntentsModeSidecar') },
    { value: 'rules', label: t('nextIntentsModeRules') },
  ]

  const renderToolDisplayModeOption = (option: { value: ToolDisplayMode; label: () => string }) => {
    const selected = toolDisplayMode === option.value
    return (
      <button
        key={option.value}
        type="button"
        className={`quickforge-settings-segmented-option${selected ? ' quickforge-settings-segmented-option-active' : ''}`}
        aria-pressed={selected ? 'true' : 'false'}
        onClick={() => onUpdateToolDisplayMode(option.value)}
      >
        {option.label()}
      </button>
    )
  }

  return (
    <div className="quickforge-settings-group">
      <h3 className="quickforge-settings-group-title">{t('settingsSectionInteraction')}</h3>
      <section className="quickforge-settings-section" aria-label={t('settingsSectionInteraction')}>
        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('toolDisplay')}
              <InfoTip label={t('toolDisplayModeDescription')} />
            </div>
          </div>
          <div className="quickforge-settings-row-control">
            <div className="quickforge-settings-segmented" role="group" aria-label={t('toolDisplay')}>
              {TOOL_DISPLAY_MODE_OPTIONS.map((option) => renderToolDisplayModeOption(option))}
            </div>
          </div>
        </div>

        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('systemNotifications')}
              <InfoTip label={`${t('systemNotificationsDescription')} ${getSystemNotificationStatusText(systemNotificationPermission)}`} />
            </div>
          </div>
          <div className="quickforge-settings-row-control quickforge-settings-row-control-wide">
            {systemNotificationsEnabled ? (
              <button
                className="quickforge-settings-button quickforge-settings-button-secondary"
                type="button"
                disabled={systemNotificationBusy}
                onClick={() => void onSendTestSystemNotification()}
              >{t('systemNotificationsTest')}</button>
            ) : null}
            <SettingsSwitch
              checked={systemNotificationsEnabled}
              onChange={(checked) => { void onUpdateSystemNotifications(checked) }}
              disabled={systemNotificationBusy || systemNotificationPermission === 'unsupported'}
            />
          </div>
        </div>

        <div className="quickforge-settings-row" data-mobile-hidden="true">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('showContextUsage')}
              <InfoTip label={t('showContextUsageDescription')} />
            </div>
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsSwitch checked={showContextUsage} onChange={onUpdateShowContextUsage} />
          </div>
        </div>

        <div className="quickforge-settings-row" data-mobile-hidden="true">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('showConversationTrace')}
              <InfoTip label={t('showConversationTraceDescription')} />
            </div>
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsSwitch checked={showConversationTrace} onChange={onUpdateShowConversationTrace} />
          </div>
        </div>

        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('nextIntentsEnabled')}
              <InfoTip label={t('nextIntentsDescription')} />
            </div>
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsSwitch
              checked={nextIntentsEnabled}
              onChange={onUpdateNextIntentsEnabled}
              aria-label={t('nextIntentsEnabled')}
            />
          </div>
        </div>

        {nextIntentsEnabled ? (
          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">
                {t('nextIntentsInlineEnabled')}
                <InfoTip label={t('nextIntentsInlineEnabledDescription')} />
              </div>
            </div>
            <div className="quickforge-settings-row-control">
              <SettingsSwitch
                checked={nextIntentsInlineEnabled}
                onChange={onUpdateNextIntentsInlineEnabled}
                aria-label={t('nextIntentsInlineEnabled')}
              />
            </div>
          </div>
        ) : null}

        {nextIntentsEnabled ? (
          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">
                {t('nextIntentsPillsEnabled')}
                <InfoTip label={t('nextIntentsPillsEnabledDescription')} />
              </div>
            </div>
            <div className="quickforge-settings-row-control">
              <SettingsSwitch
                checked={nextIntentsPillsEnabled}
                onChange={onUpdateNextIntentsPillsEnabled}
                aria-label={t('nextIntentsPillsEnabled')}
              />
            </div>
          </div>
        ) : null}

        {nextIntentsEnabled ? (
          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">
                {t('nextIntentsMode')}
                <InfoTip label={t('nextIntentsModeDescription')} />
              </div>
            </div>
            <div className="quickforge-settings-row-control quickforge-settings-row-control-wide">
              <SettingsSelect
                value={nextIntentsMode}
                options={nextIntentsModeOptions}
                label={t('nextIntentsMode')}
                onChange={(value) => onUpdateNextIntentsMode(value as NextIntentsMode)}
              />
            </div>
          </div>
        ) : null}

        {nextIntentsEnabled && nextIntentsMode === 'sidecar' ? (
          <div className="quickforge-settings-row">
            <div className="quickforge-settings-row-main">
              <div className="quickforge-settings-row-title">
                {t('nextIntentsModel')}
                <InfoTip label={t('nextIntentsModelDescription')} />
              </div>
            </div>
            <div className="quickforge-settings-row-control quickforge-settings-row-control-wide">
              <SettingsSelect
                value={nextIntentsModelKey}
                options={nextIntentsModelOptions}
                label={t('nextIntentsModel')}
                searchable
                searchPlaceholder={t('nextIntentsModelSearchPlaceholder')}
                noResultsLabel={t('nextIntentsModelNoResults')}
                onChange={onUpdateNextIntentsModelKey}
              />
            </div>
          </div>
        ) : null}
      </section>
    </div>
  )
}

/** 渲染上下文管理分区（自动归档、自动压缩、轮次总结交接与 Goal 迭代上限）。 */
export function renderContextSection({
  autoArchiveEnabled,
  autoCompactEnabled,
  autoCompactThresholdPercentInput,
  turnSummaryEnabled,
  turnSummarySuggestedTurnsInput,
  turnSummaryForceTurnsInput,
  goalMaxIterationsInput,
  onUpdateAutoArchiveEnabled,
  onUpdateAutoCompactEnabled,
  onUpdateAutoCompactThresholdPercent,
  onCommitAutoCompactThresholdPercent,
  onUpdateTurnSummaryEnabled,
  onUpdateTurnSummarySuggestedTurns,
  onCommitTurnSummarySuggestedTurns,
  onUpdateTurnSummaryForceTurns,
  onCommitTurnSummaryForceTurns,
  onUpdateGoalMaxIterations,
  onCommitGoalMaxIterations,
}: ContextSectionProps) {
  return (
    <div className="quickforge-settings-group">
      <h3 className="quickforge-settings-group-title">{t('settingsSectionContext')}</h3>
      <section className="quickforge-settings-section" aria-label={t('settingsSectionContext')}>
        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('autoArchiveEnabled')}
              <InfoTip label={`${t('autoArchiveDescription')} ${t('autoArchiveTriggerNote')}`} />
            </div>
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsSwitch checked={autoArchiveEnabled} onChange={onUpdateAutoArchiveEnabled} />
          </div>
        </div>

        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('autoCompactEnabled')}
              <InfoTip label={`${t('autoCompactDescription')} ${t('autoCompactTriggerNote')}`} />
            </div>
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsSwitch checked={autoCompactEnabled} onChange={onUpdateAutoCompactEnabled} />
          </div>
        </div>

        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('autoCompactThresholdPercent')}
              <InfoTip label={`${t('autoCompactThresholdDescription')} ${t('autoCompactHistoryPreserved')}`} />
            </div>
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsNumberInput
              className="quickforge-settings-input quickforge-settings-number-input"
              min="50"
              max="95"
              step="1"
              aria-label={t('autoCompactThresholdPercent')}
              value={autoCompactThresholdPercentInput}
              disabled={!autoCompactEnabled}
              onInput={onUpdateAutoCompactThresholdPercent}
              onCommit={onCommitAutoCompactThresholdPercent}
            />
          </div>
        </div>

        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('turnSummaryEnabled')}
              <InfoTip label={t('turnSummaryDescription')} />
            </div>
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsSwitch checked={turnSummaryEnabled} onChange={onUpdateTurnSummaryEnabled} />
          </div>
        </div>

        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('turnSummarySuggestedTurns')}
              <InfoTip label={t('turnSummarySuggestedTurnsDescription')} />
            </div>
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsNumberInput
              className="quickforge-settings-input quickforge-settings-number-input"
              min={String(TURN_SUMMARY_SUGGESTED_MIN)}
              max={String(TURN_SUMMARY_SUGGESTED_MAX)}
              step="1"
              aria-label={t('turnSummarySuggestedTurns')}
              value={turnSummarySuggestedTurnsInput}
              disabled={!turnSummaryEnabled}
              onInput={onUpdateTurnSummarySuggestedTurns}
              onCommit={onCommitTurnSummarySuggestedTurns}
            />
          </div>
        </div>

        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('turnSummaryForceTurns')}
              <InfoTip label={t('turnSummaryForceTurnsDescription')} />
            </div>
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsNumberInput
              className="quickforge-settings-input quickforge-settings-number-input"
              min="0"
              max={String(TURN_SUMMARY_FORCE_MAX)}
              step="1"
              aria-label={t('turnSummaryForceTurns')}
              value={turnSummaryForceTurnsInput}
              disabled={!turnSummaryEnabled}
              onInput={onUpdateTurnSummaryForceTurns}
              onCommit={onCommitTurnSummaryForceTurns}
            />
          </div>
        </div>

        <div className="quickforge-settings-row">
          <div className="quickforge-settings-row-main">
            <div className="quickforge-settings-row-title">
              {t('goalMaxIterations')}
              <InfoTip label={t('goalMaxIterationsDescription')} />
            </div>
          </div>
          <div className="quickforge-settings-row-control">
            <SettingsNumberInput
              className="quickforge-settings-input quickforge-settings-number-input"
              min="1"
              max="100"
              step="1"
              aria-label={t('goalMaxIterations')}
              value={goalMaxIterationsInput}
              onInput={onUpdateGoalMaxIterations}
              onCommit={onCommitGoalMaxIterations}
            />
          </div>
        </div>
      </section>
    </div>
  )
}
