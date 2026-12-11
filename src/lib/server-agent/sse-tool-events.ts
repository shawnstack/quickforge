import {
  buildToolResultMessage,
  hasToolResultMessage,
  toolStartEventWithPartialResult,
  upsertToolResult,
  type ToolExecutionEvent,
} from '@/lib/tool-execution-events'
import { clearLiveToolResult, setLiveToolResult } from '@/lib/live-tool-results-store'
import type { ServerAgentCore } from './core'

/**
 * tool_execution_start / update / end（原 `case 'tool_execution_*'`，逐字迁出）。
 * 同时喂给 subagentRunStore / workflowRunStore 的实时发布器。
 */

export function handleToolExecutionStart(core: ServerAgentCore, event: Record<string, unknown>): boolean {
  const toolEvent = event as ToolExecutionEvent
  if (toolEvent.toolCallId) {
    clearLiveToolResult(toolEvent.toolCallId)
    core.state.messages = upsertToolResult(core.state.messages, toolStartEventWithPartialResult(toolEvent, core.sessionId), true)
    if (!core.state.pendingToolCalls.has(toolEvent.toolCallId)) {
      core.state.pendingToolCalls = new Set([...core.state.pendingToolCalls, toolEvent.toolCallId])
    }
    const settledApproval = core.state.pendingToolApproval
    if (settledApproval && settledApproval.toolCallId === toolEvent.toolCallId) {
      core.state.pendingToolApproval = null
    }
    core.stateVersion++
    core.subagentRunPublisher.handleToolStart(toolEvent)
    core.workflowAgentRunPublisher.handleToolStart(toolEvent)
  }
  return true
}

export function handleToolExecutionUpdate(core: ServerAgentCore, event: Record<string, unknown>): boolean {
  const toolEvent = event as ToolExecutionEvent
  const toolCallId = toolEvent.toolCallId
  const partialResult = buildToolResultMessage(core.state.messages, toolEvent, true)
  const canUseLiveOverlay = Boolean(
    toolCallId
    && partialResult
    && toolEvent.toolName !== 'todo_write'
    && core.state.pendingToolCalls.has(toolCallId)
    && hasToolResultMessage(core.state.messages, toolCallId),
  )
  if (canUseLiveOverlay && toolCallId && partialResult) {
    setLiveToolResult(toolCallId, partialResult, core.sessionId)
  } else {
    core.state.messages = upsertToolResult(core.state.messages, toolEvent, true)
    if (toolCallId && partialResult) {
      setLiveToolResult(toolCallId, partialResult, core.sessionId)
    }
    if (toolCallId && !core.state.pendingToolCalls.has(toolCallId)) {
      core.state.pendingToolCalls = new Set([...core.state.pendingToolCalls, toolCallId])
    }
  }
  core.stateVersion++
  core.subagentRunPublisher.handleToolUpdate(toolEvent)
  core.workflowAgentRunPublisher.handleToolUpdate(toolEvent)
  return true
}

export function handleToolExecutionEnd(core: ServerAgentCore, event: Record<string, unknown>): boolean {
  const toolEvent = event as ToolExecutionEvent
  if (toolEvent.toolCallId) {
    clearLiveToolResult(toolEvent.toolCallId)
  }
  core.state.messages = upsertToolResult(core.state.messages, toolEvent, false)
  if (toolEvent.toolCallId) {
    const pending = new Set(core.state.pendingToolCalls)
    pending.delete(toolEvent.toolCallId)
    core.state.pendingToolCalls = pending
  }
  core.stateVersion++
  core.subagentRunPublisher.handleToolEnd(toolEvent)
  core.workflowAgentRunPublisher.handleToolEnd(toolEvent)
  return true
}
