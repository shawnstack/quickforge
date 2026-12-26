import { t } from '@/lib/i18n'
import { InfoTip } from '@/components/ui/info-tip'
import { HOOK_EVENT_LABEL_KEYS, type HookExecutionRecord } from '@/lib/hooks-settings'
import { EXECUTIONS_PAGE_SIZE, formatClockTime, formatDuration } from './hook-helpers'

export type HookExecutionsSectionProps = {
  executions: HookExecutionRecord[]
  loading: boolean
  error: string
  page: number
  total: number
  expandedExecutionId: string | null
  onRetry: () => void
  onToggleExpanded: (executionId: string | null) => void
  onChangePage: (page: number) => void
}

function renderExecutionRow(
  record: HookExecutionRecord,
  expandedExecutionId: string | null,
  onToggleExpanded: (executionId: string | null) => void,
) {
  const failed = record.status !== 'success'
  const statusBadgeClass = record.status === 'success'
    ? 'quickforge-settings-badge-success'
    : record.status === 'error'
      ? 'quickforge-settings-badge-danger'
      : 'quickforge-settings-badge-warning'
  const statusLabel = record.status === 'success'
    ? t('hooksStatusSuccess')
    : record.status === 'error'
      ? t('hooksStatusError')
      : t('hooksStatusTimeout')
  const eventLabelKey = record.event === 'test' ? undefined : HOOK_EVENT_LABEL_KEYS[record.event]
  const expanded = expandedExecutionId === record.id
  return (
    <div className="border-b border-[color-mix(in_oklab,var(--border)_78%,transparent)] last:border-b-0" key={record.id}>
      <div className="flex min-h-12 flex-wrap items-center gap-3 px-5 py-2 transition-colors duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out) hover:bg-[color-mix(in_oklab,var(--muted)_26%,transparent)]">
        <span className="w-11 shrink-0 font-mono text-xs text-muted-foreground">{formatClockTime(record.startedAt)}</span>
        <span className="shrink-0 text-[0.8125rem] font-medium">{record.hookName}</span>
        <span className="quickforge-settings-badge quickforge-settings-badge-muted">
          {eventLabelKey ? t(eventLabelKey) : record.event}
        </span>
        {record.test ? (
          <span className="quickforge-settings-badge quickforge-settings-badge-info">{t('hooksTestExecution')}</span>
        ) : null}
        <span className="ml-auto shrink-0 font-mono text-xs text-muted-foreground">{formatDuration(record.durationMs)}</span>
        <span className={`quickforge-settings-badge ${statusBadgeClass}`}>
          <span aria-hidden="true" className="inline-block size-1.5 rounded-full bg-current"></span>
          {statusLabel}
        </span>
        {failed && record.output ? (
          <button
            type="button"
            className="rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors duration-(--quickforge-dur-fast) ease-(--quickforge-ease-out) hover:bg-[color-mix(in_oklab,var(--muted)_60%,transparent)] hover:text-foreground"
            aria-expanded={expanded ? 'true' : 'false'}
            onClick={() => onToggleExpanded(expanded ? null : record.id)}
          >{expanded ? t('hooksHideOutput') : t('hooksViewOutput')}</button>
        ) : null}
      </div>
      {expanded && record.output ? (
        <pre className="quickforge-list-item-in mx-5 mb-3 overflow-x-auto rounded-[0.625rem] bg-[color-mix(in_oklab,var(--muted)_40%,transparent)] px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">{record.output}</pre>
      ) : null}
    </div>
  )
}

/** 渲染 Hook 执行记录分页列表，保持扁平 JSX 以兼容浅层测试夹具。 */
export function renderHookExecutionsSection({
  executions,
  loading,
  error,
  page,
  total,
  expandedExecutionId,
  onRetry,
  onToggleExpanded,
  onChangePage,
}: HookExecutionsSectionProps) {
  return (
    <section className="quickforge-settings-section" aria-label={t('hooksExecutions')}>
      <div className="quickforge-settings-list-header">
        <div>
          <div className="quickforge-settings-row-title">
            {t('hooksExecutions')}
            <InfoTip label={t('hooksExecutionsInfo')} />
          </div>
        </div>
      </div>

      {error ? (
        <div className="flex flex-wrap items-center gap-3 px-5 py-4 text-sm text-muted-foreground">
          <span className="min-w-0 flex-1">{t('hooksExecutionsLoadFailed')}</span>
          <button
            type="button"
            className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
            onClick={onRetry}
          >{t('retry')}</button>
        </div>
      ) : loading ? (
        <div className="quickforge-settings-empty-row">{t('loading')}</div>
      ) : executions.length === 0 ? (
        <div className="quickforge-settings-empty-row">{t('hooksExecutionsEmpty')}</div>
      ) : executions.map((record) => renderExecutionRow(record, expandedExecutionId, onToggleExpanded))}

      {total > 0 ? (
        <div className="flex flex-wrap items-center justify-center gap-2 border-t border-[color-mix(in_oklab,var(--border)_60%,transparent)] px-5 py-3">
          <button
            type="button"
            className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
            disabled={loading || page <= 0}
            onClick={() => onChangePage(page - 1)}
          >{t('previousPage')}</button>
          <span className="min-w-0 px-1 text-xs text-muted-foreground">
            {t('paginationSummary', {
              page: page + 1,
              pages: Math.max(1, Math.ceil(total / EXECUTIONS_PAGE_SIZE)),
              total,
            })}
          </span>
          <button
            type="button"
            className="quickforge-settings-button quickforge-settings-button-secondary quickforge-settings-button-compact"
            disabled={loading || (page + 1) * EXECUTIONS_PAGE_SIZE >= total}
            onClick={() => onChangePage(page + 1)}
          >{t('nextPage')}</button>
        </div>
      ) : null}
    </section>
  )
}
