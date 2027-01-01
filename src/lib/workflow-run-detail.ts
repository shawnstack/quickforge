import type { AppTextKey } from '@/lib/i18n'
import type {
  WorkflowAgentStatus,
  WorkflowAgentView,
  WorkflowLogView,
  WorkflowPhaseView,
  WorkflowResultLike,
  WorkflowRunStatus,
  WorkflowRunView,
  WorkflowToolView,
} from './workflow-run-types'

export type {
  WorkflowAgentStatus,
  WorkflowAgentView,
  WorkflowLogView,
  WorkflowPhaseStep,
  WorkflowPhaseView,
  WorkflowResultLike,
  WorkflowRunStatus,
  WorkflowRunView,
  WorkflowToolView,
} from './workflow-run-types'

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function number(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function normalizeAgent(value: unknown, index: number): WorkflowAgentView | null {
  if (!isRecord(value)) return null
  const status = text(value.status)
  const normalizedStatus: WorkflowAgentStatus = status === 'done' || status === 'running' || status === 'error' || status === 'aborted'
    ? status
    : 'queued'
  return {
    id: text(value.id, `agent-${index + 1}`),
    seq: Math.max(0, number(value.seq)),
    label: text(value.label, text(value.profile, `Agent ${index + 1}`)),
    profile: text(value.profile),
    phase: text(value.phase),
    status: normalizedStatus,
    ...(typeof value.startedAt === 'number' && Number.isFinite(value.startedAt)
      ? { startedAt: value.startedAt }
      : {}),
    durationMs: Math.max(0, number(value.durationMs)),
    toolCalls: Math.max(0, number(value.toolCalls)),
    schemaValidated: value.schemaValidated === true,
    promptPreview: text(value.promptPreview),
    context: text(value.context),
    expectedOutput: text(value.expectedOutput),
    resultPreview: text(value.resultPreview),
    error: text(value.error),
    ...(isRecord(value.subagentRun) ? { subagentRun: value.subagentRun } : {}),
    subagentRunDeferred: value.subagentRunDeferred === true,
  }
}

function normalizeTool(value: unknown, index: number): WorkflowToolView | null {
  if (!isRecord(value)) return null
  const status = text(value.status)
  const normalizedStatus: WorkflowAgentStatus = status === 'done' || status === 'running' || status === 'error' || status === 'aborted'
    ? status
    : 'queued'
  return {
    id: text(value.id, `tool-${index + 1}`),
    seq: Math.max(0, number(value.seq)),
    name: text(value.name, 'tool'),
    label: text(value.label, text(value.name, `Tool ${index + 1}`)),
    phase: text(value.phase),
    status: normalizedStatus,
    ...(typeof value.startedAt === 'number' && Number.isFinite(value.startedAt)
      ? { startedAt: value.startedAt }
      : {}),
    durationMs: Math.max(0, number(value.durationMs)),
    ...(isRecord(value.args) ? { args: value.args } : {}),
    resultPreview: text(value.resultPreview),
    error: text(value.error),
  }
}

function normalizeLog(value: unknown): WorkflowLogView | null {
  if (!isRecord(value)) return null
  const message = text(value.message)
  if (!message) return null
  return {
    at: number(value.at),
    phase: text(value.phase),
    message,
    level: value.level === 'error' ? 'error' : 'info',
  }
}

/** Hydrate the renderer view from a tool result details payload. */
export function buildWorkflowRunView(result: WorkflowResultLike | undefined, isStreaming?: boolean): WorkflowRunView | null {
  const details = isRecord(result?.details) ? result.details : null
  if (!details || details.workflow !== true) return null

  const rawAgents = Array.isArray(details.agents) ? details.agents : []
  const agents = rawAgents
    .map((agent, index) => normalizeAgent(agent, index))
    .filter((agent): agent is WorkflowAgentView => agent !== null)

  const rawTools = Array.isArray(details.tools) ? details.tools : []
  const tools = rawTools
    .map((tool, index) => normalizeTool(tool, index))
    .filter((tool): tool is WorkflowToolView => tool !== null)

  const rawLogs = Array.isArray(details.logs) ? details.logs : []
  const logs = rawLogs
    .map((log) => normalizeLog(log))
    .filter((log): log is WorkflowLogView => log !== null)

  const phaseOrder: string[] = []
  const phaseStartedAt = new Map<string, number | undefined>()
  const ensurePhase = (title: string, startedAt?: number) => {
    if (!phaseOrder.includes(title)) {
      phaseOrder.push(title)
      phaseStartedAt.set(title, startedAt)
    } else if (startedAt !== undefined && phaseStartedAt.get(title) === undefined) {
      phaseStartedAt.set(title, startedAt)
    }
  }

  const rawPhases = Array.isArray(details.phases) ? details.phases : []
  for (const phase of rawPhases) {
    if (!isRecord(phase)) continue
    ensurePhase(text(phase.title), typeof phase.startedAt === 'number' ? phase.startedAt : undefined)
  }
  for (const agent of agents) ensurePhase(agent.phase)
  for (const tool of tools) ensurePhase(tool.phase)
  for (const log of logs) ensurePhase(log.phase)

  const phases: WorkflowPhaseView[] = phaseOrder.map((title) => ({
    title,
    ...(phaseStartedAt.get(title) !== undefined ? { startedAt: phaseStartedAt.get(title) } : {}),
    agents: agents.filter((agent) => agent.phase === title),
    tools: tools.filter((tool) => tool.phase === title),
    logs: logs.filter((log) => log.phase === title),
  }))

  const rawStatus = text(details.status)
  const aborted = details.aborted === true || rawStatus === 'aborted'
  const timedOut = details.timedOut === true
  const failedAgentCount = agents.filter((agent) => agent.status === 'error' || agent.status === 'aborted').length
  let status: WorkflowRunStatus
  if (aborted) status = 'aborted'
  else if (timedOut || rawStatus === 'error' || result?.isError === true) status = 'error'
  else if (rawStatus === 'done') status = 'done'
  else if (rawStatus === 'running') status = 'running'
  else status = isStreaming ? 'running' : result ? 'done' : 'running'

  return {
    runId: text(details.runId),
    status,
    durationMs: Math.max(0, number(details.durationMs)),
    ...(typeof details.startedAt === 'number' && Number.isFinite(details.startedAt)
      ? { runStartedAt: details.startedAt }
      : {}),
    maxAgents: Math.max(0, number(details.maxAgents)),
    maxTools: Math.max(0, number(details.maxTools)),
    concurrency: Math.max(0, number(details.concurrency)),
    maxRuntimeMs: Math.max(0, number(details.maxRuntimeMs)),
    resultPreview: text(details.resultPreview),
    error: text(details.error),
    phases,
    agents,
    tools,
    logs,
    agentCount: agents.length,
    completedAgentCount: agents.filter((agent) => agent.status === 'done').length,
    failedAgentCount,
    runningAgentCount: agents.filter((agent) => agent.status === 'running' || agent.status === 'queued').length,
    toolCount: tools.length,
    failedToolCount: tools.filter((tool) => tool.status === 'error' || tool.status === 'aborted').length,
    timedOut,
    aborted,
  }
}

export function workflowStatusLabelKey(status: WorkflowRunStatus): AppTextKey {
  if (status === 'done') return 'workflowCompleted'
  if (status === 'error') return 'workflowFailed'
  if (status === 'aborted') return 'workflowAborted'
  return 'workflowRunning'
}

export type WorkflowTranslate = (key: AppTextKey, params?: Record<string, string | number>) => string

/**
 * 摘要里的计数片段：只有真实存在的步骤才出现。
 * 没有调用 `agent()` 的工作流不再显示「0 个智能体」，工具数同理。
 */
export function workflowCountParts(view: WorkflowRunView, translate: WorkflowTranslate): string[] {
  const parts: string[] = []
  if (view.agentCount > 0) {
    parts.push(translate(view.agentCount === 1 ? 'workflowAgentCountOne' : 'workflowAgentCountMany', { count: view.agentCount }))
  }
  if (view.toolCount > 0) {
    parts.push(translate(view.toolCount === 1 ? 'workflowToolCountOne' : 'workflowToolCountMany', { count: view.toolCount }))
  }
  return parts
}

/** 摘要卡与 Inspector 概览条共用的一行摘要：状态 + 计数片段，空计数整段省略。 */
export function workflowSummaryText(view: WorkflowRunView, translate: WorkflowTranslate): string {
  return [translate(workflowStatusLabelKey(view.status)), ...workflowCountParts(view, translate)].join(' · ')
}

/** Running/queued agent and tool labels in submission order. */
export function workflowActiveStepLabels(view: WorkflowRunView): string[] {
  return [...view.agents, ...view.tools]
    .filter((step) => step.status === 'running' || step.status === 'queued')
    .sort((left, right) => left.seq - right.seq)
    .map((step) => step.label)
}

/** Last phase that still has a running step, else the last phase. */
export function workflowCurrentPhase(view: WorkflowRunView): string {
  for (let index = view.phases.length - 1; index >= 0; index -= 1) {
    const phase = view.phases[index]
    if (phase.agents.some((agent) => agent.status === 'running') || phase.tools.some((tool) => tool.status === 'running')) {
      return phase.title
    }
  }
  return view.phases[view.phases.length - 1]?.title ?? ''
}

export {
  workflowPhaseBlocks,
  workflowPhaseSpan,
  workflowPhaseSteps,
  workflowProgressCounts,
  workflowTimeline,
  type WorkflowAgentBlock,
  type WorkflowParallelBlock,
  type WorkflowPhaseBlock,
  type WorkflowPhaseSpan,
  type WorkflowProgressCounts,
  type WorkflowTimeline,
  type WorkflowTimelineEntry,
  type WorkflowToolsBlock,
} from './workflow-run-timeline'
