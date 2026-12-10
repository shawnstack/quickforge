import { useEffect, useState } from 'react'

import type { AgentMessage } from '@/components/chat/surface/ChatTypes'
import { traceRowMatches, type TraceRow } from '@/lib/conversation-trace'

export type TraceAgentLike = {
  state: {
    messages: AgentMessage[]
    pendingToolCalls?: ReadonlySet<string> | readonly string[]
  }
  subscribe?: (listener: (event: { type: string }) => void) => () => void
}

export type TraceSelection = {
  start: number
  end: number
}

export type TraceHoverState = {
  row: TraceRow
  x: number
  y: number
}

const TRACE_EVENTS = new Set([
  'tool_execution_start',
  'tool_execution_update',
  'tool_execution_end',
  'message_end',
  'messages_replaced',
  'agent_start',
  'agent_end',
])

export const EMPTY_TRACE_MESSAGES: AgentMessage[] = []

/** Re-render when the agent publishes a message-level event (App does not re-render per event). */
export function useAgentRevision(agent: TraceAgentLike | null): number {
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!agent?.subscribe) return undefined
    return agent.subscribe((event) => {
      if (TRACE_EVENTS.has(event.type)) setRevision((value) => value + 1)
    })
  }, [agent])
  return revision
}

/** One-second tick, only while a tool is actually running (in-flight durations). */
export function useLiveClock(active: boolean): number {
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return undefined
    const id = window.setInterval(() => setClock(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [active])
  return clock
}

function pendingIds(agent: TraceAgentLike | null): ReadonlySet<string> {
  const raw = agent?.state.pendingToolCalls
  if (!raw) return new Set<string>()
  if (typeof (raw as ReadonlySet<string>).has === 'function') return raw as ReadonlySet<string>
  return new Set<string>(raw as readonly string[])
}

/** Return a fresh pending tool call set whenever the agent or its event revision updates. */
export function readPendingToolCalls(agent: TraceAgentLike | null, revision: number): Set<string> {
  void revision
  return new Set(pendingIds(agent))
}

export function filterVisibleTraceRows(rows: TraceRow[], selection: TraceSelection | null): TraceRow[] {
  return rows.filter((row) => {
    if (selection && (row.endAt < selection.start || row.at > selection.end)) return false
    return true
  })
}

export function collectDimmedTraceRowIds(rows: TraceRow[], query: string): Set<string> {
  if (!query.trim()) return new Set<string>()
  const dimmed = new Set<string>()
  for (const row of rows) if (!traceRowMatches(row, query)) dimmed.add(row.id)
  return dimmed
}

export function countMatchingTraceRows(rows: TraceRow[], query: string): number {
  return query.trim() ? rows.filter((row) => traceRowMatches(row, query)).length : 0
}
