import { useEffect, useMemo, useState } from 'react'
import type { AgentMessage, AgentTool } from '@/components/chat/surface/ChatTypes'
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

const BOT_PROCESS_EVENTS = new Set([
  'tool_execution_start',
  'tool_execution_update',
  'tool_execution_end',
  'message_start',
  'message_update',
  'message_end',
  'messages_replaced',
  'agent_start',
  'agent_end',
])

const EMPTY_MESSAGES: AgentMessage[] = []

function useBotProcessRevision(agent: BotProcessAgentLike | null | undefined): number {
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!agent?.subscribe) return undefined
    return agent.subscribe((event) => {
      if (BOT_PROCESS_EVENTS.has(event.type)) setRevision((value) => value + 1)
    })
  }, [agent])
  return revision
}

function pendingSetOf(raw: BotProcessAgentLike['state']['pendingToolCalls'] | undefined): ReadonlySet<string> {
  if (!raw) return new Set<string>()
  if (typeof (raw as ReadonlySet<string>).has === 'function') return raw as ReadonlySet<string>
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
  const messages = (agent?.state.messages ?? EMPTY_MESSAGES) as AgentMessage[]
  const tools = agent?.state.tools as AgentTool[] | undefined
  const streamingMessage = agent?.state.streamingMessage as AgentMessage | undefined
  const pendingToolCalls = useMemo(() => {
    void revision
    return pendingSetOf(agent?.state.pendingToolCalls)
  }, [agent, revision])
  const now = useLiveClock(pendingToolCalls.size > 0)
  const range = useMemo(
    () => (payload ? resolveBotProcessTurnRange(messages, payload) : null),
    [messages, payload],
  )
  const turnMessages = useMemo(
    () => (range ? messages.slice(range.startIndex, range.endIndex) : EMPTY_MESSAGES),
    [messages, range],
  )
  const traceTurn = useMemo(() => {
    if (!range) return undefined
    const trace = buildConversationTrace(messages, { pendingToolCalls, now })
    return trace.turns.find((turn) => turn.steps.some((step) => step.messageIndex === range.anchorIndex))
      ?? trace.turns.find((turn) => turn.index === range.turnNumber)
  }, [messages, now, pendingToolCalls, range])
  const steps = traceTurn?.steps.length ?? 0
  const toolCount = traceTurn?.steps.reduce((total, step) => total + step.tools.length, 0) ?? 0
  const running = Boolean(traceTurn?.steps.some((step) => step.tools.some((tool) => tool.status === 'running')))
  const failed = Boolean(traceTurn?.steps.some((step) => Boolean(step.errorMessage)))
  const duration = traceTurn ? formatTraceDuration(Math.max(0, traceTurn.endAt - traceTurn.startAt)) : ''
  const isTailTurn = Boolean(range && range.endIndex >= messages.length)
  const streamingAssistant = isTailTurn && streamingMessage?.role === 'assistant' ? streamingMessage : undefined
  const streaming = Boolean(isTailTurn && (running || agent?.state.isStreaming))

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
