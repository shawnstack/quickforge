import type { ServerAgentCompactionNotice } from '@/lib/server-agent'
import type { SessionLeaseSnapshot } from '@/lib/session-lease-client'
import type { GoalState } from '@/lib/goal'
import type { PastedPathRange } from '@/lib/pasted-path-ranges'
import { t } from '@/lib/i18n'
import {
  readLatestTodoWriteSnapshot,
  type TodoWriteMessage,
  type TodoWriteSnapshot,
} from '../panel-decoration/todo-write-summary'
import type {
  Agent,
  AgentMessage,
  AgentTool,
  Api,
  Attachment,
  Model,
  ThinkingLevel,
  UserMessageWithAttachments,
} from './ChatTypes'
import type { ContextCompactionState } from './ContextCompactionNotice'

export interface SendMessageContext {
  pastedFilePaths?: PastedPathRange[]
  getApiKey: (provider: string) => Promise<string | null>
  onApiKeyRequired?: (provider: string) => Promise<boolean>
  onBeforeSend?: () => void | Promise<void>
  isStreaming: () => boolean
  getProvider: () => string | undefined
  clearEditor: () => void
  restoreEditor?: (input: string, attachments: Attachment[] | undefined) => void
  enableAutoScroll: () => void
  prompt: (
    message:
      | string
      | UserMessageWithAttachments
      | { role: 'user'; content: string; timestamp: number; details: { pastedFilePaths: PastedPathRange[] } },
  ) => Promise<boolean | void>
  getErrorMessage?: () => string | undefined
  onError?: (message: string) => void
}

/**
 * Executes the composer send flow with API key verification, streaming guard,
 * and draft restoration when the prompt fails or is rejected.
 */
export async function runSendMessage(
  input: string,
  attachments: Attachment[] | undefined,
  context: SendMessageContext,
): Promise<void> {
  const hasAttachments = !!(attachments && attachments.length > 0)
  if ((!input.trim() && !hasAttachments) || context.isStreaming()) return

  const provider = context.getProvider()
  if (provider === undefined) {
    context.onError?.(t('chatNoModelSet'))
    return
  }

  const apiKey = await context.getApiKey(provider)
  if (!apiKey) {
    if (!context.onApiKeyRequired) {
      context.onError?.('No API key configured and no onApiKeyRequired handler set')
      return
    }
    const success = await context.onApiKeyRequired(provider)
    if (!success) return
  }

  if (context.isStreaming()) return

  if (context.onBeforeSend) {
    await context.onBeforeSend()
  }

  context.clearEditor()
  context.enableAutoScroll()

  try {
    const details = context.pastedFilePaths?.length ? { pastedFilePaths: context.pastedFilePaths } : undefined
    const result = hasAttachments
      ? await context.prompt({
          role: 'user-with-attachments',
          content: input,
          ...(details ? { details } : {}),
          attachments: attachments as Attachment[],
          timestamp: Date.now(),
        })
      : await context.prompt(details ? { role: 'user', content: input, timestamp: Date.now(), details } : input)
    if (result === false) {
      context.restoreEditor?.(input, attachments)
      const reason = context.getErrorMessage?.()?.trim()
      context.onError?.(reason ? t('chatSendFailed', { error: reason }) : t('chatSendFailedNotAccepted'))
    }
  } catch (error) {
    context.restoreEditor?.(input, attachments)
    context.onError?.(t('chatSendFailed', { error: error instanceof Error ? error.message : String(error) }))
  }
}

export interface AgentSurfaceSnapshot {
  messages: AgentMessage[]
  messageOffset?: number
  tools: AgentTool[]
  isStreaming: boolean
  pendingToolCalls: ReadonlySet<string>
  streamingMessage?: AgentMessage
  model?: Model<Api>
  thinkingLevel: ThinkingLevel
  persistDegraded: boolean
  isRemote: boolean
  sessionLease?: SessionLeaseSnapshot
  contextCompaction?: ContextCompactionState | null
  compactionNotice?: ServerAgentCompactionNotice | null
  goal?: GoalState | null
  todoSnapshot: { snapshot: TodoWriteSnapshot; key: string } | null
}

function sameArrayItems<T>(previous: readonly T[] | undefined, next: readonly T[]): boolean {
  if (previous === undefined || previous.length !== next.length) return false
  for (let index = 0; index < next.length; index++) {
    if (previous[index] !== next[index]) return false
  }
  return true
}

function sameSetItems<T>(previous: ReadonlySet<T> | undefined, next: ReadonlySet<T>): boolean {
  if (previous === undefined || previous.size !== next.size) return false
  for (const item of next) {
    if (!previous.has(item)) return false
  }
  return true
}

