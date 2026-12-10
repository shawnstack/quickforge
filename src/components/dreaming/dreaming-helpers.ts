import { t } from '@/lib/i18n'
import {
  formatModelOptionLabel,
  modelRefKey,
  type DreamingExperience,
  type DreamingOverview,
  type DreamingSettings,
} from './dreaming-data'

export type DreamingTabView = 'experiences' | 'runs'

export type DreamingDotState = 'on' | 'off' | 'running' | 'error'

export type DreamingModelSelectOption = {
  value: string
  label: string
  ref: DreamingSettings['modelRef']
}

export const DREAMING_PAGE_SIZE = 20

export const DREAMING_CARD = 'rounded-xl border border-[color-mix(in_oklab,var(--border)_72%,transparent)] bg-background'
export const DREAMING_HAIRLINE = 'border-[color-mix(in_oklab,var(--border)_60%,transparent)]'

export const STATUS_KEY = {
  running: 'dreamingStatusRunning',
  succeeded: 'dreamingStatusSucceeded',
  failed: 'dreamingStatusFailed',
  skipped: 'dreamingStatusSkipped',
} as const

export const BADGE_TONE = {
  succeeded: 'quickforge-settings-badge-success',
  failed: 'quickforge-settings-badge-danger',
  running: 'quickforge-settings-badge-info',
  skipped: 'quickforge-settings-badge-muted',
} as const

export const STATE_TEXT_KEY = {
  on: 'dreamingStateOn',
  off: 'dreamingStateOff',
  running: 'dreamingStatusRunning',
  error: 'dreamingStateFailed',
} as const

export const ACTION_KEY = {
  write: 'dreamingActionWrite',
  rename: 'dreamingActionRename',
  archive: 'dreamingActionArchive',
} as const

/** Compute the top-level status indicator state from the current overview snapshot. */
export function statusDotState(overview: DreamingOverview | null): DreamingDotState {
  if (!overview) return 'off'
  if (overview.running) return 'running'
  if (!overview.settings.enabled) return 'off'
  if (overview.lastRun?.status === 'failed') return 'error'
  return 'on'
}

/** Filter experiences by case-insensitive title or description match. */
export function filterDreamingExperiences(
  experiences: DreamingExperience[],
  rawQuery: string,
): DreamingExperience[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return experiences
  return experiences.filter((entry) => (
    entry.title.toLowerCase().includes(query) || (entry.description ?? '').toLowerCase().includes(query)
  ))
}

/** Build selector options with "follow chat" first, followed by available model refs. */
export function buildDreamingModelOptions(overview: DreamingOverview | null): DreamingModelSelectOption[] {
  const options = (overview?.model?.available ?? []).filter((model) => model.ref)
  return [
    {
      value: '',
      label: overview?.model?.effective
        ? `${t('dreamingModelFollowChat')} · ${overview.model.effective}`
        : t('dreamingModelFollowChat'),
      ref: null as DreamingSettings['modelRef'],
    },
    ...options.map((model) => ({
      value: modelRefKey(model.ref),
      label: formatModelOptionLabel(model.name, model.provider),
      ref: model.ref as DreamingSettings['modelRef'],
    })),
  ]
}

/** Build localized content language options for dreaming outputs. */
export function buildDreamingLanguageOptions() {
  return [
    { value: 'auto', label: t('dreamingLanguageAuto') },
    { value: 'zh', label: t('dreamingLanguageZh') },
    { value: 'en', label: t('dreamingLanguageEn') },
  ]
}
