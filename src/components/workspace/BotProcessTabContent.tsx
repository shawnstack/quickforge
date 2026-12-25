import { useEffect, useMemo, useState } from 'react'
import type { AgentMessage, AgentTool } from '@/components/chat/surface/ChatTypes'
import { resolveAssistantWaitingRow } from '@/components/chat/surface/AssistantWaitingBubble'
import { isRenderableMessage } from '@/components/chat/surface/content-parts'
import { MessageList } from '@/components/chat/surface/MessageList'
import { AssistantStreamingContext } from '@/components/chat/surface/surface-context'
import { useLiveClock } from '@/components/chat/trace/trace-view-helpers'
import { t } from '@/lib/i18n'
import { buildConversationTrace, formatTraceClock, formatTraceDuration } from '@/lib/conversation-trace'
import { resolveBotProcessTurnRange, type BotProcessTabPayload } from '@/lib/bot-process-turn'

export type BotProcessAgentLike = {
  state: {
    messages?: readonly unknown[]
    tools?: readonly unknown[]
    pendingToolCalls?: ReadonlySet<string> | readonly string[]
    streamingMessage?: unknown
    isStreaming?: boolean
  }
  subscribe?: (listener: (event: { type: string }) => void) => () => void
}

const BOT_PROCESS_IMMEDIATE_EVENTS = new Set([
  'message_start',
  'tool_execution_start',
  'tool_execution_end',
  'message_end',
  'messages_replaced',
  'agent_start',
  'agent_end',
])

const BOT_PROCESS_DELTA_EVENTS = new Set([
  'message_update',
  'tool_execution_update',
])

const EMPTY_MESSAGES: AgentMessage[] = []

function useBotProcessRevision(agent: BotProcessAgentLike | null | undefined): number {
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!agent?.subscribe) return undefined
    let frameId: number | undefined
    let pendingDelta = false
    const bump = () => setRevision((value) => value + 1)
    const cancelFrame = () => {
      if (frameId !== undefined && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(frameId)
      }
      frameId = undefined
      pendingDelta = false
    }
    const unsubscribe = agent.subscribe((event) => {
      if (BOT_PROCESS_IMMEDIATE_EVENTS.has(event.type)) {
        cancelFrame()
        bump()
        return
      }
      if (!BOT_PROCESS_DELTA_EVENTS.has(event.type)) return
      if (typeof requestAnimationFrame !== 'function') {
        bump()
        return
      }
      if (frameId !== undefined) {
        pendingDelta = true
        return
      }
      bump()
      frameId = requestAnimationFrame(() => {
        frameId = undefined
        if (pendingDelta) {
          pendingDelta = false
          bump()
        }
      })
    })
    return () => {
      cancelFrame()
      unsubscribe()
    }
  }, [agent])
  return revision
}

function pendingSetOf(raw: BotProcessAgentLike['state']['pendingToolCalls'] | undefined): ReadonlySet<string> {
  if (!raw) return new Set<string>()
  if (typeof (raw as ReadonlySet<string>).has === 'function') return new Set<string>(raw as ReadonlySet<string>)
  return new Set<string>(raw as readonly string[])
}

type BotProcessTabContentProps = {
  payload?: BotProcessTabPayload
  agent?: BotProcessAgentLike | null
  sessionId?: string
}

/**
 * 展示 bot 会话某一轮的执行过程：只渲染这一轮的 turns 切片，不混入其它轮次，
 * 行结构与 subagent 运行详情一致（MessageList + 原生过程折叠）。
 */
