import { memo, useLayoutEffect, useMemo, useRef } from 'react'
import type {
  AgentTool,
  AssistantMessage as AssistantMessageType,
  ToolResultMessage as ToolResultMessageType,
  Usage,
} from './ChatTypes'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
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
  actionsStreaming?: boolean
  isTerminalError?: boolean
  turnErrorRetrying?: boolean
  turnErrorEscalated?: boolean
  turnErrorRetryCount?: number
  lastUserMessageIndex?: number
  artifactPlan?: TurnArtifactCardPlan
  artifactRolledBack?: boolean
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
  const canAttachProcessToActionBar = Boolean(
    processPlan?.processGroup?.placement === 'action-bar'
    && renderReactActions
    && showActionBar
    && actionsConfig,
  )
  const topProcessGroup = canAttachProcessToActionBar ? null : processPlan?.processGroup ?? null
  const inlineProcessPlan = canAttachProcessToActionBar ? processPlan?.processGroup ?? null : null
  const { expanded: inlineProcessExpanded, toggle: toggleInlineProcess } = useProcessGroupExpanded(
    resolvedScopeKey,
    inlineProcessPlan,
  )
  const actionBarProcessToggle = useMemo(() => {
    if (!inlineProcessPlan) return undefined
    return {
      label: inlineProcessExpanded ? t('hideProcess') : t('viewProcess'),
      title: inlineProcessPlan.label,
      expanded: inlineProcessExpanded,
      controlsId: processGroupBodyId(inlineProcessPlan.turnKey),
      onToggle: toggleInlineProcess,
    }
  }, [inlineProcessExpanded, inlineProcessPlan, toggleInlineProcess])

  const parts = assistantContentParts(message, { hidePendingToolCalls, pendingToolCalls, toolResultsById })
  const visibleParts = processPlan?.visiblePartKeys
    ? parts.filter((part) => processPlan.visiblePartKeys!.has(part.key))
    : parts
  const hasContentStack = Boolean(topProcessGroup) || visibleParts.length > 0

  const usage: Usage | undefined = message.usage
  const rootRef = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const bridge = rootRef.current as AssistantMessageBridgeElement | null
    if (!bridge) return
    bridge.message = message
    bridge.isStreaming = isStreaming
  }, [message, isStreaming])

  return (
    <InAssistantMessageContext.Provider value={true}>
      <AssistantStreamingContext.Provider value={surfaceStreaming || isStreaming}>
        <div
          className={cn(
            'qf-assistant-message',
            renderReactActions && 'group relative quickforge-assistant-message',
            processPlan?.isProcessSourceEmpty && 'quickforge-process-source-empty',
          )}
          data-qf-react-actions={renderReactActions ? 'true' : undefined}
          data-qf-react-turn-error={renderReactActions ? 'true' : undefined}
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
            renderReactActions && actionsConfig ? (
              <TurnErrorLine
                message={message as unknown as MessageWithUsage}
                rawError={message.errorMessage}
                terminal={isTerminalError}
                isStreaming={actionsStreaming}
                retrying={turnErrorRetrying}
                escalated={turnErrorEscalated}
                retryCount={turnErrorRetryCount}
                lastUserMessageIndex={lastUserMessageIndex}
                config={actionsConfig}
              />
            ) : (
              <div className="mx-4 mt-3 overflow-hidden rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
                <strong>{t('assistantErrorPrefix')}</strong> {message.errorMessage}
              </div>
            )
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
