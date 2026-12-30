/* eslint-disable react-refresh/only-export-components -- exports the MessageList component plus the pure toolResult collection helper covered by tests. */
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { BotReflectionMessage } from './BotReflectionMessage'
import { BotReflectionContext, reflectionSlots } from './bot-reflection-events'
import { useBotReflectionTimeline } from './useBotReflectionTimeline'
import { useBotSummaryNavigation, type ShowActivityWindow } from './bot-summary-navigation'
import type { ReactNode } from 'react'
import type { AgentMessage, AgentTool, AssistantMessage as AssistantMessageType, ToolResultMessage } from './ChatTypes'
import type { MessageWithUsage } from '../chat-utils'
import { AssistantMessage } from './AssistantMessage'
import { UserMessage } from './UserMessage'
import { isRenderableMessage } from './content-parts'
import { createRenderKeyIndex } from './render-key-index'
import { CompactionMessage } from './CompactionMessage'
import { compactionDetailsOf, isCompactionMessage } from './compaction-message'
import { BotHeartbeatMessage } from './BotHeartbeatMessage'
import { isBotHeartbeatMessage } from './bot-heartbeat-message'
import { BotLiveProcessAnchor } from './BotLiveProcessAnchor'
import { buildBotLiveProcessState } from './bot-live-process'
import { BackgroundCommandNotice } from './BackgroundCommandNotice'
import { backgroundCommandNoticeDetailsOf } from './background-command-notice'
import { isBackgroundCommandMessage, isNonConversationUserMessage } from '../conversation-message-visibility'
import { ContextCompactionStatusRow } from './ContextCompactionStatusRow'
import { AssistantWaitingBubble } from './AssistantWaitingBubble'
import { assistantActionDisplayIndexes } from '../panel-decoration/message-action-visibility'
import { findLastUserDisplayIndex, isTrailingTurnAborted } from '../panel-decoration/message-decoration-state'
import { closeInlineMessageEditors, hasInlineMessageEditor } from '../panel-decoration/inline-message-editor'
import { isErrorMessage } from '../panel-decoration/turn-error-row'
import { turnErrorKeyOf } from '../panel-decoration/turn-error-state'
import { useMessageActions } from './message-actions-context'
import { buildTurnArtifactPlans } from './artifact-turn-model'
import { buildTurnProcessPlans, type ProcessDisplayMode, type TurnAssistantInput } from './process-turn-model'
import { t } from '@/lib/i18n'
import type { ServerAgentCompactionNotice } from '@/lib/server-agent'

