import { ChevronDown } from 'lucide-react'
import { t } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import {
  formatDreamingTimestamp,
  type DreamingExperience,
  type DreamingRun,
} from './dreaming-data'
import { RunMetrics, StatusBadge } from './DreamingPrimitives'

export type DreamingExperiencesPanelProps = {
  filteredCount: number
  pagedExperiences: DreamingExperience[]
  experiencePageSafe: number
  totalExperiencePages: number
  openingExperience: string
  experienceError: string
  indexOpen: boolean
  experienceIndex: string
  onRevealExperience: (name: string) => void
  onChangePage: (page: number) => void
  onToggleIndex: () => void
}

export type DreamingRunsPanelProps = {
  runs: DreamingRun[]
  runPage: number
  totalRunPages: number
  onSelectRun: (runId: string) => void
  onLoadRuns: (page: number) => void
}

/** Render the read-only paged experience list and collapsible index as plain JSX so shallow tree assertions keep full visibility. */
export function renderDreamingExperiencesPanel({
  filteredCount,
  pagedExperiences,
  experiencePageSafe,
  totalExperiencePages,
  openingExperience,
  experienceError,
  indexOpen,
  experienceIndex,
  onRevealExperience,
  onChangePage,
  onToggleIndex,
}: DreamingExperiencesPanelProps) {
  return (
    <div className="flex flex-col gap-3 p-5">
      <p className="quickforge-settings-row-description">{t('dreamingExperienceDescription')}</p>
      {filteredCount === 0 ? (
        <div className="text-sm text-muted-foreground">{t('dreamingExperienceEmpty')}</div>
      ) : (
        <ul className="quickforge-dreaming-list">
          {pagedExperiences.map((entry) => (
            <li className="quickforge-settings-list-item" key={entry.name}>
              <div className="quickforge-settings-list-item-main flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="min-w-0 truncate text-sm text-foreground" title={entry.name}>{entry.title}</span>
                  {entry.candidateSkill ? (
                    <span className="quickforge-settings-badge quickforge-settings-badge-info">
                      {t('dreamingExperienceCandidateSkill')}
                    </span>
                  ) : null}
                  {entry.general === false ? (
                    <span className="quickforge-settings-badge quickforge-settings-badge-muted">
                      {t('dreamingExperienceSpecific')}
                    </span>
                  ) : null}
                </div>
                {entry.description ? (
                  <span className="text-xs text-muted-foreground">
                    {t('dreamingExperienceWhenToUse')}: {entry.description}
                  </span>
                ) : null}
                <span className="text-xs text-muted-foreground">
                  {t('dreamingExperienceMeta', { chars: entry.chars, when: formatDreamingTimestamp(entry.updatedAt) })}
                </span>
                <span className="text-xs text-muted-foreground">
                  {(entry.readCount ?? 0) > 0
                    ? t('dreamingExperienceUsage', {
                      count: entry.readCount ?? 0,
                      when: formatDreamingTimestamp(entry.lastReadAt ?? entry.updatedAt),
                    })
                    : t('dreamingExperienceNeverUsed')}
                </span>
              </div>
              <div className="quickforge-settings-list-item-actions">
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  disabled={openingExperience === entry.name}
                  onClick={() => onRevealExperience(entry.name)}
                >
                  {openingExperience === entry.name ? t('loading') : t('dreamingExperienceOpen')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {totalExperiencePages > 1 ? (
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <Button
            variant="ghost"
            size="sm"
            type="button"
            disabled={experiencePageSafe <= 1}
            onClick={() => onChangePage(experiencePageSafe - 1)}
          >
            {t('dreamingPrev')}
          </Button>
          <span>{t('dreamingPage', { page: experiencePageSafe, total: totalExperiencePages })}</span>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            disabled={experiencePageSafe >= totalExperiencePages}
            onClick={() => onChangePage(experiencePageSafe + 1)}
          >
            {t('dreamingNext')}
          </Button>
        </div>
      ) : null}
      {experienceError ? <div className="quickforge-dreaming-error">{experienceError}</div> : null}
      <div className="flex flex-col gap-2">
        <button
          aria-expanded={indexOpen}
          className="quickforge-dreaming-advanced-toggle"
          type="button"
          onClick={onToggleIndex}
        >
          {t('dreamingExperienceIndex')}
          <span className="quickforge-dreaming-chevron" data-open={indexOpen} aria-hidden="true">
            <ChevronDown size={14} strokeWidth={2} />
          </span>
        </button>
        {indexOpen ? (
          <>
            <p className="quickforge-settings-row-description">{t('dreamingExperienceIndexDescription')}</p>
            <pre className="quickforge-dreaming-code">{experienceIndex || t('dreamingExperienceEmpty')}</pre>
          </>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">{t('dreamingExperienceReadOnly')}</p>
    </div>
  )
}

/** Render the paged dreaming run history list as plain JSX. */
export function renderDreamingRunsPanel({
  runs,
  runPage,
  totalRunPages,
  onSelectRun,
  onLoadRuns,
}: DreamingRunsPanelProps) {
  return (
    <div className="flex flex-col gap-3 p-5">
      <p className="quickforge-settings-row-description">{t('dreamingHistoryDescription')}</p>
      {runs.length === 0 ? (
        <div className="text-sm text-muted-foreground">{t('dreamingNoRuns')}</div>
      ) : (
        <ul className="quickforge-settings-list">
          {runs.map((run) => (
            <li className="quickforge-settings-list-item" key={run.id}>
              <button
                className="flex min-w-0 flex-1 flex-col gap-1 text-left"
                type="button"
                onClick={() => onSelectRun(run.id)}
              >
                <span className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge status={run.status} />
                  <span className="quickforge-settings-badge quickforge-settings-badge-muted">
                    {t(run.trigger === 'manual' ? 'dreamingTriggerManual' : 'dreamingTriggerSchedule')}
                  </span>
                  <span className="text-xs text-muted-foreground">{formatDreamingTimestamp(run.startedAt)}</span>
                </span>
                <RunMetrics run={run} />
                {run.summary ? <span className="quickforge-dreaming-summary">{run.summary}</span> : null}
                {run.error ? <span className="quickforge-dreaming-error">{run.error}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
      {totalRunPages > 1 ? (
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <Button variant="ghost" size="sm" type="button" disabled={runPage <= 1} onClick={() => onLoadRuns(runPage - 1)}>
            {t('dreamingPrev')}
          </Button>
          <span>{t('dreamingPage', { page: runPage, total: totalRunPages })}</span>
          <Button variant="ghost" size="sm" type="button" disabled={runPage >= totalRunPages} onClick={() => onLoadRuns(runPage + 1)}>
            {t('dreamingNext')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
