import { useLayoutEffect, type MutableRefObject, type RefObject } from 'react'
import { isInsideHiddenView } from '@/lib/session-view-activity'
import type { MessageWindowController } from '../windowed-messages'
import type { ScrollAnchor } from '../scroll-anchor'
import type { ScrollOwner } from '../scroll-owner'
import type { AgentMessage } from './ChatTypes'
import type { WindowSnapshot } from './chat-surface-types'
import type { AgentSurfaceSnapshot } from './chat-surface-agent'

type MessageWindowViewport = { startMessageIndex: number; endMessageIndex: number }

const lastUserTurnIndexByMessages = new WeakMap<readonly AgentMessage[], number>()

function lastUserTurnIndex(messages: AgentMessage[]): number {
  let index = lastUserTurnIndexByMessages.get(messages)
  if (index === undefined) {
    index = messages.findLastIndex((message) => message.role === 'user' || message.role === 'user-with-attachments')
    lastUserTurnIndexByMessages.set(messages, index)
  }
  return index
}

/** Builds a renderable window snapshot from the current controller slice. */
export function readWindow(controller: MessageWindowController, messages: AgentMessage[]): WindowSnapshot {
  const visible = controller.getWindowMessages()
  const lastTurn = lastUserTurnIndex(messages)
  return {
    messages: visible,
    start: controller.getWindowStart(),
    atTail: lastTurn < 0 || visible.includes(messages[lastTurn]),
  }
}

/** Publishes a fresh window snapshot or drains queued commit callbacks when unchanged. */
export function publishNextWindow(
  windowController: MessageWindowController,
  fullMessages: AgentMessage[],
  publishedWindowRef: MutableRefObject<WindowSnapshot>,
  windowCommitCallbacksRef: MutableRefObject<Array<() => void>>,
  setMessageWindow: (next: WindowSnapshot) => void,
): void {
  const next = readWindow(windowController, fullMessages)
  const last = publishedWindowRef.current
  if (last.messages === next.messages && last.start === next.start && last.atTail === next.atTail) {
    const queued = windowCommitCallbacksRef.current.splice(0)
    if (queued.length > 0) queueMicrotask(() => queued.forEach((callback) => callback()))
    return
  }
  publishedWindowRef.current = next
  setMessageWindow(next)
}

/** Measures the absolute message index range currently intersecting the scroll viewport. */
export function measureMessageViewport(container: HTMLDivElement | null): MessageWindowViewport | null {
  const list = container?.querySelector<HTMLElement>('.qf-message-list')
  if (!container || !list) return null
  const containerTop = container.getBoundingClientRect().top
  const containerBottom = containerTop + container.clientHeight
  let start: number | undefined
  let end: number | undefined
  for (const row of Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-message-index]'))) {
    const index = Number(row.dataset.messageIndex)
    if (!Number.isFinite(index)) continue
    const rect = row.getBoundingClientRect()
    if (rect.bottom <= containerTop || rect.top >= containerBottom) continue
    if (start === undefined || index < start) start = index
    if (end === undefined || index > end) end = index
  }
  if (start === undefined || end === undefined) return null
  return { startMessageIndex: start, endMessageIndex: end }
}

type WindowTransactionRefs = {
  scrollContainerRef: RefObject<HTMLDivElement | null>
  scrollOwnerRef: MutableRefObject<ScrollOwner | null>
  pageInFlightRef: MutableRefObject<boolean>
  autoScrollRef: MutableRefObject<boolean>
  pendingAnchorRef: MutableRefObject<ScrollAnchor | null>
  windowCommitCallbacksRef: MutableRefObject<Array<() => void>>
  windowController: MessageWindowController
  measureViewport: () => MessageWindowViewport | null
  publishWindow: () => void
}

