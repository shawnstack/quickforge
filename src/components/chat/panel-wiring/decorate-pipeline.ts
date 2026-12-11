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
  isAgentStreaming?: () => boolean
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
  let activeObserver: MutationObserver | null = null
  let toolUpdateScheduled = false
  let processHandoffGeneration = 0

  const flushSelfMutations = () => {
    activeObserver?.takeRecords()
    suppressObserverMutations = false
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
      flushSelfMutations()
      deps.decorateInFlightRef.current = false
      recordFirstDecorateTiming(deps.sessionId, performance.now() - decorateStartedAt)
    }
  }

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
      flushSelfMutations()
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

  const hasNativeProcessFolding = () => Boolean(
    panel.querySelector('.qf-message-list[data-quickforge-native-process-folding="true"]'),
  )

  const scheduleToolInterfaceUpdate = (mode: ChatDecorateMode = 'full') => {
    if (toolUpdateScheduled) return
    toolUpdateScheduled = true
    window.requestAnimationFrame(() => {
      toolUpdateScheduled = false
      if (deps.isDisposed()) return
      deps.syncProcessStreamingState()
      if (mode !== 'streaming' || !hasNativeProcessFolding()) {
        scheduleDecorate(mode)
      }
      if (deps.isScrollFollowing()) deps.scheduleScrollToBottom()
    })
  }

  const resetProcessHandoff = () => {
    processHandoffGeneration += 1
    delete panel.dataset.quickforgeProcessHandoff
  }

  const scheduleProcessHandoff = () => {
    if (hasNativeProcessFolding()) {
      scheduleDecorate()
      return
    }
    const generation = ++processHandoffGeneration
    panel.dataset.quickforgeProcessHandoff = String(generation)
    scheduleDecorate()
    const finishProcessHandoff = () => {
      if (deps.isDisposed() || processHandoffGeneration !== generation) return
      delete panel.dataset.quickforgeProcessHandoff
      scheduleDecorate()
    }
    window.requestAnimationFrame(finishProcessHandoff)
  }

  const isMessageAreaNode = (node: Node | null): boolean => {
    if (!node) return false
    const element = node.nodeType === 1 ? (node as Element) : node.parentElement
    return Boolean(element?.closest('.qf-scroll-container'))
  }

  const isInsideActiveStreamingContent = (record: MutationRecord): boolean => {
    const target = record.target.nodeType === 1 ? (record.target as Element) : record.target.parentElement
    if (!target) return false
    if (target.closest('.qf-streaming-message')) return true
    const assistant = target.closest('.qf-assistant-message')
    if (!assistant) return false
    const list = assistant.parentElement
    if (!list || !list.classList.contains('qf-message-list')) return false
    return list.lastElementChild === assistant
  }

  const startObserver = () => {
    const observer = new MutationObserver((records) => {
      if (suppressObserverMutations) return
      let hasRelevant = false
      let requiresFullPass = !deps.isAgentStreaming?.()
      for (let i = 0; i < records.length; i += 1) {
        const record = records[i]
        const relevant = isMessageAreaNode(record.target)
          || Array.from(record.addedNodes).some(isMessageAreaNode)
          || Array.from(record.removedNodes).some(isMessageAreaNode)
        if (!relevant) continue
        hasRelevant = true
        if (!requiresFullPass && !isInsideActiveStreamingContent(record)) {
          requiresFullPass = true
        }
      }
      if (!hasRelevant) return
      if (!requiresFullPass && hasNativeProcessFolding()) return
      scheduleDecorate(requiresFullPass ? 'full' : 'streaming')
    })
    activeObserver = observer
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
      activeObserver = null
      decorateScheduler.cancel()
      deps.decorateFnRef.current = null
    },
  }
}
