import type { ServerAgentPendingAsk, ServerAgentPendingToolApproval } from '../server-agent-types'
import type { ServerAgentCore } from './core'

/**
 * 审批与 ask 事件（原 `case 'tool_approval_required'` / `ask_user_required` /
 * `ask_user_answered`，逐字迁出）。
 */

export function handleToolApprovalRequired(core: ServerAgentCore, event: Record<string, unknown>): boolean {
  const approvalEvent = event as unknown as ServerAgentPendingToolApproval
  if (typeof approvalEvent.toolCallId === 'string' && typeof approvalEvent.toolName === 'string') {
    core.state.pendingToolApproval = { ...approvalEvent, sessionId: approvalEvent.sessionId ?? core.sessionId }
  }
  return true
}

export function handleAskUserRequired(core: ServerAgentCore, event: Record<string, unknown>): boolean {
  const askEvent = event as unknown as ServerAgentPendingAsk
  if (typeof askEvent.askId === 'string' && Array.isArray(askEvent.questions)) {
    core.state.pendingAsk = { ...askEvent, sessionId: askEvent.sessionId ?? core.sessionId }
  }
  return true
}

export function handleAskUserAnswered(core: ServerAgentCore, event?: Record<string, unknown>): boolean {
  const askId = typeof event?.askId === 'string' ? event.askId : undefined
  if (!askId || core.state.pendingAsk?.askId === askId) {
    core.state.pendingAsk = null
  }
  return true
}
