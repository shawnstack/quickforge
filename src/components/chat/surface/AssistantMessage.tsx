import { lazy, memo, Suspense, useLayoutEffect, useMemo, useRef } from 'react'
import type {
  AgentMessage,
  AgentTool,
  AssistantMessage as AssistantMessageType,
  ToolResultMessage as ToolResultMessageType,
  Usage,
} from './ChatTypes'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { usePluginFeatureEnabled } from '@/lib/plugin-features-client'
import { hasPotentialInlineCard, inlineCardItemId, parseSafeInlineCardReply } from '@/lib/inline-cards-parser'
import type { MessageWithUsage } from '../chat-utils'
import { AssistantArtifactCards } from './AssistantArtifactCards'
import { areTurnArtifactPlansEqual, type TurnArtifactCardPlan } from './artifact-turn-model'
import { GoalIterationDivider } from './GoalIterationDivider'
import { MarkdownBlock } from './Markdown'
import { MessageActionBar, TurnErrorLine } from './MessageActionBar'
import { useMessageActions } from './message-actions-context'
import {
  ProcessGroupInlineView,
  ProcessGroupView,
  processGroupBodyId,
  useProcessGroupExpanded,
} from './ProcessGroup'
import type { AssistantRowProcessPlan } from './process-turn-model'
import { MemoThinkingBlock } from './ThinkingBlock'
import { ToolMessage } from './ToolMessage'
import { formatUsage } from './usage-format'
import { assistantContentParts } from './content-parts'
import { AssistantStreamingContext, InAssistantMessageContext, useAssistantStreaming } from './surface-context'

const LazyInlineCardContent = lazy(() => import('../inline-cards/InlineCardContent'))

type AssistantMessageBridgeElement = HTMLElement & {
  message?: AssistantMessageType
  isStreaming?: boolean
}

type AssistantMessageProps = {
  message: AssistantMessageType
  tools?: AgentTool[]
  toolsByName?: ReadonlyMap<string, AgentTool>
  pendingToolCalls?: ReadonlySet<string>
  toolResultsById?: Map<string, ToolResultMessageType>
  isStreaming?: boolean
  hidePendingToolCalls?: boolean
  onCostClick?: () => void
  processPlan?: AssistantRowProcessPlan
  processScopeKey?: string
  actionMessageIndex?: number
  showActionBar?: boolean
  exportSessionId?: string
  exportQuestion?: AgentMessage
  actionsStreaming?: boolean
  isTerminalError?: boolean
  turnErrorRetrying?: boolean
  turnErrorEscalated?: boolean
  turnErrorRetryCount?: number
  lastUserMessageIndex?: number
  artifactPlan?: TurnArtifactCardPlan
  artifactRolledBack?: boolean
}

function isPrivate(value: object) {
  type Flags = { hidden?: boolean; private?: boolean; internal?: boolean }
  const record = value as Flags & { metadata?: Flags; details?: Flags }
  return [record, record.metadata, record.details].some(flags => flags?.hidden || flags?.private || flags?.internal)
}

