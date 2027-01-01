import { t } from '@/lib/i18n'
import { normalizeToolArguments, summarizeParams } from '@/lib/tool-param-summary'
import { getToolApprovalDisplayName } from './approval-card'
import { readLatestTodoWriteSnapshot, todoWriteCounts, type TodoWriteMessage } from './todo-write-summary'

export type DockLiveStatusKind = 'idle' | 'running' | 'approval' | 'ask'

export type DockLiveStatus = {
  kind: DockLiveStatusKind
  label: string
  actionLabel?: string
  todoCount?: string
  shimmer?: boolean
}

export type DockLiveStatusInput = {
  sessionId: string
  sideChatMode: boolean
  isStreaming: boolean
  pendingToolApproval?: {
    sessionId?: string
    toolCallId?: string
    toolName?: string
  } | null
  pendingAsk?: {
    sessionId?: string
    askId?: string
    questions?: unknown[]
  } | null
  messages: readonly unknown[]
  streamingMessage?: unknown
  pendingToolCalls?: ReadonlySet<string>
}

const IDLE_STATUS: DockLiveStatus = { kind: 'idle', label: '' }
const MAX_TOOL_SUMMARY_CHARS = 42

function belongsToSession(pending: { sessionId?: string } | null | undefined, sessionId: string): boolean {
  if (!pending) return false
  return (pending.sessionId ?? sessionId) === sessionId
}

function activeTodoCount(messages: readonly unknown[]): string | undefined {
  const latest = readLatestTodoWriteSnapshot(messages as unknown as TodoWriteMessage[])
  if (!latest) return undefined
  const counts = todoWriteCounts(latest.snapshot.todos)
  if (counts.total <= 0 || counts.completed >= counts.total) return undefined
  return `${counts.completed}/${counts.total}`
}

function truncateInline(text: string, maxChars: number): string {
  const singleLine = text.replace(/\s+/g, ' ').trim()
  if (singleLine.length <= maxChars) return singleLine
  return `${singleLine.slice(0, maxChars - 1)}…`
}

function extractActiveToolLabel(
  messages: readonly unknown[],
  streamingMessage: unknown,
  pendingToolCalls?: ReadonlySet<string>,
): string | null {
  const completedCallIds = new Set<string>()
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i] as { role?: string; toolCallId?: string } | undefined
    if (!msg) continue
    if (msg.role === 'user' || msg.role === 'user-with-attachments') break
    if (msg.role === 'toolResult' && typeof msg.toolCallId === 'string') {
      completedCallIds.add(msg.toolCallId)
    }
  }

  const candidates: unknown[] = []
  if (streamingMessage) candidates.push(streamingMessage)
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i] as { role?: string } | undefined
    if (!msg) continue
    if (msg.role === 'user' || msg.role === 'user-with-attachments') break
    if (msg.role === 'assistant') candidates.push(msg)
  }

  for (let c = 0; c < candidates.length; c += 1) {
    const content = (candidates[c] as { content?: unknown }).content
    if (!Array.isArray(content)) continue
    for (let i = content.length - 1; i >= 0; i -= 1) {
      const part = content[i] as { type?: string; id?: string; name?: string; arguments?: unknown } | undefined
      if (!part || part.type !== 'toolCall' || typeof part.name !== 'string') continue
      const callId = typeof part.id === 'string' ? part.id : ''
      const isPending = (callId !== '' && pendingToolCalls?.has(callId) === true)
        || (callId !== '' && !completedCallIds.has(callId))
      if (!isPending) continue
      const displayName = getToolApprovalDisplayName(part.name)
      const params = normalizeToolArguments(part.arguments)
      const summary = summarizeParams(part.name, params)
      if (!summary) return displayName
      return `${displayName} · ${truncateInline(summary, MAX_TOOL_SUMMARY_CHARS)}`
    }
  }

  return null
}

