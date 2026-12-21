import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import { emitReadingIntent } from '../scroll-sync'
import type { MessageWindowController } from '../windowed-messages'
import { isInsideHiddenView } from '@/lib/session-view-activity'
import type { AgentMessage } from './ChatTypes'
import type { ReflectionEvent } from './bot-reflection-events'
import { isRenderableMessage } from './content-parts'

type ActivityTarget = { index: number; timestamp: number } | { runId: string }
export type ShowActivityWindow = (index: number, isCurrent: () => boolean) => Promise<void>

type Timeline = {
  messages: AgentMessage[]
  events: readonly ReflectionEvent[]
  partial: boolean
}

const listeners = new Set<(sessionId: string, target: ActivityTarget) => void>()

export function jumpToBotActivity(sessionId: string, target: ActivityTarget): void {
  for (const listener of listeners) listener(sessionId, target)
}

/** A pending page owns the window until layout commit, or until its queued microtask for an unchanged slice. */
export function useShowActivityWindow(
  controller: MessageWindowController,
  transact: (mutate: () => boolean, options: { anchor: false }) => Promise<void>,
  busyRef: RefObject<boolean>,
  callbacksRef: RefObject<Array<() => void>>,
): ShowActivityWindow {
  return useCallback(async (index, isCurrent) => {
    if (busyRef.current) {
      const callbacks = callbacksRef.current
      await (callbacks.length ? new Promise<void>(resolve => callbacks.push(resolve)) : Promise.resolve())
    }
    if (isCurrent()) await transact(() => controller.showMessageIndex(index) !== null, { anchor: false })
  }, [busyRef, callbacksRef, controller, transact])
}

function timeOf(message: AgentMessage) {
  return typeof message.timestamp === 'number' ? message.timestamp : Date.parse(message.timestamp)
}

/** Match reflectionSlots: a run belongs to the first strictly later real row, or the tail. */
function activityIndex(target: ActivityTarget, { messages, events, partial }: Timeline): number | null {
  if ('index' in target) {
    const message = messages[target.index]
    return Number.isInteger(target.index) && message && isRenderableMessage(message)
      && Number.isFinite(target.timestamp) && timeOf(message) === target.timestamp ? target.index : null
  }
  const event = events.find(item => item.id === target.runId)
  if (!event) return null
  const start = Date.parse(event.startedAt)
  if (!Number.isFinite(start)) return null
  let last = -1
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]
    if (!isRenderableMessage(message)) continue
    if (timeOf(message) > start) return partial && last === -1 ? null : i
    last = i
  }
  return Math.max(0, last)
}

function activityRow(list: HTMLElement, target: ActivityTarget) {
  if ('index' in target) return list.querySelector<HTMLElement>(`:scope > [data-message-index="${target.index}"]`)
  return Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-reflection-run-id]'))
    .find(row => row.dataset.reflectionRunId === target.runId)
}

export function useBotSummaryNavigation(
  sessionId: string | undefined,
  listRef: RefObject<HTMLDivElement | null>,
  showWindow: ShowActivityWindow | undefined,
  timeline: Timeline,
) {
  const latest = useRef(timeline)
  useLayoutEffect(() => { latest.current = timeline }, [timeline])
  useLayoutEffect(() => {
    const list = listRef.current
    if (!sessionId || !list || !showWindow) return
    let generation = 0
    const jump = (session: string, target: ActivityTarget) => {
      if (session !== sessionId || isInsideHiddenView(list)) return
      const request = ++generation
      const index = activityIndex(target, latest.current)
      if (index === null) return
      const isCurrent = () => request === generation && listRef.current === list && !isInsideHiddenView(list)
        && activityIndex(target, latest.current) === index
      void showWindow(index, isCurrent).then(() => {
        if (!isCurrent()) return
        const row = activityRow(list, target)
        if (!row || row.classList.contains('quickforge-process-source-empty')) return
        emitReadingIntent(row)
        row.scrollIntoView({ block: 'center', behavior: 'instant' })
        if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
          row.animate?.([{ backgroundColor: 'color-mix(in oklab, var(--primary) 14%, transparent)' }, { backgroundColor: 'transparent' }], 1200)
        }
      })
    }
    listeners.add(jump)
    return () => {
      generation++
      listeners.delete(jump)
    }
  }, [listRef, sessionId, showWindow])
}
