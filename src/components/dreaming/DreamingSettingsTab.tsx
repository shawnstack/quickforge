import { t } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'
import { SettingsSelect, SettingsSwitch } from '../settings/tabs/shared'
import { formatDreamingTimestamp, modelRefKey } from './dreaming-data'
import {
  DREAMING_CARD,
  DREAMING_HAIRLINE,
  STATE_TEXT_KEY,
  statusDotState,
} from './dreaming-helpers'
import {
  renderDreamingExperiencesPanel,
  renderDreamingRunsPanel,
} from './dreaming-library-panels'
import { Field, StatStrip } from './DreamingPrimitives'
import { DreamingRunDetail } from './DreamingRunDetail'
import { useDreamingSettingsState } from './useDreamingSettingsState'

/** Settings tab for configuring dreaming runs and browsing experiences and run history. */
export function DreamingSettingsTab() {
  const state = useDreamingSettingsState()
  const { overview, settings } = state

  if (state.loading || !settings) {
    return <div className="text-sm text-muted-foreground">{t('loading')}</div>
  }

  if (state.selectedRunId) {
    return <DreamingRunDetail runId={state.selectedRunId} onBack={() => state.setSelectedRunId(null)} />
  }

  const dotState = statusDotState(overview)

  return (
    <div className="quickforge-settings-stack">
      <section className={DREAMING_CARD} aria-label={t('dreamingTab')}>
        <div className="flex flex-wrap items-start justify-between gap-4 p-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <span className="quickforge-dreaming-dot" data-state={dotState} aria-hidden="true" />
              {t('dreamingTab')}
              <span className="quickforge-settings-beta">{t('dreamingBeta')}</span>
              <span className="quickforge-dreaming-status-text" data-state={dotState}>{t(STATE_TEXT_KEY[dotState])}</span>
              <InfoTip label={t('dreamingEnabledInfo')} />
              <InfoTip label={t('dreamingBetaInfo')} />
            </div>
            <p className="mt-1 max-w-prose text-xs leading-relaxed text-muted-foreground">{t('dreamingDescription')}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={!settings.enabled || state.busy}
              onClick={() => void state.runNow()}
            >
              {state.running ? t('dreamingRunning') : t('dreamingRunNow')}
            </Button>
            <SettingsSwitch
              checked={settings.enabled}
              onChange={(checked) => void state.updateSettings({ enabled: checked })}
              disabled={state.saving}
              aria-label={t('dreamingEnabled')}
            />
          </div>
        </div>

        <StatStrip
          stats={[
            { label: t('dreamingNextRun'), value: formatDreamingTimestamp(overview?.nextRunAt) },
            { label: t('dreamingLastRun'), value: formatDreamingTimestamp(settings.lastRunAt) },
            { label: t('dreamingExperienceCount'), value: String(overview?.counts.experiences ?? 0) },
            { label: t('dreamingCandidateSkills'), value: String(overview?.counts.candidateSkills ?? 0) },
            { label: t('dreamingHistory'), value: String(overview?.counts.runs ?? 0) },
          ]}
        />

        <div className={`grid gap-4 border-t p-5 md:grid-cols-2 ${DREAMING_HAIRLINE}`}>
          <Field label={t('dreamingModel')} hint={t('dreamingModelInfo')}>
            <SettingsSelect
              value={modelRefKey(settings.modelRef)}
              options={state.modelOptions}
              onChange={(value) => {
                const option = state.modelOptions.find((item) => item.value === value)
                void state.updateSettings({ modelRef: option?.ref ?? null })
              }}
              disabled={state.saving}
              searchable
              searchPlaceholder={t('dreamingModelSearchPlaceholder')}
              noResultsLabel={t('dreamingModelNoResults')}
              label={t('dreamingModel')}
            />
          </Field>

          <Field label={t('dreamingExecuteTime')} hint={t('dreamingExecuteTimeHint')}>
            <input
              className="h-9 w-full rounded-md border border-transparent bg-[color-mix(in_oklab,var(--muted)_60%,transparent)] px-2.5 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-55"
              type="time"
              value={settings.executeTime}
              aria-label={t('dreamingExecuteTime')}
              disabled={!settings.enabled || state.saving}
              onChange={(event) => void state.updateSettings({ executeTime: event.currentTarget.value })}
            />
          </Field>

          <Field label={t('dreamingLanguage')} hint={t('dreamingLanguageInfo')}>
            <SettingsSelect
              value={settings.contentLanguage}
              options={state.languageOptions}
              onChange={(value) => void state.updateSettings({ contentLanguage: value as typeof settings.contentLanguage })}
              disabled={state.saving}
              label={t('dreamingLanguage')}
            />
          </Field>

          <Field label={t('dreamingSensitive')} hint={t('dreamingSensitiveInfo')}>
            <div>
              <SettingsSwitch
                checked={settings.allowSensitive}
                onChange={(checked) => void state.updateSettings({ allowSensitive: checked })}
                disabled={!settings.enabled || state.saving}
              />
            </div>
          </Field>
        </div>

        {state.message ? <p className={`px-5 pb-4 text-xs ${DREAMING_HAIRLINE}`}>{state.message}</p> : null}
        {state.error ? <p className="quickforge-dreaming-error px-5 pb-4">{state.error}</p> : null}
      </section>

      <section className={DREAMING_CARD} aria-label={t('dreamingExperienceTab')}>
        <div className="quickforge-dreaming-tabs-wrap">
          <div className="quickforge-dreaming-tabs" role="tablist">
            <button
              className="quickforge-dreaming-tab"
              type="button"
              role="tab"
              aria-selected={state.view === 'experiences'}
              onClick={() => state.setView('experiences')}
            >
              {t('dreamingExperienceTab')}
              <span className="quickforge-dreaming-tab-count">{overview?.counts.experiences ?? 0}</span>
            </button>
            <button
              className="quickforge-dreaming-tab"
              type="button"
              role="tab"
              aria-selected={state.view === 'runs'}
              onClick={() => state.setView('runs')}
            >
              {t('dreamingHistory')}
              <span className="quickforge-dreaming-tab-count">{overview?.counts.runs ?? 0}</span>
            </button>
          </div>

          {state.view === 'experiences' ? (
            <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
              <input
                className="h-8 w-full max-w-56 rounded-md border border-transparent bg-[color-mix(in_oklab,var(--muted)_60%,transparent)] px-2.5 text-xs text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring"
                type="search"
                value={state.experienceQuery}
                placeholder={t('dreamingExperienceSearchPlaceholder')}
                aria-label={t('dreamingExperienceSearchPlaceholder')}
                onChange={(event) => {
                  state.setExperienceQuery(event.currentTarget.value)
                  state.setExperiencePage(1)
                }}
              />
              <Button
                variant="ghost"
                size="sm"
                type="button"
                disabled={state.openingFolder}
                onClick={() => void state.revealExperiencesFolder()}
              >
                {state.openingFolder ? t('loading') : t('dreamingExperienceOpenFolder')}
              </Button>
            </div>
          ) : null}
        </div>

        {state.view === 'experiences'
          ? renderDreamingExperiencesPanel({
            filteredCount: state.filteredExperiences.length,
            pagedExperiences: state.pagedExperiences,
            experiencePageSafe: state.experiencePageSafe,
            totalExperiencePages: state.totalExperiencePages,
            openingExperience: state.openingExperience,
            experienceError: state.experienceError,
            indexOpen: state.indexOpen,
            experienceIndex: overview?.experienceIndex ?? '',
            onRevealExperience: (name) => void state.revealExperience(name),
            onChangePage: state.setExperiencePage,
            onToggleIndex: () => state.setIndexOpen((value) => !value),
          })
          : renderDreamingRunsPanel({
            runs: state.runs,
            runPage: state.runPage,
            totalRunPages: state.totalRunPages,
            onSelectRun: state.setSelectedRunId,
            onLoadRuns: (page) => void state.loadRuns(page),
          })}
      </section>
    </div>
  )
}
