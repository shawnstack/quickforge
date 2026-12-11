/* eslint-disable react-refresh/only-export-components -- exports the MessageList component plus the pure toolResult collection helper covered by tests. */
import { useLayoutEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import type { AgentMessage, AgentTool, AssistantMessage as AssistantMessageType, ToolResultMessage } from './ChatTypes'
import { AssistantMessage } from './AssistantMessage'
import { UserMessage } from './UserMessage'
import { isRenderableMessage } from './content-parts'
import { createRenderKeyIndex } from './render-key-index'
import { CompactionMessage } from './CompactionMessage'
import { isCompactionMessage } from './compaction-message'
import { BotHeartbeatMessage } from './BotHeartbeatMessage'
import { isBotHeartbeatMessage } from './bot-heartbeat-message'
import { BackgroundCommandNotice } from './BackgroundCommandNotice'
import { backgroundCommandNoticeDetailsOf } from './background-command-notice'
import { isBackgroundCommandMessage } from '../conversation-message-visibility'
import { ContextCompactionStatusRow } from './ContextCompactionStatusRow'
import { AssistantWaitingBubble } from './AssistantWaitingBubble'
import { t } from '@/lib/i18n'
import type { ServerAgentCompactionNotice } from '@/lib/server-agent'

type MessageListProps = {
  messages: AgentMessage[]
  messageIndexOffset?: number
  tools?: AgentTool[]
  pendingToolCalls?: ReadonlySet<string>
  streamingAssistant?: AssistantMessageType
  onCostClick?: () => void
  persistDegraded?: boolean
  assistantWaitingRow?: number
  compactionNotice?: ServerAgentCompactionNotice | null
}

/** Build the toolCallId → toolResult lookup used for inline rendering. */
export function collectToolResultsById(messages: AgentMessage[]): Map<string, ToolResultMessage> {
  const resultByCallId = new Map<string, ToolResultMessage>()
  for (const message of messages) {
    if (message.role === 'toolResult') {
      resultByCallId.set(message.toolCallId, message)
    }
  }
  return resultByCallId
}

type RenderableMessage = Extract<AgentMessage, { role: 'user' | 'user-with-attachments' | 'assistant' }>

export function MessageList({ messages, messageIndexOffset = 0, tools, pendingToolCalls, streamingAssistant, onCostClick, persistDegraded = false, assistantWaitingRow, compactionNotice = null }: MessageListProps) {
  const listRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const elements = listRef.current?.querySelectorAll<HTMLElement>(':scope > .qf-user-message, :scope > .qf-assistant-message')
    let ordinal = 0
    messages.forEach((message, index) => {
      if (message.role !== 'user' && message.role !== 'user-with-attachments' && message.role !== 'assistant') return
      const element = elements?.[ordinal++]
      if (!element) return
      const nextIndex = String(messageIndexOffset + index)
      if (element.dataset.messageIndex !== nextIndex) element.dataset.messageIndex = nextIndex
    })
  }, [messages, messageIndexOffset])
  const toolResultsById = useMemo(() => collectToolResultsById(messages), [messages])
  const toolsByName = useMemo(() => {
    if (!tools || tools.length === 0) return undefined
    const map = new Map<string, AgentTool>()
    for (let i = 0; i < tools.length; i += 1) {
      map.set(tools[i].name, tools[i])
    }
    return map
  }, [tools])

  const items = useMemo(() => messages.map((message, index) => ({ message, index })).filter((item): item is { message: RenderableMessage; index: number } => {
    const { message } = item
    return isRenderableMessage(message)
  }), [messages])
  const renderKeys = useMemo(() => createRenderKeyIndex(messages), [messages])
  const streamingRowKey = streamingAssistant ? renderKeys.appendKey(streamingAssistant) : undefined

  const lastCompactionRow = useMemo(() => {
    let last = -1
    items.forEach(({ message }, rowIndex) => {
      if (isCompactionMessage(message)) last = rowIndex
    })
    return last
  }, [items])

  const committedRows = useMemo(() => items.map(({ message, index }, rowIndex) => {
    const key = renderKeys.keys[index]
    if (isCompactionMessage(message)) {
      return <CompactionMessage key={key} message={message} mergedIntoLater={rowIndex < lastCompactionRow} />
    }
    if (isBotHeartbeatMessage(message)) {
      return <BotHeartbeatMessage key={key} message={message} />
    }
    if (isBackgroundCommandMessage(message)) {
      const toolCallId = backgroundCommandNoticeDetailsOf(message)?.toolCallId
      return (
        <BackgroundCommandNotice
          key={key}
          message={message}
          toolResult={toolCallId ? toolResultsById.get(toolCallId) : undefined}
        />
      )
    }
    if (message.role === 'user' || message.role === 'user-with-attachments') {
      return <UserMessage key={key} message={message} />
    }
    return (
      <AssistantMessage
        key={key}
        message={message}
        tools={tools}
        toolsByName={toolsByName}
        isStreaming={false}
        pendingToolCalls={pendingToolCalls}
        toolResultsById={toolResultsById}
        onCostClick={onCostClick}
      />
    )
  }), [items, renderKeys, lastCompactionRow, tools, toolsByName, pendingToolCalls, toolResultsById, onCostClick])
  const rows = streamingAssistant
    ? [
      ...committedRows,
      <AssistantMessage
        key={streamingRowKey}
        message={streamingAssistant}
        tools={tools}
        toolsByName={toolsByName}
        isStreaming
        pendingToolCalls={pendingToolCalls}
        toolResultsById={toolResultsById}
        hidePendingToolCalls
        onCostClick={onCostClick}
      />,
    ]
    : committedRows

  const waitingRow = assistantWaitingRow !== undefined && assistantWaitingRow >= 0
    ? Math.min(assistantWaitingRow, rows.length)
    : Number.POSITIVE_INFINITY

  const children: ReactNode[] = []
  for (let index = 0; index <= rows.length; index++) {
    if (index === waitingRow) {
      children.push(<AssistantWaitingBubble key={'qf-assistant-waiting'} />)
    }
    if (index < rows.length) children.push(rows[index])
  }

  const compactionTrailing = compactionNotice ? (
    <ContextCompactionStatusRow key="quickforge-context-compaction-status" notice={compactionNotice} />
  ) : null

  return (
    <div ref={listRef} className="qf-message-list flex flex-col gap-3" data-window-start={messageIndexOffset}>
      {/*
        Authoritative persist was skipped after CAS conflicts. Rendered here (as
        the list's first child, matching where the `persist-degraded-notice`
        decoration used to prepend it) so React owns the node and clears it
        automatically once a persist succeeds.
      */}
      {persistDegraded ? (
        <div className="quickforge-persist-degraded-notice" role="alert">
          <span className="quickforge-persist-degraded-dot" aria-hidden="true" />
          <span className="quickforge-persist-degraded-text">{t('persistDegradedWarning')}</span>
        </div>
      ) : null}
      {children}
      {compactionTrailing}
    </div>
  )
}
