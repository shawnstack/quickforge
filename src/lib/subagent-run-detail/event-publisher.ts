import { toolStartEventWithPartialResult, type ToolExecutionEvent } from '@/lib/tool-execution-events'
import { isRecord } from './guards'
import { subagentRunPayloadFromToolEvent } from './payload'
import { subagentRunStore, type SubagentRunStore } from './store'
import { type SubagentRunI18n, type SubagentRunPayload, type SubagentToolDisplayMode } from './types'

type SubagentRunEventPublisherOptions = {
  store?: SubagentRunStore
  t?: SubagentRunI18n
  getToolDisplayMode?: () => SubagentToolDisplayMode
}

export class SubagentRunEventPublisher {
  private readonly store: SubagentRunStore
  private readonly t: SubagentRunI18n
  private readonly getToolDisplayMode: () => SubagentToolDisplayMode
  private readonly argsByToolCallId = new Map<string, Record<string, unknown>>()
  private readonly toolNamesByToolCallId = new Map<string, string>()

  constructor(options: SubagentRunEventPublisherOptions = {}) {
    this.store = options.store ?? subagentRunStore
    this.t = options.t ?? ((key) => key)
    this.getToolDisplayMode = options.getToolDisplayMode ?? (() => 'concise')
  }

  /** tool_execution_start：缓存 args/toolName 后按规范化事件发布 running 载荷。 */
  handleToolStart(event: ToolExecutionEvent): SubagentRunPayload | undefined {
    const toolCallId = typeof event.toolCallId === 'string' ? event.toolCallId : ''
    if (!toolCallId || event.toolName !== 'run_subagent') return undefined
    const args = isRecord(event.args) ? event.args as Record<string, unknown> : undefined
    if (!args) return undefined
    this.argsByToolCallId.set(toolCallId, args)
    this.toolNamesByToolCallId.set(toolCallId, event.toolName)
    return this.publish(toolStartEventWithPartialResult(event), true, undefined, toolCallId)
  }

  /** tool_execution_update：事件缺 args/toolName 时从缓存回填，发布 running 载荷。 */
  handleToolUpdate(event: ToolExecutionEvent): SubagentRunPayload | undefined {
    const toolCallId = typeof event.toolCallId === 'string' ? event.toolCallId : ''
    if (!toolCallId) return undefined
    const eventArgs = isRecord(event.args) ? event.args as Record<string, unknown> : undefined
    const args = eventArgs ?? this.argsByToolCallId.get(toolCallId)
    const toolName = typeof event.toolName === 'string' && event.toolName
      ? event.toolName
      : this.toolNamesByToolCallId.get(toolCallId)
    if (!args || toolName !== 'run_subagent') return undefined
    if (eventArgs) this.argsByToolCallId.set(toolCallId, eventArgs)
    this.toolNamesByToolCallId.set(toolCallId, toolName)
    const effectiveEvent = toolName !== event.toolName ? { ...event, toolName } : event
    return this.publish(effectiveEvent, true, args, toolCallId)
  }

  /** tool_execution_end：发布终态后清理该 toolCallId 的缓存。 */
  handleToolEnd(event: ToolExecutionEvent): SubagentRunPayload | undefined {
    const toolCallId = typeof event.toolCallId === 'string' ? event.toolCallId : ''
    if (!toolCallId) return undefined
    const eventArgs = isRecord(event.args) ? event.args as Record<string, unknown> : undefined
    const args = eventArgs ?? this.argsByToolCallId.get(toolCallId)
    const toolName = typeof event.toolName === 'string' && event.toolName
      ? event.toolName
      : this.toolNamesByToolCallId.get(toolCallId)
    try {
      if (!args || toolName !== 'run_subagent') return undefined
      const effectiveEvent = toolName !== event.toolName ? { ...event, toolName } : event
      return this.publish(effectiveEvent, false, args, toolCallId)
    } finally {
      this.argsByToolCallId.delete(toolCallId)
      this.toolNamesByToolCallId.delete(toolCallId)
    }
  }

  /** 清空按 toolCallId 的 args/toolName 缓存；在 ServerAgent.dispose 时调用。 */
  dispose(): void {
    this.argsByToolCallId.clear()
    this.toolNamesByToolCallId.clear()
  }

  private publish(
    event: ToolExecutionEvent,
    isStreaming: boolean,
    cachedArgs: Record<string, unknown> | undefined,
    toolCallId: string,
  ): SubagentRunPayload | undefined {
    const previousPayload = this.store.get(toolCallId)
    const payload = subagentRunPayloadFromToolEvent(
      event,
      isStreaming,
      cachedArgs,
      this.getToolDisplayMode(),
      this.t,
      previousPayload,
    )
    if (payload) this.store.publish(payload)
    return payload
  }
}
