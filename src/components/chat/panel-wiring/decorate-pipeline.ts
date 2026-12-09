import { logger } from '@/lib/logger'
import { recordFirstDecorateTiming } from '@/lib/session-open-timing'
import { isInsideHiddenView } from '@/lib/session-view-activity'
import { createChatDecorateScheduler, type ChatDecorateMode } from '../panel-decoration/decorate-scheduler'

export type DecoratePipelineDeps = {
  panel: HTMLElement
  host: HTMLElement
  sessionId: string
  decorate: () => void
  decorateStreaming: () => void
  decorateFnRef: { current: (() => void) | null }
  decorateInFlightRef: { current: boolean }
  isDisposed: () => boolean
  syncProcessStreamingState: () => void
  isScrollFollowing: () => boolean
  scheduleScrollToBottom: () => void
}

export type DecoratePipeline = {
  schedule: (mode?: ChatDecorateMode) => void
  runDecorate: () => void
  resetProcessHandoff: () => void
  scheduleToolInterfaceUpdate: (mode?: ChatDecorateMode) => void
  scheduleProcessHandoff: () => void
  startObserver: () => MutationObserver
  cleanup: () => void
}

export function setupDecoratePipeline(deps: DecoratePipelineDeps): DecoratePipeline {
  const { panel, host } = deps
  let suppressObserverMutations = false
  let clearSuppressObserverFrame: number | undefined
  let toolUpdateScheduled = false
  let processHandoffGeneration = 0

  const clearObserverSuppression = () => {
    if (clearSuppressObserverFrame !== undefined) return
    clearSuppressObserverFrame = window.requestAnimationFrame(() => {
      clearSuppressObserverFrame = undefined
      suppressObserverMutations = false
    })
  }

  const runDecorate = () => {
    if (deps.isDisposed()) return
    if (isInsideHiddenView(host)) return
    if (deps.decorateInFlightRef.current) return
    deps.decorateInFlightRef.current = true
    suppressObserverMutations = true
    const decorateStartedAt = performance.now()
    try {
      deps.decorate()
    } finally {
      clearObserverSuppression()
      deps.decorateInFlightRef.current = false
      recordFirstDecorateTiming(deps.sessionId, performance.now() - decorateStartedAt)
    }
  }

  // A pure `message_update` cannot change committed rows, actions, artifact
  // cards or composer bindings; only process folding (and its streaming
  // hints) must be reconciled before the next paint. Full passes still run on
  // every structural event and DOM mutation.
  const runStreamingDecorate = () => {
    if (deps.isDisposed()) return
    if (isInsideHiddenView(host)) return
    if (deps.decorateInFlightRef.current) return
    deps.decorateInFlightRef.current = true
    suppressObserverMutations = true
    try {
      deps.decorateStreaming()
    } catch (error) {
      logger.warn('Failed to decorate streaming chat messages:', error)
    } finally {
      clearObserverSuppression()
      deps.decorateInFlightRef.current = false
    }
  }

  const decorateScheduler = createChatDecorateScheduler(
    (mode) => {
      if (mode === 'streaming') runStreamingDecorate()
      else runDecorate()
    },
    (callback) => window.requestAnimationFrame(callback),
    (handle) => window.cancelAnimationFrame(handle),
  )
  const scheduleDecorate = decorateScheduler.schedule
  deps.decorateFnRef.current = runDecorate

  const scheduleToolInterfaceUpdate = (mode: ChatDecorateMode = 'full') => {
    if (toolUpdateScheduled) return
    toolUpdateScheduled = true
    window.requestAnimationFrame(() => {
      toolUpdateScheduled = false
      if (deps.isDisposed()) return
      deps.syncProcessStreamingState()
      scheduleDecorate(mode)
      if (deps.isScrollFollowing()) deps.scheduleScrollToBottom()
    })
  }

  const resetProcessHandoff = () => {
    processHandoffGeneration += 1
    delete panel.dataset.quickforgeProcessHandoff
  }

  const scheduleProcessHandoff = () => {
    const generation = ++processHandoffGeneration
    panel.dataset.quickforgeProcessHandoff = String(generation)
    scheduleDecorate()
    window.requestAnimationFrame(() => {
      if (!deps.isDisposed() && processHandoffGeneration === generation) scheduleDecorate()
    })
    const finishProcessHandoff = () => {
      if (deps.isDisposed() || processHandoffGeneration !== generation) return
      delete panel.dataset.quickforgeProcessHandoff
      scheduleDecorate()
      window.requestAnimationFrame(() => {
        if (!deps.isDisposed() && processHandoffGeneration === generation) scheduleDecorate()
      })
    }
    window.requestAnimationFrame(finishProcessHandoff)
  }

  // Observe DOM changes for re-decoration — scoped to the MESSAGE AREA, not
  // the whole panel.
  //
  // A panel-wide `{childList, subtree}` observer treats every composer-side
  // node change as a reason to re-run the full decoration pass: the
  // suggestion menu rebuilding its rows (`innerHTML = ''` + re-create), a
  // slash chip mounting, an attachment tile appearing. That coupling is what
  // made typing feed the O(messages) decorate pass
  // (`readMessageRows` + `decorateMessages` + `artifactsInputKey` walk the
  // whole conversation). The composer is React-owned now
  // (`composer-store.ts` + the `MessageEditor` leaves), so it publishes its
  // own re-decoration requests through `scheduleDecorate` on the few state
  // flips that matter (capability/plan/attachment gates) instead of relying
  // on node churn.
  //
  // The observer still targets `panel` (the message list may not be mounted
  // yet when this runs) but only schedules a pass when at least one record
  // lands inside the scroll container, so late mounting and message-area
  // replacement keep working without composer churn paying for it.
  const isMessageAreaNode = (node: Node | null): boolean => {
    if (!node) return false
    const element = node.nodeType === 1 ? (node as Element) : node.parentElement
    return Boolean(element?.closest('.qf-scroll-container'))
  }

  const startObserver = () => {
    const observer = new MutationObserver((records) => {
      if (suppressObserverMutations) return
      const relevant = records.some((record) => isMessageAreaNode(record.target)
        || Array.from(record.addedNodes).some(isMessageAreaNode)
        || Array.from(record.removedNodes).some(isMessageAreaNode))
      if (!relevant) return
      scheduleDecorate()
    })
    observer.observe(panel, { childList: true, subtree: true })
    return observer
  }

  return {
    schedule: scheduleDecorate,
    runDecorate,
    resetProcessHandoff,
    scheduleToolInterfaceUpdate,
    scheduleProcessHandoff,
    startObserver,
    cleanup() {
      decorateScheduler.cancel()
      if (clearSuppressObserverFrame !== undefined) {
        window.cancelAnimationFrame(clearSuppressObserverFrame)
      }
      deps.decorateFnRef.current = null
    },
  }
}