function extractStreamingTextPhase(streamingMessage: unknown): string {
  const content = (streamingMessage as { content?: unknown } | undefined)?.content
  if (!Array.isArray(content) || content.length === 0) return t('dockLiveExecuting')
  const tail = content[content.length - 1] as { type?: string; thinkingSignature?: unknown; text?: unknown } | undefined
  if (tail?.type === 'thinking') {
    const hasSignature = typeof tail.thinkingSignature === 'string' && tail.thinkingSignature !== ''
    if (!hasSignature) return t('dockLiveThinking')
  }
  for (let i = content.length - 1; i >= 0; i -= 1) {
    const part = content[i] as { type?: string; text?: unknown } | undefined
    if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
      return t('dockLiveReplying')
    }
  }
  return t('dockLiveExecuting')
}

/**
 * 投影当前会话的底部自适应胶囊状态：
 * 审批 > 提问 > 运行中实时动作（附带未完成 Todo 计数） > 空闲。
 */
export function resolveDockLiveStatus(input: DockLiveStatusInput): DockLiveStatus {
  const {
    sessionId,
    sideChatMode,
    isStreaming,
    pendingToolApproval,
    pendingAsk,
    messages,
    streamingMessage,
    pendingToolCalls,
  } = input

  if (!sideChatMode) {
    if (
      belongsToSession(pendingToolApproval, sessionId)
      && typeof pendingToolApproval?.toolCallId === 'string'
      && typeof pendingToolApproval?.toolName === 'string'
    ) {
      const toolLabel = getToolApprovalDisplayName(pendingToolApproval.toolName)
      return {
        kind: 'approval',
        label: t('dockLiveApproval', { tool: toolLabel }),
        actionLabel: t('dockLiveApprovalAction'),
        todoCount: activeTodoCount(messages),
      }
    }

    if (
      belongsToSession(pendingAsk, sessionId)
      && typeof pendingAsk?.askId === 'string'
      && Array.isArray(pendingAsk?.questions)
      && pendingAsk.questions.length > 0
    ) {
      return {
        kind: 'ask',
        label: t('dockLiveAsk'),
        actionLabel: t('dockLiveAskAction'),
        todoCount: activeTodoCount(messages),
      }
    }
  }

  if (!isStreaming) return IDLE_STATUS

  const activeTool = extractActiveToolLabel(messages, streamingMessage, pendingToolCalls)
  const label = activeTool ?? extractStreamingTextPhase(streamingMessage)
  return {
    kind: 'running',
    label,
    actionLabel: t('dockLiveJumpToBottom'),
    todoCount: activeTodoCount(messages),
    shimmer: true,
  }
}

const DOCK_LIVE_STATUS_EVENTS = new Set([
  'agent_start',
  'agent_end',
  'tool_execution_start',
  'tool_execution_end',
  'tool_approval_required',
  'ask_user_required',
  'ask_user_answered',
  'message_start',
  'message_update',
  'message_end',
])

export function isDockLiveStatusEvent(eventType: string): boolean {
  return DOCK_LIVE_STATUS_EVENTS.has(eventType)
}

export function resolveDockLiveStatusFromAgent(
  agent: {
    sessionId: string
    state: {
      isStreaming: boolean
      messages: readonly unknown[]
      streamingMessage?: unknown
      pendingToolCalls?: ReadonlySet<string>
      pendingToolApproval?: DockLiveStatusInput['pendingToolApproval']
      pendingAsk?: DockLiveStatusInput['pendingAsk']
    }
  },
  sideChatMode: boolean,
): DockLiveStatus {
  return resolveDockLiveStatus({
    sessionId: agent.sessionId,
    sideChatMode,
    isStreaming: agent.state.isStreaming,
    pendingToolApproval: agent.state.pendingToolApproval ?? null,
    pendingAsk: agent.state.pendingAsk ?? null,
    messages: agent.state.messages,
    streamingMessage: agent.state.streamingMessage,
    pendingToolCalls: agent.state.pendingToolCalls,
  })
}