const todoSnapshotBySource = new WeakMap<readonly AgentMessage[], { snapshot: TodoWriteSnapshot; key: string } | null>()

function latestTodoSnapshot(messages: AgentMessage[]): { snapshot: TodoWriteSnapshot; key: string } | null {
  if (todoSnapshotBySource.has(messages)) return todoSnapshotBySource.get(messages) ?? null
  const found = readLatestTodoWriteSnapshot(messages as unknown as TodoWriteMessage[])
  todoSnapshotBySource.set(messages, found)
  return found
}

/**
 * Projects live agent state into an immutable snapshot, reusing container and
 * snapshot identities when no observable field changed to avoid redundant renders.
 */
export function readAgentSnapshot(agent: Agent, previous?: AgentSurfaceSnapshot): AgentSurfaceSnapshot {
  const state = agent.state
  const rawMessageOffset = (agent as { messageOffset?: unknown }).messageOffset
  const messageOffset = typeof rawMessageOffset === 'number' && Number.isFinite(rawMessageOffset) && rawMessageOffset > 0
    ? Math.trunc(rawMessageOffset)
    : 0
  const messages =
    previous && sameArrayItems(previous.messages, state.messages) ? previous.messages : [...state.messages]
  const tools = previous && sameArrayItems(previous.tools, state.tools) ? previous.tools : [...state.tools]
  const pendingToolCalls =
    previous && sameSetItems(previous.pendingToolCalls, state.pendingToolCalls)
      ? previous.pendingToolCalls
      : new Set(state.pendingToolCalls)
  const streamingMessage = state.streamingMessage
    ? ({ ...(state.streamingMessage as object) } as AgentMessage)
    : undefined
  const persistDegraded = (state as { persistDegraded?: boolean }).persistDegraded === true
  const isRemote = Boolean((state as { remote?: unknown }).remote)
  const sessionLease = (state as { sessionLease?: SessionLeaseSnapshot }).sessionLease
  const contextCompaction = (state as { contextCompaction?: ContextCompactionState | null }).contextCompaction ?? null
  const compactionNotice = (state as { compactionNotice?: ServerAgentCompactionNotice | null }).compactionNotice ?? null
  const goal = (state as { goal?: GoalState | null }).goal ?? null
  const todoSnapshot = latestTodoSnapshot(messages)
  if (
    previous &&
    previous.messages === messages &&
    previous.messageOffset === messageOffset &&
    previous.tools === tools &&
    previous.pendingToolCalls === pendingToolCalls &&
    previous.isStreaming === state.isStreaming &&
    previous.model === state.model &&
    previous.thinkingLevel === state.thinkingLevel &&
    previous.persistDegraded === persistDegraded &&
    previous.isRemote === isRemote &&
    previous.sessionLease === sessionLease &&
    previous.contextCompaction === contextCompaction &&
    previous.compactionNotice === compactionNotice &&
    previous.goal === goal &&
    previous.todoSnapshot === todoSnapshot &&
    previous.streamingMessage === undefined &&
    streamingMessage === undefined
  ) {
    return previous
  }
  return {
    messages,
    messageOffset,
    tools,
    isStreaming: state.isStreaming,
    pendingToolCalls,
    streamingMessage,
    model: state.model,
    thinkingLevel: state.thinkingLevel,
    persistDegraded,
    isRemote,
    sessionLease,
    contextCompaction,
    compactionNotice,
    goal,
    todoSnapshot,
  }
}

const SUBSCRIBED_EVENTS = new Set([
  'message_start',
  'message_update',
  'message_end',
  'turn_start',
  'turn_end',
  'agent_start',
  'agent_end',
  'messages_replaced',
  'message_metadata_updated',
  'tool_execution_start',
  'tool_execution_update',
  'tool_execution_end',
  'background_commands',
  'persist_degraded',
  'auto_compact_completed',
  'auto_compact_failed',
  'auto_compact_state',
  'goal_updated',
])

const STREAMING_DELTA_EVENTS = new Set([
  'message_update',
  'tool_execution_update',
])

/** Whether an agent event requires a fresh `readAgentSnapshot` copy. */
export function isSnapshotRefreshEvent(eventType: string): boolean {
  return SUBSCRIBED_EVENTS.has(eventType)
}

/** Whether an agent event is a high-frequency streaming delta that can be coalesced to one frame. */
export function isStreamingDeltaEvent(eventType: string): boolean {
  return STREAMING_DELTA_EVENTS.has(eventType)
}
