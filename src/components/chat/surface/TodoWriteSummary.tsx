import { memo, useEffect, useId, useRef, useState } from 'react'
import { t } from '@/lib/i18n'
import { todoStatusLabel } from '@/lib/todo-status'
import { TodoStatusIcon } from '@/lib/todo-status-icon'
import {
  shouldRetireTodoSummary,
  todoWriteCounts,
  type TodoWriteItem,
  type TodoWriteSnapshot,
} from '../panel-decoration/todo-write-summary'

const RING_CIRCUMFERENCE = 2 * Math.PI * 9
const RETIRE_DURATION_MS = 140
const HOVER_CLOSE_DELAY_MS = 120

export type TodoWriteSummaryProps = {
  snapshot: { snapshot: TodoWriteSnapshot; key: string } | null
  idle: boolean
}

/** `(hover: none)`: touch surfaces cannot hover, so they need the click latch. */
function hoverUnavailable(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(hover: none)').matches
}

export const TodoWriteSummary = memo(function TodoWriteSummary({ snapshot, idle }: TodoWriteSummaryProps) {
  const latest = snapshot
  const todos = latest?.snapshot.todos ?? []
  const counts = todoWriteCounts(todos)
  const complete = counts.total > 0 && counts.completed === counts.total
  const snapshotKey = latest?.key ?? ''
  const popoverId = `quickforge-todo-popover-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`

  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [pinned, setPinned] = useState(false)
  const closeTimerRef = useRef<number | null>(null)
  const pointerDownRef = useRef(false)
  const [retiredKey, setRetiredKey] = useState<string | null>(null)
  const [retiringKey, setRetiringKey] = useState<string | null>(null)
  const [trackedOpenKey, setTrackedOpenKey] = useState('')

  const clearCloseTimer = () => {
    if (closeTimerRef.current === null) return
    window.clearTimeout(closeTimerRef.current)
    closeTimerRef.current = null
  }

  useEffect(() => clearCloseTimer, [])

  if (snapshotKey === '' && trackedOpenKey !== '') {
    setTrackedOpenKey('')
    setPinned(false)
    setHovered(false)
    setFocused(false)
  } else if (snapshotKey !== '' && trackedOpenKey !== snapshotKey) {
    setTrackedOpenKey(snapshotKey)
  }

  const open = todos.length > 0 && (hovered || focused || pinned)

  const scheduleCollapse = () => {
    clearCloseTimer()
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null
      setHovered(false)
    }, HOVER_CLOSE_DELAY_MS)
  }

  const closePopover = () => {
    clearCloseTimer()
    setHovered(false)
    setFocused(false)
    setPinned(false)
  }

  // The pill's own click is the pointerless path: on touch (no hover) it latches
  // the list open, and a second tap closes it. On a mouse the popover is already
  // open from hover, so a click must not pin content the pointer is about to
  // leave.
  const handlePillClick = () => {
    if (!hoverUnavailable()) return
    clearCloseTimer()
    setHovered(false)
    setFocused(false)
    setPinned((value) => !value)
  }

  const shouldRetire = shouldRetireTodoSummary({ todos, idle })
  if (shouldRetire && snapshotKey !== '' && retiringKey !== snapshotKey) {
    setRetiringKey(snapshotKey)
  }
  const retired = snapshotKey !== '' && retiredKey === snapshotKey
  const latched = snapshotKey !== '' && retiringKey === snapshotKey
  const fading = (shouldRetire || latched) && !retired

  useEffect(() => {
    if (!fading) return undefined
    const timer = setTimeout(() => setRetiredKey(snapshotKey), RETIRE_DURATION_MS)
    return () => clearTimeout(timer)
  }, [fading, snapshotKey])

  if (todos.length === 0) return null
  if (retired) return null

  const progress = counts.total > 0 ? counts.completed / counts.total : 0
  const ringOffset = (RING_CIRCUMFERENCE * (1 - progress)).toFixed(2)
  const count = `${counts.completed}/${counts.total}`

  return (
    <section
      className="quickforge-todo-summary"
      aria-label={t('todoWriteTitle')}
      data-expanded={String(open)}
      data-complete={String(complete)}
      data-running={String(counts.inProgress > 0)}
      data-fading={String(fading)}
      inert={fading ? true : undefined}
    >
      {/* The pointer/focus target. The popover lives inside it so the pointer can
          travel from the pill into the card without leaving the subtree. */}
      <div
        className="quickforge-todo-summary-trigger"
        onPointerOver={(event) => {
          if (event.pointerType === 'touch') return
          clearCloseTimer()
          setHovered(true)
        }}
        onPointerOut={(event) => {
          if (event.pointerType === 'touch') return
          const next = event.relatedTarget as Node | null
          if (next && event.currentTarget.contains(next)) return
          scheduleCollapse()
        }}
        onPointerDown={() => {
          pointerDownRef.current = true
        }}
        onPointerUp={() => {
          pointerDownRef.current = false
        }}
        onPointerCancel={() => {
          pointerDownRef.current = false
        }}
        onFocus={() => {
          if (pointerDownRef.current) return
          clearCloseTimer()
          setFocused(true)
        }}
        onBlur={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
          setFocused(false)
        }}
      >
        <button
          type="button"
          className="quickforge-todo-summary-toggle"
          aria-expanded={open}
          aria-controls={popoverId}
          aria-label={`${t('todoWriteTitle')} ${count}`}
          onClick={handlePillClick}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !open) return
            event.stopPropagation()
            closePopover()
          }}
        >
          {/* Style carries only the arc offset so the CSS transition runs from
              the previous value instead of restarting on a rebuilt node. */}
          <span
            className="quickforge-todo-summary-ring"
            aria-hidden="true"
            style={{ '--quickforge-todo-ring-offset': ringOffset } as React.CSSProperties}
          >
            <svg viewBox="0 0 24 24">
              <circle className="quickforge-todo-summary-ring-track" cx="12" cy="12" r="9" />
              <circle className="quickforge-todo-summary-ring-bar" cx="12" cy="12" r="9" transform="rotate(-90 12 12)" />
            </svg>
            <svg className="quickforge-todo-summary-ring-check" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="9" />
              <path d="m8.4 12.4 2.3 2.3 4.9-5.6" />
            </svg>
          </span>
          {/* The count is the whole collapsed state. The list itself is in the
              popover, and the pill's accessible name already carries the tally. */}
          <span className="quickforge-todo-summary-count" aria-hidden="true">{count}</span>
        </button>
        {/* Always mounted and driven by `data-open`: the collapse is a CSS
            transition (opacity + a small downward slide), and the closed state is
            `visibility: hidden` + `pointer-events: none` — it holds nothing
            focusable, so a closed popover cannot be tabbed into. */}
        <div className="quickforge-todo-summary-popover" id={popoverId} data-open={String(open)}>
          <div className="quickforge-todo-summary-popover-card">
            {/* The popover is just the list. No heading, no tally, no "working
                on" restatement: each row carries its own status through icon,
                colour and weight. */}
            <ul className="quickforge-todo-summary-list">
              {todos.map((todo: TodoWriteItem, index) => (
                <li
                  key={`${index}:${todo.content}`}
                  className={`quickforge-todo-summary-item quickforge-todo-summary-item--${todo.status}`}
                >
                  <span className="quickforge-todo-summary-status-icon">
                    <TodoStatusIcon status={todo.status} />
                  </span>
                  {/* Visually hidden, kept for screen readers: the glyph is the
                      only status signal on screen. */}
                  <span className="quickforge-todo-summary-status-label">{todoStatusLabel(todo.status)}</span>
                  <span className="quickforge-todo-summary-content">{todo.content}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  )
})