/** Runs a single serialized message-window mutation while preserving reading anchor across commit. */
export function executeWindowTransaction(
  refs: WindowTransactionRefs,
  mutate: () => boolean,
  options: { anchor?: boolean; follow?: 'freeze' | 'keep' } = {},
): Promise<void> {
  const container = refs.scrollContainerRef.current
  if (!container || refs.pageInFlightRef.current) return Promise.resolve()
  if ((options.follow ?? 'freeze') === 'freeze') refs.autoScrollRef.current = false
  refs.windowController.setViewport(refs.measureViewport())
  const anchor = options.anchor === false ? null : refs.scrollOwnerRef.current?.capture() ?? null
  if (!mutate()) return Promise.resolve()
  refs.pageInFlightRef.current = true
  return new Promise<void>((resolve) => {
    refs.windowCommitCallbacksRef.current.push(() => {
      const outcome = anchor ? refs.scrollOwnerRef.current?.apply({ kind: 'anchor', anchor }) : 'noop'
      if (outcome === 'clamped' && refs.windowController.restoreEviction()) {
        refs.pendingAnchorRef.current = anchor
        refs.publishWindow()
      }
      refs.pageInFlightRef.current = false
      resolve()
    })
    refs.publishWindow()
  })
}

/** 历史前插时窗口、可见区和阅读锚点使用同一份平移量，不能把旧下标当作新消息。 */
export function syncHistoryWindow(
  refs: Pick<WindowTransactionRefs, 'scrollContainerRef' | 'scrollOwnerRef' | 'pendingAnchorRef' | 'windowController' | 'autoScrollRef' | 'measureViewport'>,
  previous: AgentSurfaceSnapshot | null,
  next: AgentSurfaceSnapshot,
) {
  const { windowController, scrollContainerRef, scrollOwnerRef, pendingAnchorRef, autoScrollRef, measureViewport } = refs
  const offsetDelta = (previous?.messageOffset ?? 0) - (next.messageOffset ?? 0)
  const prepended = previous && offsetDelta > 0 && next.messages.length >= previous.messages.length + offsetDelta ? offsetDelta : 0
  const reading = !autoScrollRef.current && prepended > 0
  const viewport = reading ? measureViewport() : null
  const atLocalTop = reading && !windowController.hasMore() && (scrollContainerRef.current?.scrollTop ?? 1) <= 0
  if (reading) {
    const anchor = pendingAnchorRef.current ?? scrollOwnerRef.current?.capture()
    if (anchor?.messageIndex !== undefined) {
      pendingAnchorRef.current = { ...anchor, messageIndex: String(Number(anchor.messageIndex) + prepended) }
    }
  }
  windowController.setFullMessages(next.messages, autoScrollRef.current, prepended)
  if (atLocalTop && windowController.hasMore()) {
    windowController.setViewport({
      startMessageIndex: prepended + (viewport?.startMessageIndex ?? 0),
      endMessageIndex: prepended + (viewport?.endMessageIndex ?? 0),
    })
    windowController.loadMore()
  }
}

type AutoFillMessageWindowParams = {
  scrollContainerRef: RefObject<HTMLDivElement | null>
  fillInFlightRef: MutableRefObject<boolean>
  autoScrollRef: MutableRefObject<boolean>
  windowCommitCallbacksRef: MutableRefObject<Array<() => void>>
  windowController: MessageWindowController
  messageWindow: WindowSnapshot
  measureViewport: () => MessageWindowViewport | null
  publishWindow: () => void
}

/** Loads older pages while following the tail until the visible scroll viewport is filled. */
export function useAutoFillMessageWindow({
  scrollContainerRef,
  fillInFlightRef,
  autoScrollRef,
  windowCommitCallbacksRef,
  windowController,
  messageWindow,
  measureViewport,
  publishWindow,
}: AutoFillMessageWindowParams): void {
  useLayoutEffect(() => {
    const container = scrollContainerRef.current
    if (!container || fillInFlightRef.current) return
    if (!autoScrollRef.current) return
    if (!windowController.hasMore()) return
    if (isInsideHiddenView(container)) return
    if (container.clientHeight <= 0) return
    if (container.scrollHeight > container.clientHeight) return
    fillInFlightRef.current = true
    windowController.setViewport(measureViewport())
    windowController.loadMore()
    windowCommitCallbacksRef.current.push(() => {
      fillInFlightRef.current = false
    })
    publishWindow()
  }, [
    autoScrollRef,
    fillInFlightRef,
    measureViewport,
    messageWindow,
    publishWindow,
    scrollContainerRef,
    windowCommitCallbacksRef,
    windowController,
  ])
}
