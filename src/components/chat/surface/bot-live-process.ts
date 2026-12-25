import { t } from '@/lib/i18n'
import type { BotProcessOpenRequest } from '@/lib/bot-process-turn'
import type { AgentMessage, AssistantMessage as AssistantMessageType } from './ChatTypes'

export type BotLiveProcessPhase = 'replying' | 'thinking' | 'executing'

export type BotLiveProcessState = {
  phase: BotLiveProcessPhase
  statusLabel: string
  toolCount: number
  toolCountLabel: string
  request: BotProcessOpenRequest
}

type MessageRecord = Record<string, unknown>

function isUserTurnBoundary(message: AgentMessage | undefined): boolean {
  if (!message) return false
  return message.role === 'user' || message.role === 'user-with-attachments'
}

function messageIdOf(message: AgentMessage | undefined): string | undefined {
  if (!message) return undefined
  const raw = (message as unknown as MessageRecord).id
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined
}

function timestampOf(message: AgentMessage | undefined): number | undefined {
  if (!message) return undefined
  const raw = (message as unknown as MessageRecord).timestamp
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined
}

function inspectAssistantContent(
  message: AssistantMessageType | undefined,
  seenToolCallIds: Set<string>,
): { hasThinking: boolean; hasText: boolean; endsWithText: boolean } {
  if (!message || !Array.isArray(message.content)) {
    return { hasThinking: false, hasText: false, endsWithText: false }
  }
  let hasThinking = false
  let hasText = false
  let lastNonEmptyKind: 'text' | 'thinking' | 'toolCall' | null = null
  for (let index = 0; index < message.content.length; index += 1) {
    const chunk = message.content[index]
    if (!chunk || typeof chunk !== 'object') continue
    if (chunk.type === 'toolCall') {
      const id = typeof chunk.id === 'string' && chunk.id ? chunk.id : `anon:${index}`
      seenToolCallIds.add(id)
      lastNonEmptyKind = 'toolCall'
    } else if (chunk.type === 'thinking') {
      if (typeof chunk.thinking === 'string' && chunk.thinking.trim().length > 0) {
        hasThinking = true
        lastNonEmptyKind = 'thinking'
      }
    } else if (chunk.type === 'text') {
      if (typeof chunk.text === 'string' && chunk.text.trim().length > 0) {
        hasText = true
        lastNonEmptyKind = 'text'
      }
    }
  }
  return { hasThinking, hasText, endsWithText: lastNonEmptyKind === 'text' }
}

/**
 * 从当前流式尾轮推导对话流内「运行详情」小口的状态文案与右侧页签定位锚点。
 * 同时覆盖首包前（尚无 assistant 消息）、心跳自唤醒、思考中、工具执行中与流式正文输出阶段。
 */
export function buildBotLiveProcessState(params: {
  messages: readonly AgentMessage[]
  fullMessages?: readonly AgentMessage[]
  messageIndexOffset?: number
  streamingAssistant?: AssistantMessageType
  pendingToolCalls?: ReadonlySet<string>
  scopeKey: string
  tailTurnKey?: string
}): BotLiveProcessState | null {
  const {
    messages,
    fullMessages,
    messageIndexOffset = 0,
    streamingAssistant,
    pendingToolCalls,
    scopeKey,
    tailTurnKey,
  } = params
  const sourceMessages = fullMessages ?? messages
  if (sourceMessages.length === 0) return null

  let lastUserIndex = -1
  for (let index = sourceMessages.length - 1; index >= 0; index -= 1) {
    if (isUserTurnBoundary(sourceMessages[index])) {
      lastUserIndex = index
      break
    }
  }

  const turnStart = lastUserIndex >= 0 ? lastUserIndex + 1 : 0
  let lastCommittedAssistantIndex = -1
  const seenToolCallIds = new Set<string>()
  let lastInspection = { hasThinking: false, hasText: false, endsWithText: false }

  for (let index = turnStart; index < sourceMessages.length; index += 1) {
    const message = sourceMessages[index]
    if (message?.role !== 'assistant') continue
    lastCommittedAssistantIndex = index
    lastInspection = inspectAssistantContent(message, seenToolCallIds)
  }

  if (streamingAssistant) {
    lastInspection = inspectAssistantContent(streamingAssistant, seenToolCallIds)
  }

  const anchorSourceIndex = lastCommittedAssistantIndex >= 0
    ? lastCommittedAssistantIndex
    : lastUserIndex
  if (anchorSourceIndex < 0) return null

  const anchorMessage = sourceMessages[anchorSourceIndex]
  const anchorMessageIndex = fullMessages ? anchorSourceIndex : anchorSourceIndex + messageIndexOffset
  const anchorMessageId = messageIdOf(anchorMessage)
  const anchorTimestamp = timestampOf(anchorMessage)
  const turnKey = tailTurnKey
    || `scope:${scopeKey}:turn-user:${lastUserIndex >= 0 ? (fullMessages ? lastUserIndex : lastUserIndex + messageIndexOffset) : anchorMessageIndex}`

  const toolCount = seenToolCallIds.size
  const hasPendingTools = (pendingToolCalls?.size ?? 0) > 0
  let phase: BotLiveProcessPhase = 'replying'
  if (hasPendingTools || (toolCount > 0 && !lastInspection.endsWithText)) {
    phase = 'executing'
  } else if (lastInspection.hasThinking && !lastInspection.endsWithText) {
    phase = 'thinking'
  }

  const statusLabel = phase === 'executing'
    ? t('botProcessLiveExecuting')
    : phase === 'thinking'
      ? t('botProcessLiveThinking')
      : t('botProcessLiveReplying')

  return {
    phase,
    statusLabel,
    toolCount,
    toolCountLabel: toolCount > 0 ? t('botProcessLiveToolCount', { count: toolCount }) : '',
    request: {
      turnKey,
      anchorMessageIndex,
      ...(anchorMessageId ? { anchorMessageId } : {}),
      ...(anchorTimestamp !== undefined ? { anchorTimestamp } : {}),
    },
  }
}
