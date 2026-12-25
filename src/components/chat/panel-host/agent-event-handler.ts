import { t } from '@/lib/i18n'
import { logger } from '@/lib/logger'
import type { RestoredDraft } from '@/lib/types'
import type { ChatDecorateMode } from '../panel-decoration/decorate-scheduler'
import type { DecoratePipeline } from '../panel-wiring/decorate-pipeline'
import type { createScrollSync } from '../scroll-sync'
import type { TurnSummaryHandoffController, TurnSummaryHandoffEvent } from '../panel-wiring/turn-summary-handoff'
import type { AgentLike } from './types'

export type CoreAgentEventDeps = {
  panel: HTMLElement
  agent: AgentLike
  sessionId: string
  currentDraftKey: string
  decoratePipeline: DecoratePipeline
  scrollSync: ReturnType<typeof createScrollSync>
  scheduleDecorateRef: { current: ((mode?: ChatDecorateMode) => void) | null }
  restoredDraftRef: { current: RestoredDraft | undefined }
  restoredDraftIdRef: { current: number | undefined }
  restoreDraftForSession: (panel: HTMLElement, draft: RestoredDraft, sessionId: string, key: string) => void
  syncProcessStreamingState: () => void
  setReplyWaiting: (waiting: boolean) => void
  onClearModelRetry: () => void
  onNewAssistantMessage: () => void
  onMessageQueueAgentEnd: (status?: string) => void
  turnSummaryController: TurnSummaryHandoffController | null
}

/**
 * 处理 Agent 生命周期、消息流与草稿重恢复等核心事件（前半段：至 tool_execution 之前）。
 */
export function handleCoreAgentLifecycleEvent(event: { type: string }, deps: CoreAgentEventDeps) {
  if (event.type === 'agent_start') {
    deps.decoratePipeline.resetProcessHandoff()
    deps.setReplyWaiting(true)
    deps.syncProcessStreamingState()
    deps.scheduleDecorateRef.current?.()
    if (deps.scrollSync.isEnabled) deps.scrollSync.scheduleScrollToBottom()
  }
  if (
    event.type === 'message_start'
    || event.type === 'message_update'
    || event.type === 'message_end'
    || event.type === 'turn_end'
    || event.type === 'agent_end'
  ) {
    deps.syncProcessStreamingState()
    const eventMessage = (event as { message?: { role?: string } }).message
    if (event.type === 'message_start' && eventMessage?.role === 'assistant') {
      deps.decoratePipeline.resetProcessHandoff()
      deps.onNewAssistantMessage()
    }
    if (event.type === 'message_update' || eventMessage?.role === 'assistant') {
      deps.setReplyWaiting(false)
      deps.onClearModelRetry()
    }
    deps.scheduleDecorateRef.current?.(event.type === 'message_update' && deps.agent.state.isStreaming ? 'streaming' : 'full')
    if (event.type === 'message_end' && eventMessage?.role === 'assistant') {
      deps.decoratePipeline.scheduleProcessHandoff()
    }
    if (deps.scrollSync.isEnabled) deps.scrollSync.scheduleScrollToBottom()
  }
  if (event.type === 'messages_replaced') {
    const draft = deps.restoredDraftRef.current
    if (draft && deps.restoredDraftIdRef.current === draft.id) {
      deps.restoreDraftForSession(deps.panel, draft, deps.sessionId, deps.currentDraftKey)
    }
  }
}

/**
 * 处理 Agent 结束、压缩与错误等后半段事件。
 */
export function handleCoreAgentTailEvent(event: { type: string }, deps: CoreAgentEventDeps) {
  const eventType = event.type
  if (eventType === 'error') {
    deps.onClearModelRetry()
  }
  if (eventType === 'persist_degraded' || eventType === 'goal_updated') {
    deps.scheduleDecorateRef.current?.()
  }
  if (eventType === 'agent_end') {
    deps.setReplyWaiting(false)
    deps.onClearModelRetry()
    deps.syncProcessStreamingState()
    deps.decoratePipeline.scheduleProcessHandoff()
    const end = event as { status?: string; errorMessage?: unknown }
    const failed = end.errorMessage || deps.agent.state.errorMessage
    deps.onMessageQueueAgentEnd(end.status !== 'aborted' && failed ? 'error' : end.status)
  }
  if (eventType === 'auto_compact_completed' || eventType === 'messages_replaced' || eventType === 'message_metadata_updated') {
    deps.scheduleDecorateRef.current?.()
    window.requestAnimationFrame(() => deps.scheduleDecorateRef.current?.())
  }
  deps.turnSummaryController?.handleEvent(event as TurnSummaryHandoffEvent)
  if (eventType === 'auto_compact_failed') {
    logger.warn(t('autoCompactFailed'))
  }
}
