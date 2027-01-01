import { memo, useCallback, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { emitReadingIntent } from '../scroll-sync'
import { shouldToggleProcessSummary } from '../panel-decoration/process-folding/state'
import { readProcessExpandedState, writeProcessExpandedState } from './process-expanded-store'
import type { ProcessFilterMode, ProcessFilterSummary, ProcessReadBatchEntry } from './process-timeline-grouping'
import type { ProcessTimelineItem } from './process-turn-model'

function ProcessBatchChevronIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m9 18 6-6-6-6" />
    </svg>
  )
}

function ProcessBatchIcon({ kind }: { kind: 'search' | 'file' }) {
  if (kind === 'file') {
    return (
      <svg className="quickforge-tool-type-icon shrink-0" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
        <path d="M14 2v6h6" />
        <path d="M16 13H8" />
        <path d="M16 17H8" />
        <path d="M10 9H8" />
      </svg>
    )
  }
  return (
    <svg className="quickforge-tool-type-icon shrink-0" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  )
}

export const ProcessFilterBar = memo(function ProcessFilterBar({
  filterMode,
  summary,
  onChange,
}: {
  filterMode: ProcessFilterMode
  summary: ProcessFilterSummary
  onChange: (mode: ProcessFilterMode) => void
}) {
  if (!summary.showFilter) return null
  const filterHint = filterMode === 'key'
    ? t('processFilterHintKeyOnly', { count: summary.keyToolCalls })
    : summary.foldedReadCount > 0
      ? t('processFilterHintBatch', { count: summary.foldedReadCount })
      : ''

  return (
    <div className="quickforge-process-filter-bar" data-filter-mode={filterMode}>
      <div className="quickforge-process-filter-pills" role="group" aria-label={t('processFilterAll')}>
        <button
          type="button"
          className="quickforge-process-filter-pill"
          aria-pressed={filterMode === 'all'}
          onClick={() => onChange('all')}
        >
          {t('processFilterAll')}
        </button>
        <button
          type="button"
          className="quickforge-process-filter-pill"
          aria-pressed={filterMode === 'key'}
          onClick={() => onChange('key')}
        >
          {t('processFilterKeyOnly')}
        </button>
      </div>
      {filterHint ? <span className="quickforge-process-filter-hint">{filterHint}</span> : null}
    </div>
  )
})

type ProcessReadBatchViewProps = {
  scopeKey: string
  turnKey: string
  batch: ProcessReadBatchEntry
  isGroupStreaming: boolean
  renderItem: (item: ProcessTimelineItem, healedError: boolean) => ReactNode
}

export const ProcessReadBatchView = memo(function ProcessReadBatchView({
  scopeKey,
  turnKey,
  batch,
  isGroupStreaming,
  renderItem,
}: ProcessReadBatchViewProps) {
  const storageKey = `${turnKey}:${batch.batchKey}`
  const stateToken = `${scopeKey}|${storageKey}`
  const [expandedState, setExpandedState] = useState(() => ({
    token: stateToken,
    expanded: readProcessExpandedState(scopeKey, storageKey, false),
  }))
  const expanded = expandedState.token === stateToken
    ? expandedState.expanded
    : readProcessExpandedState(scopeKey, storageKey, false)
  const bodyId = `quickforge-${storageKey.replace(/[^a-z0-9_-]+/gi, '-')}`

  const toggle = useCallback((target: HTMLElement) => {
    const next = !expanded
    writeProcessExpandedState(scopeKey, storageKey, next)
    setExpandedState({ token: stateToken, expanded: next })
    emitReadingIntent(target)
  }, [expanded, scopeKey, stateToken, storageKey])

  const handlePointerDown = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    if (!shouldToggleProcessSummary(isGroupStreaming, 'pointerdown', event)) return
    event.stopPropagation()
    toggle(event.currentTarget)
  }, [isGroupStreaming, toggle])

  const handleClick = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    event.stopPropagation()
    if (!shouldToggleProcessSummary(isGroupStreaming, 'click', event)) return
    toggle(event.currentTarget)
  }, [isGroupStreaming, toggle])

  return (
    <div
      className="quickforge-process-read-batch"
      data-expanded={String(expanded)}
      data-running={batch.isRunning ? 'true' : undefined}
      data-batch-count={String(batch.items.length)}
    >
      <button
        type="button"
        className="quickforge-process-read-batch-summary"
        aria-controls={bodyId}
        aria-expanded={expanded}
        aria-label={`${batch.label} · ${expanded ? t('processReadBatchCollapse') : t('processReadBatchExpand')}`}
        onPointerDown={handlePointerDown}
        onClick={handleClick}
      >
        <ProcessBatchIcon kind={batch.iconKind} />
        <span className="quickforge-process-read-batch-main">
          <span
            className={cn(
              'quickforge-process-read-batch-label',
              batch.isRunning && 'quickforge-tool-running-sweep',
            )}
          >
            {batch.label}
          </span>
          {batch.preview ? (
            <span className="quickforge-process-read-batch-preview">
              · {batch.preview}
            </span>
          ) : null}
        </span>
        <span className="quickforge-process-read-batch-meta">
          {batch.durationText ? <span className="quickforge-process-read-batch-duration">{batch.durationText}</span> : null}
          <span className="quickforge-process-read-batch-chevron" aria-hidden="true">
            <ProcessBatchChevronIcon />
          </span>
        </span>
      </button>
      <div id={bodyId} className="quickforge-process-read-batch-body">
        <div className="quickforge-process-read-batch-inner">
          <div className="quickforge-process-read-batch-list">
            {batch.items.map((item) => renderItem(item, false))}
          </div>
        </div>
      </div>
    </div>
  )
})