function areAssistantMessagePropsEqual(prev: AssistantMessageProps, next: AssistantMessageProps): boolean {
  if (
    prev.message !== next.message
    || prev.tools !== next.tools
    || prev.toolsByName !== next.toolsByName
    || prev.isStreaming !== next.isStreaming
    || prev.hidePendingToolCalls !== next.hidePendingToolCalls
    || prev.onCostClick !== next.onCostClick
    || prev.processPlan !== next.processPlan
    || prev.processScopeKey !== next.processScopeKey
    || prev.actionMessageIndex !== next.actionMessageIndex
    || prev.showActionBar !== next.showActionBar
    || prev.exportSessionId !== next.exportSessionId
    || prev.exportQuestion !== next.exportQuestion
    || prev.actionsStreaming !== next.actionsStreaming
    || prev.isTerminalError !== next.isTerminalError
    || prev.turnErrorRetrying !== next.turnErrorRetrying
    || prev.turnErrorEscalated !== next.turnErrorEscalated
    || prev.turnErrorRetryCount !== next.turnErrorRetryCount
    || prev.lastUserMessageIndex !== next.lastUserMessageIndex
    || prev.artifactRolledBack !== next.artifactRolledBack
    || !areTurnArtifactPlansEqual(prev.artifactPlan, next.artifactPlan)
  ) {
    return false
  }
  if (prev.toolResultsById === next.toolResultsById && prev.pendingToolCalls === next.pendingToolCalls) {
    return true
  }
  const content = next.message.content
  if (!Array.isArray(content)) return true
  for (let i = 0; i < content.length; i += 1) {
    const chunk = content[i]
    if (!chunk || chunk.type !== 'toolCall') continue
    const id = chunk.id
    if (prev.toolResultsById?.get(id) !== next.toolResultsById?.get(id)) return false
    if ((prev.pendingToolCalls?.has(id) ?? false) !== (next.pendingToolCalls?.has(id) ?? false)) return false
  }
  return true
}

