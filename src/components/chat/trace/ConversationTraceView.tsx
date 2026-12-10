import { useMemo, useRef, useState } from 'react'

import { getToolApprovalDisplayName } from '@/components/chat/panel-decoration/approval-card'
import { t } from '@/lib/i18n'
import {
  buildConversationTrace,
  formatTraceClock,
  formatTraceDuration,
  layoutTraceSpans,
  traceRows,
  traceTurnMarkers,
  type TraceLayoutMode,
  type TraceTurn,
} from '@/lib/conversation-trace'
import { cn } from '@/lib/utils'

import { TraceInspector } from './TraceInspector'
import { TraceLedger } from './TraceLedger'
import { TraceOverview } from './TraceOverview'
import {
  EMPTY_TRACE_MESSAGES,
  collectDimmedTraceRowIds,
  countMatchingTraceRows,
  filterVisibleTraceRows,
  readPendingToolCalls,
  useAgentRevision,
  useLiveClock,
  type TraceAgentLike,
  type TraceHoverState,
  type TraceSelection,
} from './trace-view-helpers'

import './conversation-trace.css'

export type { TraceAgentLike }

export type ConversationTraceViewProps = {
  agent: TraceAgentLike | null
  onOpenChat?: () => void
  className?: string
}

export function ConversationTraceView({
  agent,
  onOpenChat,
  className,
}: ConversationTraceViewProps) {
  const revision = useAgentRevision(agent)
  const pending = useMemo(() => readPendingToolCalls(agent, revision), [agent, revision])
  const clock = useLiveClock(pending.size > 0)

  const messages = agent?.state.messages
  const model = useMemo(
    () => buildConversationTrace(messages ?? EMPTY_TRACE_MESSAGES, { pendingToolCalls: pending, now: clock }),
    [messages, pending, clock],
  )

  const [mode, setMode] = useState<TraceLayoutMode>('duration')
  const [query, setQuery] = useState('')
  const [selection, setSelection] = useState<TraceSelection | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [collapsedTurns, setCollapsedTurns] = useState<ReadonlySet<number>>(() => new Set())
  const [collapsedSteps, setCollapsedSteps] = useState<ReadonlySet<string>>(() => new Set())
  const [hover, setHover] = useState<TraceHoverState | null>(null)

  const rows = useMemo(() => traceRows(model), [model])
  const selected = useMemo(() => rows.find((row) => row.id === selectedId) ?? null, [rows, selectedId])
  const spans = useMemo(() => layoutTraceSpans(model, mode), [model, mode])
  const markers = useMemo(() => (mode === 'time' ? traceTurnMarkers(model) : []), [model, mode])

  const visibleRows = useMemo(() => filterVisibleTraceRows(rows, selection), [rows, selection])
  const dimmedIds = useMemo(() => collectDimmedTraceRowIds(rows, query), [rows, query])
  const matchCount = useMemo(() => countMatchingTraceRows(rows, query), [rows, query])

  const ledgerRef = useRef<HTMLDivElement | null>(null)

  const revealRow = (id: string) => {
    const row = rows.find((item) => item.id === id)
    if (!row) return
    setCollapsedTurns((current) => {
      if (!current.has(row.turnIndex)) return current
      const next = new Set(current)
      next.delete(row.turnIndex)
      return next
    })
    if (row.kind === 'tool') {
      setCollapsedSteps((current) => {
        if (!current.has(row.stepId)) return current
        const next = new Set(current)
        next.delete(row.stepId)
        return next
      })
    }
    window.requestAnimationFrame(() => {
      const element = ledgerRef.current?.querySelector<HTMLElement>(`[data-trace-row="${CSS.escape(id)}"]`)
      element?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    })
  }

  const selectRow = (id: string, options?: { reveal?: boolean }) => {
    setSelectedId(id)
    if (options?.reveal) revealRow(id)
  }

  const toggleTurn = (index: number) => {
    setCollapsedTurns((current) => {
      const next = new Set(current)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  const toggleStep = (id: string) => {
    setCollapsedSteps((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const allCollapsed = model.turns.length > 0
    && model.turns.every((turn) => collapsedTurns.has(turn.index))

  const toggleAll = () => {
    if (allCollapsed) {
      setCollapsedTurns(new Set())
      setCollapsedSteps(new Set())
      return
    }
    setCollapsedTurns(new Set(model.turns.map((turn) => turn.index)))
    setCollapsedSteps(new Set(model.turns.flatMap((turn) => turn.steps.map((step) => step.id))))
  }

  const empty = model.turns.every((turn) => turn.steps.length === 0)

  return (
    <div className={cn('quickforge-trace', className)}>
      <div className="quickforge-trace-toolbar">
        <div className="quickforge-trace-seg" role="group" aria-label={t('trace.timelineTitle')}>
          {(['sequence', 'duration', 'time'] as TraceLayoutMode[]).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={mode === value}
              onClick={() => {
                setMode(value)
                if (value !== 'time') setSelection(null)
              }}
            >
              {value === 'sequence' ? t('trace.modeSequence') : value === 'duration' ? t('trace.modeDuration') : t('trace.modeTime')}
            </button>
          ))}
        </div>

        <button className="quickforge-trace-action" type="button" onClick={toggleAll} disabled={empty}>
          {allCollapsed ? t('trace.expandAll') : t('trace.collapseAll')}
        </button>

        <span className="quickforge-trace-toolbar-spacer" />

        {query.trim() ? (
          <span className="quickforge-trace-count">{t('trace.matchCount', { count: matchCount })}</span>
        ) : null}

        <label className="quickforge-trace-search">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            type="search"
            value={query}
            placeholder={t('trace.searchPlaceholder')}
            aria-label={t('trace.searchPlaceholder')}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </div>

      {empty ? (
        <div className="quickforge-trace-empty">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
          </svg>
          <p className="quickforge-trace-empty-title">{t('trace.emptyTitle')}</p>
          <p className="quickforge-trace-empty-body">{t('trace.emptyBody')}</p>
        </div>
      ) : (
        <>
          <TraceOverview
            model={model}
            mode={mode}
            spans={spans}
            markers={markers}
            selection={selection}
            onSelectionChange={setSelection}
            selectedId={selectedId}
            onHover={setHover}
            onSelect={selectRow}
          />

          <div className="quickforge-trace-body">
            <TraceLedger
              ledgerRef={ledgerRef}
              model={model}
              visibleRows={visibleRows}
              selection={selection}
              selectedId={selectedId}
              dimmedIds={dimmedIds}
              collapsedTurns={collapsedTurns}
              collapsedSteps={collapsedSteps}
              clock={clock}
              onToggleTurn={toggleTurn}
              onToggleStep={toggleStep}
              onSelectRow={selectRow}
            />

            {selected ? (
              <TraceInspector
                row={selected}
                onClose={() => setSelectedId(null)}
                onOpenChat={onOpenChat ? () => onOpenChat() : undefined}
              />
            ) : null}
          </div>
        </>
      )}

      {hover ? (
        <div
          className="quickforge-trace-tooltip"
          style={{ left: hover.x, top: hover.y }}
          role="tooltip"
        >
          <strong>{hover.row.kind === 'tool' ? getToolApprovalDisplayName(hover.row.tool.name) : hover.row.kind === 'step' ? t('trace.badgeAssistant') : t('trace.badgeUser')}</strong>
          <span>
            {formatTraceClock(hover.row.at)} → {formatTraceClock(hover.row.endAt)} · {formatTraceDuration(hover.row.endAt - hover.row.at)}
          </span>
        </div>
      ) : null}
    </div>
  )
}

export type { TraceTurn }
