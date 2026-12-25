import type { ServerAgentAskAnswer, ServerAgentPendingAsk, ServerAgentPendingToolApproval } from '@/lib/server-agent'
import { injectApprovalCard, removeApprovalCard } from '../panel-decoration/approval-card'
import { injectAskUserCard, removeAskUserCard } from '../panel-decoration/ask-user-card'

export type ApprovalCardsAgent = {
  sessionId: string
  state: {
    pendingToolApproval?: ServerAgentPendingToolApproval | null
    pendingAsk?: ServerAgentPendingAsk | null
  }
}

export type ApprovalCardCallbacks = {
  onApproveToolCall: (toolCallId: string) => Promise<void> | void
  onRejectToolCall: (toolCallId: string) => Promise<void> | void
  onAnswerAsk?: (askId: string, answers: ServerAgentAskAnswer[], skipped: boolean, remark?: string) => Promise<void> | void
}

export type ApprovalCardsProps = {
  approvalReadOnly: boolean
  approvalReadOnlyMessage?: string
}

export type ApprovalCardsDeps = {
  panel: HTMLElement
  agent: ApprovalCardsAgent
  sideChatMode: boolean
  props: ApprovalCardsProps
  propsRef: { current: ApprovalCardCallbacks }
}

/** Session guard: a pending state without an owning sessionId (snapshot-sourced)
 *  is treated as local — same fallback the host-side ref rebuild used to apply. */
function belongsToSession(pending: { sessionId?: string } | null, sessionId: string): boolean {
  return (pending?.sessionId ?? sessionId) === sessionId
}

export function syncPendingApprovalCards({
  panel,
  agent,
  sideChatMode,
  props,
  propsRef,
}: ApprovalCardsDeps) {
  if (sideChatMode) {
    removeApprovalCard(panel)
    removeAskUserCard(panel)
    return
  }

  const pending = agent.state.pendingToolApproval ?? null
  if (pending && belongsToSession(pending, agent.sessionId) && typeof pending.toolCallId === 'string' && typeof pending.toolName === 'string') {
    const capturedToolCallId = pending.toolCallId
    injectApprovalCard(
      {
        panel,
        disabled: props.approvalReadOnly,
        disabledReason: props.approvalReadOnlyMessage,
        // ServerAgent.approveToolCall / rejectToolCall settle the state (CAS
        // by toolCallId) once the request succeeds; removing the card here is
        // the optimistic UI, not a second authority.
        onApprove: async () => { await propsRef.current.onApproveToolCall(capturedToolCallId); removeApprovalCard(panel, capturedToolCallId) },
        onReject: async () => { await propsRef.current.onRejectToolCall(capturedToolCallId); removeApprovalCard(panel, capturedToolCallId) },
      },
      pending.toolName,
      capturedToolCallId,
      pending.args,
      pending.source,
      pending.remoteTarget,
    )
  } else {
    removeApprovalCard(panel)
  }

  const pendingAsk = agent.state.pendingAsk ?? null
  if (pendingAsk && belongsToSession(pendingAsk, agent.sessionId) && typeof pendingAsk.askId === 'string' && Array.isArray(pendingAsk.questions) && pendingAsk.questions.length > 0) {
    const capturedAskId = pendingAsk.askId
    const askDisabled = props.approvalReadOnly || !propsRef.current.onAnswerAsk
    injectAskUserCard(
      {
        panel,
        disabled: askDisabled,
        disabledReason: props.approvalReadOnly ? props.approvalReadOnlyMessage : undefined,
        // ServerAgent.answerAsk clears the pending state (CAS by askId) after
        // the request succeeds; the card removal below is the optimistic UI.
        onSubmit: async (answers, remark) => {
          await propsRef.current.onAnswerAsk?.(capturedAskId, answers, false, remark)
          removeAskUserCard(panel, capturedAskId)
        },
        onSkip: async () => {
          await propsRef.current.onAnswerAsk?.(capturedAskId, [], true)
          removeAskUserCard(panel, capturedAskId)
        },
      },
      pendingAsk,
    )
  } else {
    removeAskUserCard(panel)
  }
}