type MessageListProps = {
  messages: AgentMessage[]
  fullMessages?: AgentMessage[]
  messageIndexOffset?: number
  hasEarlierMessages?: boolean
  showActivityWindow?: ShowActivityWindow
  tools?: AgentTool[]
  pendingToolCalls?: ReadonlySet<string>
  streamingAssistant?: AssistantMessageType
  onCostClick?: () => void
  persistDegraded?: boolean
  assistantWaitingRow?: number
  compactionNotice?: ServerAgentCompactionNotice | null
  enableNativeProcessFolding?: boolean
  processDisplayMode?: ProcessDisplayMode
  isStreaming?: boolean
  actionsStreaming?: boolean
  processScopeKey?: string
  rolledBackTurns?: ReadonlySet<string>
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

function isPrivateMessage(message: unknown): boolean {
  if (!message || typeof message !== 'object') return false
  type Flags = { hidden?: boolean; private?: boolean; internal?: boolean }
  const record = message as Flags & { metadata?: Flags; details?: Flags }
  return [record, record.metadata, record.details].some((flags) => Boolean(flags?.hidden || flags?.private || flags?.internal))
}

function hasSystemPrefixText(message: AgentMessage): boolean {
  const content = (message as { content?: unknown }).content
  const firstText = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.find((block) => block && typeof block === 'object' && (block as { type?: unknown }).type === 'text' && typeof (block as { text?: unknown }).text === 'string')?.text
      : undefined
  return typeof firstText === 'string' && /^\s*(?:<task-notification[\s>]|\[心跳\])/.test(firstText)
}

/** 向上回溯本轮对应的真实用户提问；跨过中途压缩消息，遇到系统/内部轮次边界立即停止以防误配。 */
function findTurnQuestionMessage(sourceMessages: readonly AgentMessage[], assistantIndex: number): AgentMessage | undefined {
  for (let i = assistantIndex - 1; i >= 0; i -= 1) {
    const candidate = sourceMessages[i]
    if (!candidate || (candidate.role !== 'user' && candidate.role !== 'user-with-attachments')) continue
    if (compactionDetailsOf(candidate) || isCompactionMessage(candidate)) continue
    if (
      isNonConversationUserMessage(candidate)
      || isBotHeartbeatMessage(candidate)
      || isPrivateMessage(candidate)
      || hasSystemPrefixText(candidate)
    ) {
      return undefined
    }
    return candidate
  }
  return undefined
}

export function MessageList({
  messages,
  fullMessages,
  messageIndexOffset = 0,
  hasEarlierMessages = false,
  showActivityWindow,
  tools,
  pendingToolCalls,
  streamingAssistant,
  onCostClick,
  persistDegraded = false,
  assistantWaitingRow,
  compactionNotice = null,
  enableNativeProcessFolding = false,
  processDisplayMode = 'standard',
  isStreaming = false,
  actionsStreaming,
  processScopeKey,
  rolledBackTurns,
}: MessageListProps) {
  const listRef = useRef<HTMLDivElement>(null)
  const actionsConfig = useMessageActions()
  const [turnErrorRevision, setTurnErrorRevision] = useState(0)
  const effectiveActionsStreaming = actionsStreaming ?? isStreaming
  useEffect(() => {
    const tracker = actionsConfig?.turnErrorTracker
    if (!tracker?.subscribe) return
    return tracker.subscribe(() => {
      setTurnErrorRevision((value) => value + 1)
    })
  }, [actionsConfig?.turnErrorTracker])
  useEffect(() => {
    if (!actionsConfig || !listRef.current) return
    if (effectiveActionsStreaming || actionsConfig.readOnly || actionsConfig.historyActionsDisabled) {
      if (hasInlineMessageEditor(listRef.current)) closeInlineMessageEditors(listRef.current)
    }
  }, [actionsConfig, effectiveActionsStreaming])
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
  const resolvedScopeKey = processScopeKey ?? 'default'

  const processPlans = useMemo(() => {
    if (!enableNativeProcessFolding) return null
    const turns: Array<{ turnIndex: number; assistants: TurnAssistantInput[]; isTurnStreaming: boolean }> = []
    let currentAssistants: TurnAssistantInput[] = []
    const flushTurn = () => {
      if (currentAssistants.length === 0) return
      turns.push({ turnIndex: turns.length, assistants: currentAssistants, isTurnStreaming: false })
      currentAssistants = []
    }
    for (let rowIndex = 0; rowIndex < items.length; rowIndex += 1) {
      const { message, index } = items[rowIndex]
      if (
        isCompactionMessage(message)
        || isBotHeartbeatMessage(message)
        || isBackgroundCommandMessage(message)
        || message.role !== 'assistant'
      ) {
        flushTurn()
        continue
      }
      currentAssistants.push({
        rowIndex,
        rowKey: renderKeys.keys[index],
        messageIndex: index + messageIndexOffset,
        message,
        isStreaming: false,
        hidePendingToolCalls: false,
      })
    }
    if (streamingAssistant && streamingRowKey) {
      let streamingInsertIndex = messages.length
      while (streamingInsertIndex > 0 && messages[streamingInsertIndex - 1].role === 'toolResult') {
        streamingInsertIndex -= 1
      }
      currentAssistants.push({
        rowIndex: items.length,
        rowKey: streamingRowKey,
        messageIndex: streamingInsertIndex + messageIndexOffset,
        message: streamingAssistant,
        isStreaming: true,
        hidePendingToolCalls: true,
      })
    }
    flushTurn()
    const trailingIsAssistant = Boolean(streamingAssistant)
      || (items.length > 0 && items[items.length - 1].message.role === 'assistant'
        && !isCompactionMessage(items[items.length - 1].message)
        && !isBotHeartbeatMessage(items[items.length - 1].message)
        && !isBackgroundCommandMessage(items[items.length - 1].message))
    if (turns.length > 0 && trailingIsAssistant && (isStreaming || Boolean(streamingAssistant))) {
      turns[turns.length - 1].isTurnStreaming = true
    }
    return buildTurnProcessPlans({
      scopeKey: resolvedScopeKey,
      turns,
      tools,
      toolsByName,
      pendingToolCalls,
      toolResultsById,
      processDisplayMode,
    })
  }, [
    enableNativeProcessFolding,
    processDisplayMode,
    messages,
    messageIndexOffset,
    items,
    renderKeys,
    streamingAssistant,
    streamingRowKey,
    isStreaming,
    resolvedScopeKey,
    tools,
    toolsByName,
    pendingToolCalls,
    toolResultsById,
  ])

  const actionMetadata = useMemo(() => {
    if (!actionsConfig) return null
    const displayEntries = items.map(({ message, index }) => ({
      message: message as unknown as MessageWithUsage,
      index: index + messageIndexOffset,
    }))
    const lastUserDisplayIndex = findLastUserDisplayIndex(displayEntries)
    const lastUserFullIndex = lastUserDisplayIndex >= 0 ? displayEntries[lastUserDisplayIndex].index : -1
    const trailingTurnAborted = isTrailingTurnAborted(displayEntries)
    const trailingMessage = displayEntries[displayEntries.length - 1]?.message
    const hasTerminalError = Boolean(trailingMessage && isErrorMessage(trailingMessage))
    const turnErrorView = actionsConfig.turnErrorTracker && turnErrorRevision >= 0
      ? actionsConfig.turnErrorTracker.observe(
        hasTerminalError,
        effectiveActionsStreaming,
        trailingMessage ? turnErrorKeyOf(trailingMessage) : '',
      )
      : { retrying: false, escalated: false, retryCount: 0 }
    const lastItem = items.at(-1)
    let windowCutsTurn = false
    if (lastItem?.message.role === 'assistant' && fullMessages) {
      for (let i = messageIndexOffset + lastItem.index + 1; i < fullMessages.length; i++) {
        if (!isRenderableMessage(fullMessages[i])) continue
        windowCutsTurn = fullMessages[i].role === 'assistant'
        break
      }
    }
    const assistantActionIndexes = assistantActionDisplayIndexes(
      displayEntries.map(({ message }) => message),
      isStreaming,
    )
    return {
      lastUserFullIndex,
      windowCutsTurn,
      trailingTurnAborted,
      assistantActionIndexes,
      turnErrorView,
    }
  }, [actionsConfig, items, fullMessages, messageIndexOffset, isStreaming, effectiveActionsStreaming, turnErrorRevision])

  const artifactPlans = useMemo(() => {
    if (!actionsConfig) return null
    const sourceMessages = fullMessages ?? messages
    return buildTurnArtifactPlans(
      sourceMessages,
      items.map(({ message }) => message),
      { excludeTrailingTurn: effectiveActionsStreaming },
    )
  }, [actionsConfig, fullMessages, messages, items, effectiveActionsStreaming])

  const lastCompactionRow = useMemo(() => {
    let last = -1
    items.forEach(({ message }, rowIndex) => {
      if (isCompactionMessage(message)) last = rowIndex
    })
    return last
  }, [items])

  const committedRows = useMemo(() => items.map(({ message, index }, rowIndex) => {
    const key = renderKeys.keys[index]
    const fullIndex = index + messageIndexOffset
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
      const isLastUserRow = Boolean(
        actionMetadata
        && !actionsConfig?.readOnly
        && (actionsConfig?.allowRetry || actionsConfig?.historyActionsDisabled)
        && fullIndex === actionMetadata.lastUserFullIndex
        && !actionMetadata.trailingTurnAborted,
      )
      return (
        <UserMessage
          key={key}
          message={message}
          actionMessageIndex={actionsConfig ? fullIndex : undefined}
          isLastUserRow={isLastUserRow}
          actionsStreaming={effectiveActionsStreaming}
        />
      )
    }
    const isTerminalRow = rowIndex === items.length - 1
    const isTerminalError = Boolean(isTerminalRow && isErrorMessage(message as unknown as MessageWithUsage))
    const artifactPlan = artifactPlans?.get(rowIndex)
    const artifactRolledBack = Boolean(artifactPlan?.rollbackKey && rolledBackTurns?.has(artifactPlan.rollbackKey))
    const showActionBar = actionMetadata?.assistantActionIndexes.has(rowIndex) ?? false
    const exportSessionId = isTerminalRow && actionMetadata?.windowCutsTurn ? undefined : processScopeKey
    const exportQuestion = showActionBar && exportSessionId
      ? findTurnQuestionMessage(fullMessages ?? messages, fullMessages ? fullIndex : index)
      : undefined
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
        processPlan={processPlans?.get(rowIndex)}
        processScopeKey={resolvedScopeKey}
        actionMessageIndex={actionsConfig ? fullIndex : undefined}
        showActionBar={showActionBar}
        exportSessionId={exportSessionId}
        exportQuestion={exportQuestion}
        actionsStreaming={effectiveActionsStreaming}
        isTerminalError={isTerminalError}
        turnErrorRetrying={isTerminalError ? actionMetadata?.turnErrorView.retrying ?? false : false}
        turnErrorEscalated={isTerminalError ? actionMetadata?.turnErrorView.escalated ?? false : false}
        turnErrorRetryCount={isTerminalError ? actionMetadata?.turnErrorView.retryCount ?? 0 : 0}
        lastUserMessageIndex={isTerminalError ? actionMetadata?.lastUserFullIndex ?? -1 : -1}
        artifactPlan={artifactPlan}
        artifactRolledBack={artifactRolledBack}
      />
    )
  }), [
    items,
    messages,
    fullMessages,
    renderKeys,
    messageIndexOffset,
    lastCompactionRow,
    tools,
    toolsByName,
    pendingToolCalls,
    toolResultsById,
    onCostClick,
    processPlans,
    resolvedScopeKey,
    processScopeKey,
    actionMetadata,
    actionsConfig,
    effectiveActionsStreaming,
    artifactPlans,
    rolledBackTurns,
  ])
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
        processPlan={processPlans?.get(items.length)}
        processScopeKey={resolvedScopeKey}
      />,
    ]
    : committedRows

  const botLiveProcessState = useMemo(() => {
    if (processDisplayMode !== 'bot-panel' || !isStreaming || !actionsConfig?.onOpenBotProcess) return null
    const tailRowIndex = streamingAssistant ? items.length : items.length - 1
    const tailGroup = tailRowIndex >= 0 ? processPlans?.get(tailRowIndex)?.processGroup : null
    return buildBotLiveProcessState({
      messages,
      fullMessages,
      messageIndexOffset,
      streamingAssistant,
      pendingToolCalls,
      scopeKey: resolvedScopeKey,
      tailTurnKey: tailGroup?.isStreaming ? tailGroup.turnKey : undefined,
    })
  }, [
    processDisplayMode,
    isStreaming,
    actionsConfig?.onOpenBotProcess,
    streamingAssistant,
    items.length,
    processPlans,
    messages,
    fullMessages,
    messageIndexOffset,
    pendingToolCalls,
    resolvedScopeKey,
  ])

  const waitingRow = !botLiveProcessState && assistantWaitingRow !== undefined && assistantWaitingRow >= 0
    ? Math.min(assistantWaitingRow, rows.length)
    : Number.POSITIVE_INFINITY

  const botId = useContext(BotReflectionContext)
  const events = useBotReflectionTimeline(botId, processScopeKey)
  useBotSummaryNavigation(botId ? processScopeKey : undefined, listRef, showActivityWindow, {
    events, messages: fullMessages ?? messages, partial: hasEarlierMessages,
  })
  const slots = useMemo(() => reflectionSlots(events, fullMessages ?? messages, messageIndexOffset, items.length, hasEarlierMessages),
    [events, fullMessages, messages, messageIndexOffset, items.length, hasEarlierMessages])
  const children: ReactNode[] = []
  for (let index = 0; index <= rows.length; index++) {
    for (const event of slots.get(index) ?? []) {
      children.push(<BotReflectionMessage key={`qf-reflection:${event.id}`} event={event} />)
    }
    if (index === waitingRow) {
      children.push(<AssistantWaitingBubble key={'qf-assistant-waiting'} />)
    }
    if (index < rows.length) children.push(rows[index])
  }

  const compactionTrailing = compactionNotice ? (
    <ContextCompactionStatusRow key="quickforge-context-compaction-status" notice={compactionNotice} />
  ) : null

  return (
    <div
      ref={listRef}
      className="qf-message-list flex flex-col gap-3"
      data-window-start={messageIndexOffset}
      data-quickforge-native-process-folding={enableNativeProcessFolding ? 'true' : undefined}
      data-qf-react-artifact-cards={actionsConfig ? 'true' : undefined}
    >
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
      {botLiveProcessState && actionsConfig?.onOpenBotProcess ? (
        <BotLiveProcessAnchor
          state={botLiveProcessState}
          onOpenBotProcess={actionsConfig.onOpenBotProcess}
        />
      ) : null}
      {compactionTrailing}
    </div>
  )
}