export const AssistantMessage = memo(function AssistantMessage({
  message,
  tools,
  toolsByName,
  pendingToolCalls,
  toolResultsById,
  isStreaming = false,
  hidePendingToolCalls = false,
  onCostClick,
  processPlan,
  processScopeKey,
  actionMessageIndex,
  showActionBar = false,
  exportSessionId,
  exportQuestion,
  actionsStreaming = false,
  isTerminalError = false,
  turnErrorRetrying = false,
  turnErrorEscalated = false,
  turnErrorRetryCount = 0,
  lastUserMessageIndex = -1,
  artifactPlan,
  artifactRolledBack = false,
}: AssistantMessageProps) {
  const surfaceStreaming = useAssistantStreaming()
  const actionsConfig = useMessageActions()
  const renderReactActions = Boolean(actionsConfig && !isStreaming && actionMessageIndex !== undefined)
  const resolvedScopeKey = processScopeKey ?? 'default'
  const processGroupPlan = processPlan?.processGroup ?? null
  const processPlacement = processGroupPlan?.placement
  const isPanelProcess = processPlacement === 'panel'
  const canAttachProcessToActionBar = Boolean(
    (processPlacement === 'action-bar' || isPanelProcess)
    && renderReactActions
    && showActionBar
    && actionsConfig,
  )
  const topProcessGroup = isPanelProcess || canAttachProcessToActionBar ? null : processGroupPlan
  const inlineProcessPlan = canAttachProcessToActionBar && !isPanelProcess ? processGroupPlan : null
  const panelProcessPlan = isPanelProcess && canAttachProcessToActionBar ? processGroupPlan : null
  const { expanded: inlineProcessExpanded, toggle: toggleInlineProcess } = useProcessGroupExpanded(
    resolvedScopeKey,
    inlineProcessPlan,
  )
  const actionBarProcessToggle = useMemo(() => {
    if (panelProcessPlan) {
      const record = message as unknown as { id?: unknown; timestamp?: unknown }
      return {
        kind: 'open-panel' as const,
        label: t('viewProcess'),
        title: panelProcessPlan.label,
        expanded: false,
        onToggle: () => {
          actionsConfig?.onOpenBotProcess?.({
            turnKey: panelProcessPlan.turnKey,
            anchorMessageIndex: actionMessageIndex ?? -1,
            anchorMessageId: typeof record.id === 'string' && record.id ? record.id : undefined,
            anchorTimestamp: typeof record.timestamp === 'number' ? record.timestamp : undefined,
          })
        },
      }
    }
    if (!inlineProcessPlan) return undefined
    return {
      label: inlineProcessExpanded ? t('hideProcess') : t('viewProcess'),
      title: inlineProcessPlan.label,
      expanded: inlineProcessExpanded,
      controlsId: processGroupBodyId(inlineProcessPlan.turnKey),
      onToggle: toggleInlineProcess,
    }
  }, [actionsConfig, actionMessageIndex, inlineProcessExpanded, inlineProcessPlan, message, panelProcessPlan, toggleInlineProcess])

  const parts = assistantContentParts(message, { hidePendingToolCalls, pendingToolCalls, toolResultsById, isStreaming })
  const inlineCardsEnabled = usePluginFeatureEnabled('inline-cards')
  const inlineCardOffsets = useMemo(() => {
    if (!inlineCardsEnabled) return null
    let runningOffset = 0
    const offsets = new Map<string, number>()
    for (const part of parts) {
      if (part.kind !== 'text') continue
      offsets.set(part.key, runningOffset)
      if (hasPotentialInlineCard(part.text)) {
        const parsed = parseSafeInlineCardReply(part.text, { streaming: isStreaming })
        for (const segment of parsed.segments) {
          if (segment.type === 'card') runningOffset += 1
        }
      }
    }
    return offsets
  }, [inlineCardsEnabled, isStreaming, parts])
  const inlineCardItemKey = inlineCardItemId(
    message as { id?: string; timestamp?: number },
    actionMessageIndex ?? 0,
  )
  const visibleParts = processPlan?.visiblePartKeys
    ? parts.filter((part) => processPlan.visiblePartKeys!.has(part.key))
    : parts
  const hasContentStack = Boolean(topProcessGroup) || visibleParts.length > 0
  const finalTexts = exportSessionId && showActionBar && (!message.stopReason || message.stopReason === 'stop') && !isPrivate(message)
    ? visibleParts.flatMap(part => part.kind === 'text' && !isPrivate(message.content[part.index]) ? [part.text] : [])
    : []

  const usage: Usage | undefined = message.usage
  const rootRef = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const bridge = rootRef.current as AssistantMessageBridgeElement | null
    if (!bridge) return
    bridge.message = message
    bridge.isStreaming = isStreaming
  }, [message, isStreaming])

  const hasUsageLine = Boolean(usage && !isStreaming)
  const hasTurnError = Boolean(message.stopReason === 'error' && message.errorMessage)
  const hasStoppedLabel = message.stopReason === 'aborted'
  const hasArtifacts = Boolean(renderReactActions && artifactPlan && actionsConfig)
  const hasActionBar = Boolean(renderReactActions && showActionBar && actionsConfig)
  const isPanelRowEmpty = Boolean(
    isPanelProcess
    && !hasContentStack
    && !hasUsageLine
    && !hasTurnError
    && !hasStoppedLabel
    && !hasArtifacts
    && !hasActionBar,
  )

  return (
    <InAssistantMessageContext.Provider value={true}>
      <AssistantStreamingContext.Provider value={surfaceStreaming || isStreaming}>
        <div
          className={cn(
            'qf-assistant-message',
            renderReactActions && 'group relative quickforge-assistant-message',
            (processPlan?.isProcessSourceEmpty || isPanelRowEmpty) && 'quickforge-process-source-empty',
          )}
          data-qf-react-actions={renderReactActions ? 'true' : undefined}
          data-qf-react-turn-error={renderReactActions || Boolean(message.stopReason === 'error' && message.errorMessage) ? 'true' : undefined}
          data-qf-react-goal-divider={actionsConfig ? 'true' : undefined}
          ref={rootRef}
        >
          {hasContentStack ? (
            <div className="flex flex-col gap-1.5 px-4">
              {topProcessGroup ? (
                <ProcessGroupView
                  scopeKey={resolvedScopeKey}
                  plan={topProcessGroup}
                />
              ) : null}
              {visibleParts.map((part) => {
                if (part.kind === 'text') {
                  if (inlineCardsEnabled && hasPotentialInlineCard(part.text)) {
                    const fallback = (
                      <MarkdownBlock
                        content={part.text}
                        finalized={!isStreaming}
                        processFinalSummary={processPlan?.finalSummaryPartKey === part.key}
                      />
                    )
                    return (
                      <Suspense key={part.key} fallback={fallback}>
                        <LazyInlineCardContent
                          content={part.text}
                          finalized={!isStreaming}
                          processFinalSummary={processPlan?.finalSummaryPartKey === part.key}
                          itemId={inlineCardItemKey}
                          messageTimestamp={(message as { timestamp?: number }).timestamp}
                          cardIndexOffset={inlineCardOffsets?.get(part.key) ?? 0}
                        />
                      </Suspense>
                    )
                  }
                  return (
                    <MarkdownBlock
                      key={part.key}
                      content={part.text}
                      finalized={!isStreaming}
                      processFinalSummary={processPlan?.finalSummaryPartKey === part.key}
                    />
                  )
                }
                if (part.kind === 'thinking') {
                  return <MemoThinkingBlock key={part.key} content={part.thinking} isStreaming={isStreaming} />
                }
                const tool = toolsByName
                  ? toolsByName.get(part.call.name)
                  : tools?.find((candidate) => candidate.name === part.call.name)
                const pending = pendingToolCalls?.has(part.call.id) ?? false
                const result = toolResultsById?.get(part.call.id)
                const aborted = message.stopReason === 'aborted' && !result
                return (
                  <ToolMessage
                    key={part.key}
                    tool={tool}
                    toolCall={part.call}
                    result={result}
                    pending={pending}
                    aborted={aborted}
                    isStreaming={isStreaming}
                  />
                )
              })}
            </div>
          ) : null}
          {usage && !isStreaming ? (
            onCostClick ? (
              <button
                type="button"
                className="qf-usage-line mt-2 cursor-pointer px-4 text-xs text-muted-foreground transition-colors hover:text-foreground"
                onClick={onCostClick}
              >
                {formatUsage(usage)}
              </button>
            ) : (
              <div className="qf-usage-line mt-2 px-4 text-xs text-muted-foreground">{formatUsage(usage)}</div>
            )
          ) : null}
          {message.stopReason === 'error' && message.errorMessage ? (
            <TurnErrorLine
              message={message as unknown as MessageWithUsage}
              rawError={message.errorMessage}
              terminal={isTerminalError}
              isStreaming={actionsStreaming}
              retrying={turnErrorRetrying}
              escalated={turnErrorEscalated}
              retryCount={turnErrorRetryCount}
              lastUserMessageIndex={lastUserMessageIndex}
              config={renderReactActions ? actionsConfig : null}
            />
          ) : null}
          {message.stopReason === 'aborted' ? (
            <span
              className="text-sm quickforge-message-stopped-label"
              data-quickforge-stopped-label={t('messageStoppedLabel')}
            >
              {t('messageStoppedLabel')}
            </span>
          ) : null}
          {renderReactActions && artifactPlan && actionsConfig ? (
            <AssistantArtifactCards
              scopeKey={processScopeKey ?? 'default'}
              plan={artifactPlan}
              rolledBack={artifactRolledBack}
              config={actionsConfig}
            />
          ) : null}
          {renderReactActions && showActionBar && actionsConfig ? (
            <MessageActionBar
              role="assistant"
              message={message as unknown as MessageWithUsage}
              messageIndex={actionMessageIndex!}
              isStreaming={actionsStreaming}
              config={actionsConfig}
              processToggle={actionBarProcessToggle}
              finalAnswer={exportSessionId && finalTexts.length ? { sessionId: exportSessionId, texts: finalTexts, question: exportQuestion } : undefined}
            />
          ) : null}
          {inlineProcessPlan ? (
            <ProcessGroupInlineView
              scopeKey={resolvedScopeKey}
              plan={inlineProcessPlan}
              expanded={inlineProcessExpanded}
            />
          ) : null}
          <GoalIterationDivider details={(message as { details?: unknown }).details} />
        </div>
      </AssistantStreamingContext.Provider>
    </InAssistantMessageContext.Provider>
  )
}, areAssistantMessagePropsEqual)
