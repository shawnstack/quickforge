import { memo, useLayoutEffect, useRef } from 'react'
import type {
  AgentTool,
  AssistantMessage as AssistantMessageType,
  ToolResultMessage as ToolResultMessageType,
  Usage,
} from './ChatTypes'
import { t } from '@/lib/i18n'
import { MarkdownBlock } from './Markdown'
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
}

function areAssistantMessagePropsEqual(prev: AssistantMessageProps, next: AssistantMessageProps): boolean {
  if (
    prev.message !== next.message
    || prev.tools !== next.tools
    || prev.toolsByName !== next.toolsByName
    || prev.isStreaming !== next.isStreaming
    || prev.hidePendingToolCalls !== next.hidePendingToolCalls
    || prev.onCostClick !== next.onCostClick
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
}: AssistantMessageProps) {
  const surfaceStreaming = useAssistantStreaming()

  const parts = assistantContentParts(message, { hidePendingToolCalls, pendingToolCalls, toolResultsById })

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
        <div className="qf-assistant-message" ref={rootRef}>
          {parts.length > 0 ? (
            <div className="flex flex-col gap-1.5 px-4">
              {parts.map((part) => {
                if (part.kind === 'text') {
                  return <MarkdownBlock key={part.key} content={part.text} finalized={!isStreaming} />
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
            <div className="mx-4 mt-3 overflow-hidden rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
              <strong>{t('assistantErrorPrefix')}</strong> {message.errorMessage}
            </div>
          ) : null}
          {message.stopReason === 'aborted' ? (
            <span className="text-sm text-destructive italic">{t('assistantRequestAborted')}</span>
          ) : null}
        </div>
      </AssistantStreamingContext.Provider>
    </InAssistantMessageContext.Provider>
  )
}, areAssistantMessagePropsEqual)
