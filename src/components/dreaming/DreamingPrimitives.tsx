import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { t } from '@/lib/i18n'
import { InfoTip } from '@/components/ui/info-tip'
import {
  formatDreamingDuration,
  type DreamingAction,
  type DreamingRun,
} from './dreaming-data'
import {
  ACTION_KEY,
  BADGE_TONE,
  DREAMING_CARD,
  DREAMING_HAIRLINE,
  STATUS_KEY,
} from './dreaming-helpers'

/** Label above control in shadcn field layout. */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
        {label}
        {hint ? <InfoTip label={hint} /> : null}
      </span>
      {children}
    </div>
  )
}

/** Render a toned badge for a dreaming run status. */
export function StatusBadge({ status }: { status: DreamingRun['status'] }) {
  return <span className={`quickforge-settings-badge ${BADGE_TONE[status]}`}>{t(STATUS_KEY[status])}</span>
}

/** Inline metric cluster summarizing a run without opening its detail view. */
export function RunMetrics({ run }: { run: DreamingRun }) {
  return (
    <div className="quickforge-dreaming-metrics">
      <span>{t('dreamingRunSessions')} {run.sessionCount}</span>
      <span data-tone="added" title={`${t('dreamingRunAdded')} +${run.createdCount}`}>+{run.createdCount}</span>
      <span data-tone="removed" title={`${t('dreamingRunRemoved')} -${run.retiredCount}`}>-{run.retiredCount}</span>
      <span title={t('dreamingRunDuration')}>{formatDreamingDuration(run.durationMs)}</span>
    </div>
  )
}

/** Stat tile strip reusing the dreaming metrics tone palette. */
export function StatStrip({ stats }: { stats: { label: string; value: string; tone?: 'added' | 'removed' }[] }) {
  return (
    <div className={`quickforge-dreaming-stats border-t ${DREAMING_HAIRLINE}`}>
      {stats.map(({ label, value, tone }) => (
        <div className="quickforge-dreaming-stat" data-tone={tone} key={label}>
          <span className="quickforge-dreaming-stat-label">{label}</span>
          <span className="quickforge-dreaming-stat-value">{value}</span>
        </div>
      ))}
    </div>
  )
}

/** Diff-style list of memory actions recorded by a dreaming run. */
export function ActionList({ actions }: { actions: DreamingAction[] }) {
  if (actions.length === 0) return <p className="text-sm text-muted-foreground">{t('dreamingRunNoActions')}</p>
  return (
    <ul className="quickforge-dreaming-diff">
      {actions.map((action, index) => (
        <li
          className="quickforge-dreaming-diff-item"
          data-tone={action.kind === 'archive' ? 'removed' : 'added'}
          key={`${action.kind}|${action.scope}|${action.name}|${index}`}
        >
          <span className="quickforge-dreaming-diff-mark" aria-hidden="true">
            {action.kind === 'archive' ? '−' : action.kind === 'rename' ? '→' : '+'}
          </span>
          <div className="quickforge-dreaming-diff-body">
            <span className="quickforge-dreaming-diff-text">
              {action.title || action.name}
              {action.from ? ` ← ${action.from}` : ''}
            </span>
            <span className="quickforge-dreaming-diff-note">
              {t(ACTION_KEY[action.kind])} · {action.scope === 'experience' ? t('dreamingScopeExperience') : t('dreamingScopeWorking')}
            </span>
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Collapsible card section used for expandable diagnostic details. */
export function SectionToggle({
  title,
  count,
  description,
  defaultOpen = false,
  children,
}: {
  title: string
  count?: number
  description?: string
  defaultOpen?: boolean
  children: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className={DREAMING_CARD}>
      <button
        className="quickforge-dreaming-toggle-row"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="quickforge-dreaming-toggle-label">
          <span className="quickforge-dreaming-chevron" data-open={open} aria-hidden="true">
            <ChevronDown size={14} strokeWidth={2} />
          </span>
          {title}
          {typeof count === 'number' ? <span className="quickforge-dreaming-toggle-count">{count}</span> : null}
        </span>
      </button>
      {open ? (
        <div className="flex flex-col gap-2 px-5 pb-3">
          {description ? <p className="quickforge-settings-row-description">{description}</p> : null}
          {children}
        </div>
      ) : null}
    </section>
  )
}
