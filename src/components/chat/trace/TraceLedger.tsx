import type { RefObject } from 'react'

import { t } from '@/lib/i18n'
import {
  formatTraceClock,
  formatTraceDuration,
  type TraceModel,
  type TraceRow,
} from '@/lib/conversation-trace'

import { TraceRowButton } from './TraceRowButton'
import type { TraceSelection } from './trace-view-helpers'

type TraceLedgerProps = {
  ledgerRef: RefObject<HTMLDivElement | null>
  model: TraceModel
  visibleRows: TraceRow[]
  selection: TraceSelection | null
  selectedId: string | null
  dimmedIds: ReadonlySet<string>
  collapsedTurns: ReadonlySet<number>
  collapsedSteps: ReadonlySet<string>
  clock: number
  onToggleTurn: (index: number) => void
  onToggleStep: (id: string) => void
  onSelectRow: (id: string) => void
}

export function TraceLedger({
  ledgerRef,
  model,
  visibleRows,
  selection,
  selectedId,
  dimmedIds,
  collapsedTurns,
  collapsedSteps,
  clock,
  onToggleTurn,
  onToggleStep,
  onSelectRow,
}: TraceLedgerProps) {
  return (
    <div className="quickforge-trace-ledger" ref={ledgerRef}>
      {visibleRows.length === 0 ? (
        <div className="quickforge-trace-empty quickforge-trace-empty-inline">
          <p className="quickforge-trace-empty-title">{t('trace.noMatchTitle')}</p>
          <p className="quickforge-trace-empty-body">
            {selection ? t('trace.noMatchSelection') : t('trace.noMatchBody')}
          </p>
        </div>
      ) : (
        model.turns.map((turn) => {
          const turnRows = visibleRows.filter((row) => row.turnIndex === turn.index)
          if (!turnRows.length) return null
          const collapsed = collapsedTurns.has(turn.index)
          const toolCount = turnRows.filter((row) => row.kind === 'tool').length
          return (
            <section className="quickforge-trace-turn" key={turn.index}>
              <button
                className="quickforge-trace-turn-head"
                type="button"
                aria-expanded={!collapsed}
                onClick={() => onToggleTurn(turn.index)}
              >
                <span className="quickforge-trace-chevron" data-collapsed={collapsed || undefined} aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </span>
                <span className="quickforge-trace-turn-index">{t('trace.turnLabel', { index: turn.index })}</span>
                <span className="quickforge-trace-turn-time">{formatTraceClock(turn.startAt)}</span>
                <span className="quickforge-trace-turn-stat">
                  {t('trace.turnStat', {
                    steps: turn.steps.length,
                    tools: toolCount,
                    duration: formatTraceDuration(turn.endAt - turn.startAt),
                  })}
                </span>
              </button>

              {collapsed ? null : (
                <div className="quickforge-trace-turn-body">
                  {turnRows.filter((row) => row.kind === 'user').map((row) => (
                    <TraceRowButton
                      key={row.id}
                      row={row}
                      selected={selectedId === row.id}
                      dimmed={dimmedIds.has(row.id)}
                      now={clock}
                      onSelect={() => onSelectRow(row.id)}
                    />
                  ))}
                  {turn.steps.map((step) => {
                    const stepRows = turnRows.filter(
                      (row) => row.kind === 'step' && row.id === step.id,
                    )
                    const toolRows = turnRows.filter(
                      (row) => row.kind === 'tool' && row.stepId === step.id,
                    )
                    if (!stepRows.length && !toolRows.length) return null
                    const stepCollapsed = collapsedSteps.has(step.id)
                    const stepRow = stepRows[0]
                    return (
                      <div className="quickforge-trace-step" key={step.id}>
                        <div className="quickforge-trace-step-head">
                          <button
                            className="quickforge-trace-step-toggle"
                            type="button"
                            aria-expanded={!stepCollapsed}
                            aria-label={t('trace.collapseStep')}
                            disabled={!toolRows.length}
                            onClick={() => onToggleStep(step.id)}
                          >
                            <span className="quickforge-trace-chevron" data-collapsed={stepCollapsed || undefined} aria-hidden="true">
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                                <path d="m6 9 6 6 6-6" />
                              </svg>
                            </span>
                          </button>
                          {stepRow ? (
                            <TraceRowButton
                              row={stepRow}
                              selected={selectedId === stepRow.id}
                              dimmed={dimmedIds.has(stepRow.id)}
                              now={clock}
                              onSelect={() => onSelectRow(stepRow.id)}
                              inline
                            />
                          ) : null}
                        </div>
                        {stepCollapsed || !toolRows.length ? null : (
                          <div className="quickforge-trace-tool-rows">
                            {toolRows.map((row) => (
                              <TraceRowButton
                                key={row.id}
                                row={row}
                                selected={selectedId === row.id}
                                dimmed={dimmedIds.has(row.id)}
                                now={clock}
                                onSelect={() => onSelectRow(row.id)}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          )
        })
      )}
    </div>
  )
}
