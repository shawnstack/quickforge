import type { SubagentRunPayload } from '@/lib/subagent-run-detail'
import type { WorkflowRunPayload } from '@/lib/workflow-run-payload'
import type { BotProcessTabPayload } from '@/lib/bot-process-turn'

export type PersistedGoalTabPayload = {
  sessionId: string
  goalId: string
  view: 'progress' | 'edit'
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export function normalizePersistedGoal(value: unknown, expectedSessionId?: string): PersistedGoalTabPayload | undefined {
  if (!isPlainRecord(value)) return undefined
  const sessionId = typeof value.sessionId === 'string' && value.sessionId.trim() ? value.sessionId.trim() : ''
  const goalId = typeof value.goalId === 'string' && value.goalId.trim() ? value.goalId.trim() : ''
  if (!sessionId || !goalId) return undefined
  if (expectedSessionId && sessionId !== expectedSessionId) return undefined
  const view = value.view === 'edit' ? 'edit' : 'progress'
  return { sessionId, goalId, view }
}

export function normalizePersistedBotProcess(value: unknown): BotProcessTabPayload | undefined {
  if (!isPlainRecord(value)) return undefined
  const turnKey = typeof value.turnKey === 'string' && value.turnKey.trim() ? value.turnKey.trim() : ''
  const anchorMessageIndex = typeof value.anchorMessageIndex === 'number' && Number.isInteger(value.anchorMessageIndex) && value.anchorMessageIndex >= 0
    ? value.anchorMessageIndex
    : -1
  if (!turnKey || anchorMessageIndex < 0) return undefined
  const turnNumber = typeof value.turnNumber === 'number' && Number.isInteger(value.turnNumber) && value.turnNumber >= 1
    ? value.turnNumber
    : 1
  return {
    turnKey,
    anchorMessageIndex,
    ...(typeof value.anchorMessageId === 'string' && value.anchorMessageId.trim() ? { anchorMessageId: value.anchorMessageId.trim() } : {}),
    ...(typeof value.anchorTimestamp === 'number' && Number.isFinite(value.anchorTimestamp) ? { anchorTimestamp: value.anchorTimestamp } : {}),
    turnNumber,
  }
}

export function normalizePersistedSubagentRun(value: unknown): SubagentRunPayload | undefined {
  if (!isPlainRecord(value)) return undefined
  const runId = typeof value.runId === 'string' && value.runId.trim() ? value.runId.trim() : ''
  if (!runId) return undefined
  const status = value.status === 'running' || value.status === 'done' || value.status === 'error' || value.status === 'called'
    ? value.status
    : 'done'
  return {
    ...(value as SubagentRunPayload),
    runId,
    name: typeof value.name === 'string' ? value.name : '',
    label: typeof value.label === 'string' ? value.label : '',
    task: typeof value.task === 'string' ? value.task : '',
    context: typeof value.context === 'string' ? value.context : '',
    expectedOutput: typeof value.expectedOutput === 'string' ? value.expectedOutput : '',
    status,
    statusLabel: typeof value.statusLabel === 'string' ? value.statusLabel : '',
    allowedTools: Array.isArray(value.allowedTools) ? value.allowedTools.filter((item): item is string => typeof item === 'string') : [],
    traceMessages: Array.isArray(value.traceMessages) ? value.traceMessages : [],
    tools: Array.isArray(value.tools) ? value.tools : [],
    pendingToolCalls: Array.isArray(value.pendingToolCalls) ? value.pendingToolCalls.filter((item): item is string => typeof item === 'string') : [],
    input: typeof value.input === 'string' ? value.input : '',
    details: typeof value.details === 'string' ? value.details : '',
    output: typeof value.output === 'string' ? value.output : '',
    errorMessage: typeof value.errorMessage === 'string' ? value.errorMessage : '',
    detailed: value.detailed === true,
    fingerprint: typeof value.fingerprint === 'string' ? value.fingerprint : runId,
  }
}

export function normalizePersistedWorkflowRun(value: unknown): WorkflowRunPayload | undefined {
  if (!isPlainRecord(value)) return undefined
  const runId = typeof value.runId === 'string' && value.runId.trim() ? value.runId.trim() : ''
  if (!runId || !isPlainRecord(value.view)) return undefined
  const rawView = value.view
  const status = rawView.status === 'running' || rawView.status === 'done' || rawView.status === 'error' || rawView.status === 'aborted'
    ? rawView.status
    : 'done'
  return {
    runId,
    view: {
      ...(rawView as WorkflowRunPayload['view']),
      runId: typeof rawView.runId === 'string' && rawView.runId ? rawView.runId : runId,
      status,
      phases: Array.isArray(rawView.phases) ? rawView.phases : [],
      agents: Array.isArray(rawView.agents) ? rawView.agents : [],
      tools: Array.isArray(rawView.tools) ? rawView.tools : [],
      logs: Array.isArray(rawView.logs) ? rawView.logs : [],
      resultPreview: typeof rawView.resultPreview === 'string' ? rawView.resultPreview : '',
      error: typeof rawView.error === 'string' ? rawView.error : '',
    },
    script: typeof value.script === 'string' ? value.script : '',
    detailed: value.detailed === true,
    fingerprint: typeof value.fingerprint === 'string' ? value.fingerprint : runId,
  }
}