export function BotProcessTabContent({ payload, agent, sessionId }: BotProcessTabContentProps) {
  const revision = useBotProcessRevision(agent)
  const messages = useMemo(() => {
    void revision
    const raw = agent?.state.messages
    return raw ? ([...raw] as AgentMessage[]) : EMPTY_MESSAGES
  }, [agent, revision])
  const tools = agent?.state.tools as AgentTool[] | undefined
  const streamingMessage = useMemo(() => {
    void revision
    const raw = agent?.state.streamingMessage
    return raw ? ({ ...(raw as object) } as AgentMessage) : undefined
  }, [agent, revision])
  const pendingToolCalls = useMemo(() => {
    void revision
    return pendingSetOf(agent?.state.pendingToolCalls)
  }, [agent, revision])
  const range = useMemo(
    () => (payload ? resolveBotProcessTurnRange(messages, payload) : null),
    [messages, payload],
  )
  const turnMessages = useMemo(
    () => (range ? messages.slice(range.startIndex, range.endIndex) : EMPTY_MESSAGES),
    [messages, range],
  )
  const isTailTurn = Boolean(range && range.endIndex >= messages.length)
  const agentStreaming = Boolean(agent?.state.isStreaming)
  const isLive = Boolean(isTailTurn && (pendingToolCalls.size > 0 || agentStreaming))
  const now = useLiveClock(isLive)
  const traceTurn = useMemo(() => {
    if (!range) return undefined
    const trace = buildConversationTrace(messages, { pendingToolCalls, now })
    return trace.turns.find((turn) => turn.steps.some((step) => step.messageIndex === range.anchorIndex))
      ?? trace.turns.find((turn) => turn.userMessageIndex === range.startIndex)
      ?? trace.turns.find((turn) => turn.index === range.turnNumber)
  }, [messages, now, pendingToolCalls, range])
  const streamingAssistant = isTailTurn && streamingMessage?.role === 'assistant' ? streamingMessage : undefined
  const steps = (traceTurn?.steps.length ?? 0) + (streamingAssistant ? 1 : 0)
  const streamingToolCount = streamingAssistant && Array.isArray(streamingAssistant.content)
    ? streamingAssistant.content.filter((part) => part && typeof part === 'object' && part.type === 'toolCall').length
    : 0
  const toolCount = (traceTurn?.steps.reduce((total, step) => total + step.tools.length, 0) ?? 0) + streamingToolCount
  const running = Boolean(
    isLive
    || traceTurn?.steps.some((step) => step.tools.some((tool) => tool.status === 'running')),
  )
  const failed = Boolean(traceTurn?.steps.some((step) => Boolean(step.errorMessage)))
  const endAt = traceTurn ? (running ? Math.max(traceTurn.endAt, now) : traceTurn.endAt) : 0
  const duration = traceTurn ? formatTraceDuration(Math.max(0, endAt - traceTurn.startAt)) : ''
  const streaming = Boolean(isTailTurn && (running || agentStreaming))
  const assistantWaitingRow = useMemo(() => {
    if (!streaming || streamingAssistant) return -1
    return resolveAssistantWaitingRow({
      messages: turnMessages,
      waiting: true,
      streaming: true,
      isRenderable: isRenderableMessage,
    })
  }, [streaming, streamingAssistant, turnMessages])

  if (!payload || !range || turnMessages.length === 0) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="rounded-lg border border-border bg-background/90 px-3 py-6 text-center text-sm text-muted-foreground">{t('botProcessUnavailable')}</div>
      </div>
    )
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
      <div
        className="quickforge-bot-process"
        data-bot-process-turn={payload.turnKey}
        data-bot-process-running={running ? 'true' : undefined}
      >
        <div className="quickforge-bot-process-head mb-3 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-semibold text-foreground">{t('botProcessTurnLabel', { index: payload.turnNumber })}</span>
            {traceTurn?.startAt ? <span className="text-xs tabular-nums text-muted-foreground">{formatTraceClock(traceTurn.startAt)}</span> : null}
            {running ? (
              <span className="rounded-full border border-[color-mix(in_oklab,var(--success)_35%,transparent)] px-1.5 text-[11px] leading-4 text-[var(--success)]">
                {t('processExecuting')}
              </span>
            ) : null}
            {failed ? (
              <span className="rounded-full border border-[color-mix(in_oklab,var(--destructive)_30%,transparent)] px-1.5 text-[11px] leading-4 text-destructive">
                {t('processFailed')}
              </span>
            ) : null}
          </div>
          {traceTurn ? (
            <div className="text-xs tabular-nums text-muted-foreground">
              {t('trace.turnStat', { steps, tools: toolCount, duration })}
            </div>
          ) : null}
        </div>
        <div className="quickforge-bot-process-trace p-2.5">
          <AssistantStreamingContext.Provider value={streaming}>
            <MessageList
              messages={turnMessages}
              tools={tools}
              pendingToolCalls={pendingToolCalls}
              streamingAssistant={streamingAssistant}
              assistantWaitingRow={assistantWaitingRow}
              enableNativeProcessFolding
              isStreaming={streaming}
              processScopeKey={`bot-process:${sessionId ?? ''}:${payload.turnKey}`}
            />
          </AssistantStreamingContext.Provider>
        </div>
      </div>
    </div>
  )
}
