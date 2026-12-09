import {
  subagentRunStore,
  type SubagentRunI18n,
  type SubagentRunPayload,
  type SubagentRunStore,
  type SubagentToolDisplayMode,
} from '@/lib/subagent-run-detail'
import type { ToolExecutionEvent } from '@/lib/tool-execution-events'
import { buildWorkflowRunView } from '@/lib/workflow-run-detail'
import { buildWorkflowSubagentRunPayload } from '@/lib/workflow-subagent-detail'

type WorkflowAgentRunEventPublisherOptions = {
  store?: SubagentRunStore
  t?: SubagentRunI18n
  getToolDisplayMode?: () => SubagentToolDisplayMode
}

const MAX_PREVIOUS_PAYLOADS = 120

function isTerminalStatus(status: SubagentRunPayload['status']): boolean {
  return status === 'done' || status === 'error'
}

function isWorkflowDetails(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && (value as { workflow?: unknown }).workflow === true)
}

export class WorkflowAgentRunEventPublisher {
  private readonly store: SubagentRunStore
  private readonly t: SubagentRunI18n
  private readonly getToolDisplayMode: () => SubagentToolDisplayMode
  private readonly previousByRunId = new Map<string, SubagentRunPayload>()
  private readonly toolNamesByToolCallId = new Map<string, string>()

  constructor(options: WorkflowAgentRunEventPublisherOptions = {}) {
    this.store = options.store ?? subagentRunStore
    this.t = options.t ?? ((key) => key)
    this.getToolDisplayMode = options.getToolDisplayMode ?? (() => 'concise')
  }

  handleToolStart(event: ToolExecutionEvent): SubagentRunPayload[] {
    const toolCallId = typeof event.toolCallId === 'string' ? event.toolCallId : ''
    if (!toolCallId || event.toolName !== 'run_workflow') return []
    this.toolNamesByToolCallId.set(toolCallId, event.toolName)
    return this.publishFromEvent(event, true, toolCallId)
  }

  handleToolUpdate(event: ToolExecutionEvent): SubagentRunPayload[] {
    const toolCallId = typeof event.toolCallId === 'string' ? event.toolCallId : ''
    if (!toolCallId) return []
    const details = event.partialResult?.details ?? event.result?.details
    const cachedToolName = this.toolNamesByToolCallId.get(toolCallId)
    const toolName = typeof event.toolName === 'string' && event.toolName
      ? event.toolName
      : cachedToolName
    if (toolName !== 'run_workflow' && !isWorkflowDetails(details)) return []
    this.toolNamesByToolCallId.set(toolCallId, 'run_workflow')
    return this.publishFromEvent(event, true, toolCallId)
  }

  handleToolEnd(event: ToolExecutionEvent): SubagentRunPayload[] {
    const toolCallId = typeof event.toolCallId === 'string' ? event.toolCallId : ''
    if (!toolCallId) return []
    const details = event.partialResult?.details ?? event.result?.details
    const cachedToolName = this.toolNamesByToolCallId.get(toolCallId)
    const toolName = typeof event.toolName === 'string' && event.toolName
      ? event.toolName
      : cachedToolName
    try {
      if (toolName !== 'run_workflow' && !isWorkflowDetails(details)) return []
      return this.publishFromEvent(event, false, toolCallId)
    } finally {
      this.toolNamesByToolCallId.delete(toolCallId)
    }
  }

  /** Clear caches on ServerAgent.dispose; published payloads stay in the store. */
  dispose(): void {
    this.previousByRunId.clear()
    this.toolNamesByToolCallId.clear()
  }

  private publishFromEvent(event: ToolExecutionEvent, isStreaming: boolean, toolCallId: string): SubagentRunPayload[] {
    const details = event.partialResult?.details ?? event.result?.details
    const view = buildWorkflowRunView({ details }, isStreaming)
    if (!view) return []
    const workflowRunId = view.runId || toolCallId
    const published: SubagentRunPayload[] = []
    for (const agent of view.agents) {
      const runId = `${workflowRunId}:agent:${agent.id}`
      const previous = this.store.get(runId) ?? this.previousByRunId.get(runId)
      const payload = buildWorkflowSubagentRunPayload(workflowRunId, agent, this.t, {
        toolDisplayMode: this.getToolDisplayMode(),
        previous,
      })
      const existing = this.store.get(payload.runId)
      if (existing && isTerminalStatus(existing.status) && !isTerminalStatus(payload.status)) continue
      this.store.publish(payload)
      this.remember(payload)
      published.push(payload)
    }
    return published
  }

  private remember(payload: SubagentRunPayload): void {
    this.previousByRunId.delete(payload.runId)
    this.previousByRunId.set(payload.runId, payload)
    while (this.previousByRunId.size > MAX_PREVIOUS_PAYLOADS) {
      const oldest = this.previousByRunId.keys().next().value
      if (oldest === undefined) break
      this.previousByRunId.delete(oldest)
    }
  }
}
