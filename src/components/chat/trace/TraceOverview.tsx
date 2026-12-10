import { useMemo, useRef, useState } from 'react'

import { t } from '@/lib/i18n'
import {
  formatTraceClock,
  formatTraceDuration,
  layoutTraceSpans,
  traceBounds,
  traceRows,
  traceTurnMarkers,
  type TraceLayoutMode,
  type TraceModel,
} from '@/lib/conversation-trace'

import type { TraceHoverState, TraceSelection } from './trace-view-helpers'

type TraceOverviewProps = {
  model: TraceModel
  mode: TraceLayoutMode
  spans: ReturnType<typeof layoutTraceSpans>
  markers: ReturnType<typeof traceTurnMarkers>
  selection: TraceSelection | null
  onSelectionChange: (selection: TraceSelection | null) => void
  selectedId: string | null
  onHover: (hover: TraceHoverState | null) => void
  onSelect: (id: string) => void
}

function setHoverSafe(
  onHover: (hover: TraceHoverState | null) => void,
  value: TraceHoverState,
) {
  onHover(value)
}

export function TraceOverview({
  model,
  mode,
  spans,
  markers,
  selection,
  onSelectionChange,
  selectedId,
  onHover,
  onSelect,
}: TraceOverviewProps) {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  const bounds = useMemo(() => traceBounds(model), [model])
  const rows = useMemo(() => traceRows(model), [model])
  const rowById = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows])

  const percentAt = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0) return 0
    return Math.min(Math.max(((clientX - rect.left) / rect.width) * 100, 0), 100)
  }

  const timeAt = (percent: number): number => {
    if (!bounds) return 0
    return bounds.min + (percent / 100) * bounds.span
  }

  const dragWindow = drag ?? null
  const highlight = dragWindow
    ? { left: Math.min(dragWindow.from, dragWindow.to), width: Math.abs(dragWindow.to - dragWindow.from) }
    : selection && bounds
      ? {
          left: ((selection.start - bounds.min) / bounds.span) * 100,
          width: ((selection.end - selection.start) / bounds.span) * 100,
        }
      : null

  return (
    <div className="quickforge-trace-overview">
      <div className="quickforge-trace-overview-head">
        <span className="quickforge-trace-overview-title">{t('trace.timelineTitle')}</span>
        <span className="quickforge-trace-overview-span">
          {bounds ? `${formatTraceClock(bounds.min)} – ${formatTraceClock(bounds.max)}` : ''}
        </span>
        <span className="quickforge-trace-overview-hint">
          {mode === 'time'
            ? t('trace.hintTime')
            : mode === 'duration'
              ? t('trace.hintDuration')
              : t('trace.hintSequence')}
        </span>
        {selection ? (
          <button
            className="quickforge-trace-overview-reset"
            type="button"
            onClick={() => onSelectionChange(null)}
          >
            {t('trace.clearSelection')}
          </button>
        ) : null}
      </div>

      <div className="quickforge-trace-overview-grid">
        <div className="quickforge-trace-lanes" aria-hidden="true">
          <span>{t('trace.laneInput')}</span>
          <span>{t('trace.laneModel')}</span>
          <span>{t('trace.laneTools')}</span>
        </div>
        <div
          className="quickforge-trace-track"
          ref={trackRef}
          onPointerDown={(event) => {
            if (mode !== 'time' || event.button !== 0) return
            const from = percentAt(event.clientX)
            setDrag({ from, to: from })
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={(event) => {
            if (!drag) return
            setDrag({ from: drag.from, to: percentAt(event.clientX) })
          }}
          onPointerUp={(event) => {
            if (!drag) return
            const to = percentAt(event.clientX)
            const from = drag.from
            setDrag(null)
            if (Math.abs(to - from) < 1.5) {
              onSelectionChange(null)
              return
            }
            onSelectionChange({
              start: timeAt(Math.min(from, to)),
              end: timeAt(Math.max(from, to)),
            })
            event.currentTarget.releasePointerCapture?.(event.pointerId)
          }}
          onContextMenu={(event) => {
            if (!selection) return
            event.preventDefault()
            onSelectionChange(null)
          }}
        >
          {(['input', 'model', 'tools'] as const).map((lane) => (
            <div className="quickforge-trace-lane" key={lane} data-lane={lane}>
              {spans.filter((span) => span.lane === lane).map((span) => {
                const row = rowById.get(span.id)
                const tool = row?.kind === 'tool' ? row.tool : null
                const step = row?.kind === 'step' ? row.step : null
                return (
                  <button
                    key={span.id}
                    type="button"
                    className="quickforge-trace-span"
                    data-lane={lane}
                    data-status={tool?.status}
                    data-selected={selectedId === span.id || undefined}
                    style={{ left: `${span.left}%`, width: `${span.width}%` }}
                    title={row ? `${formatTraceClock(row.at)} · ${formatTraceDuration(row.endAt - row.at)}` : undefined}
                    onMouseEnter={(event) => {
                      if (!row) return
                      setHoverSafe(onHover, { row, x: event.clientX + 12, y: event.clientY + 16 })
                    }}
                    onMouseLeave={() => onHover(null)}
                    onClick={() => onSelect(span.id)}
                  >
                    {step && step.tools.length > 1 ? <span className="quickforge-trace-span-parallel" aria-hidden="true" /> : null}
                  </button>
                )
              })}
            </div>
          ))}

          {markers.map((marker) => (
            <span
              key={marker.index}
              className="quickforge-trace-marker"
              style={{ left: `${marker.left}%` }}
              aria-hidden="true"
            />
          ))}

          {highlight && highlight.width > 0 ? (
            <span
              className="quickforge-trace-highlight"
              style={{ left: `${highlight.left}%`, width: `${highlight.width}%` }}
              aria-hidden="true"
            />
          ) : null}
        </div>
      </div>
    </div>
  )
}
