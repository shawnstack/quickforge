import { logger } from '../utils/logger.mjs'
import {
  ERROR_TEXT_LIMIT,
  MAX_LOG_ENTRIES,
  PROGRESS_THROTTLE_MS,
  formatDuration,
  isPlainObject,
  truncateText,
} from './validation.mjs'

/**
 * Pick the Inspector-facing fields out of a subagent run's details.
 *
 * Messages and tools are passed through untouched: the workflow card opens the
 * same Inspector as a direct `run_subagent`, so a step must show the same full
 * history instead of a windowed subset with a "trace was trimmed" notice. The
 * only bound left is structural — a running frame carries the traces of the
 * agents that are still running (at most `concurrency` of them), and terminal
 * frames carry every trace once.
 */
export function subagentRunDetails(details) {
  if (!isPlainObject(details)) return null
  return {
    subagent: details.subagent,
    label: details.label,
    sessionId: details.sessionId,
    parentSessionId: details.parentSessionId,
    toolCalls: details.toolCalls,
    allowedTools: details.allowedTools,
    model: details.model,
    thinkingLevel: details.thinkingLevel,
    source: details.source,
    lifecycle: details.lifecycle,
    profilePath: details.profilePath,
    capabilityPolicy: details.capabilityPolicy,
    durationMs: details.durationMs,
    pendingToolCalls: details.pendingToolCalls,
    messages: Array.isArray(details.messages) ? details.messages : [],
    tools: Array.isArray(details.tools) ? details.tools : [],
  }
}

export function createWorkflowState() {
  return {
    status: 'running',
    phases: [],
    phaseNames: new Set(),
    agents: [],
    tools: [],
    logs: [],
    nextSeq: 0,
    resultJson: '',
    error: null,
    timedOut: false,
    aborted: false,
  }
}

export function ensureWorkflowPhase(state, title) {
  if (!title || state.phaseNames.has(title)) return
  state.phaseNames.add(title)
  state.phases.push({ title, startedAt: Date.now() })
}

export function appendWorkflowLog(state, message, level = 'info', phase = '') {
  const text = truncateText(message, ERROR_TEXT_LIMIT)
  if (!text) return
  state.logs.push({ at: Date.now(), phase, message: text, level })
  if (state.logs.length > MAX_LOG_ENTRIES) state.logs.splice(0, state.logs.length - MAX_LOG_ENTRIES)
}

function agentRecordPayload(record, includeTrace) {
  const resultText = record.resultText || ''
  return {
    id: record.id,
    seq: record.seq,
    label: record.label,
    profile: record.profile,
    phase: record.phase,
    status: record.status,
    startedAt: record.startedAt,
    durationMs: record.durationMs,
    toolCalls: record.toolCalls,
    ...(record.schemaValidated ? { schemaValidated: true } : {}),
    ...(record.subagentRun
      ? includeTrace ? { subagentRun: record.subagentRun } : { subagentRunDeferred: true }
      : {}),
    promptPreview: record.promptPreview,
    ...(record.context ? { context: record.context } : {}),
    ...(record.expectedOutput ? { expectedOutput: record.expectedOutput } : {}),
    resultPreview: resultText,
    ...(record.error ? { error: truncateText(record.error, ERROR_TEXT_LIMIT) } : {}),
  }
}

function toolRecordPayload(record) {
  const resultText = record.resultText || ''
  return {
    id: record.id,
    seq: record.seq,
    name: record.name,
    label: record.label,
    phase: record.phase,
    status: record.status,
    startedAt: record.startedAt,
    durationMs: record.durationMs,
    args: record.args,
    resultPreview: resultText,
    ...(record.error ? { error: truncateText(record.error, ERROR_TEXT_LIMIT) } : {}),
  }
}

export function buildWorkflowDetails({ runId, startedAt, options, effectiveConcurrency, state }, status = state.status) {
  const durationMs = Math.max(0, Date.now() - startedAt)
  const streaming = status === 'running'
  return {
    workflow: true,
    runId,
    status,
    startedAt,
    durationMs,
    maxAgents: options.maxAgents,
    maxTools: options.maxTools,
    concurrency: effectiveConcurrency,
    maxRuntimeMs: options.maxRuntimeMs,
    agentCount: state.agents.length,
    failedAgentCount: state.agents.filter((agent) => agent.status === 'error' || agent.status === 'aborted').length,
    toolCount: state.tools.length,
    failedToolCount: state.tools.filter((tool) => tool.status === 'error' || tool.status === 'aborted').length,
    phases: state.phases.map((phase) => ({ title: phase.title, startedAt: phase.startedAt })),
    agents: state.agents.map((agent) => agentRecordPayload(agent, !streaming || agent.status === 'running' || agent.status === 'queued')),
    tools: state.tools.map(toolRecordPayload),
    logs: state.logs.slice(),
    ...(state.resultJson ? { resultPreview: state.resultJson } : {}),
    ...(state.error ? { error: state.error } : {}),
    ...(state.timedOut ? { timedOut: true } : {}),
    ...(state.aborted ? { aborted: true } : {}),
  }
}

export function buildFailureSummaryMessage(message, state) {
  const completed = [
    ...state.agents
      .filter((agent) => agent.status === 'done' && agent.resultText)
      .map((agent) => `- agent ${agent.label}: ${truncateText(agent.resultText.replace(/\s+/g, ' '), 300)}`),
    ...state.tools
      .filter((tool) => tool.status === 'done' && tool.resultText)
      .map((tool) => `- tool ${tool.name}${tool.label && tool.label !== tool.name ? ` (${tool.label})` : ''}: ${truncateText(tool.resultText.replace(/\s+/g, ' '), 300)}`),
  ].slice(0, 8)
  return completed.length > 0
    ? `${message}\nCompleted steps before failure:\n${completed.join('\n')}`
    : message
}

export function buildCompletionContent({ startedAt, state }) {
  const failedLabels = [
    ...state.agents
      .filter((agent) => agent.status === 'error' || agent.status === 'aborted')
      .map((agent) => agent.label),
    ...state.tools
      .filter((tool) => tool.status === 'error' || tool.status === 'aborted')
      .map((tool) => tool.name),
  ]
  const lines = [
    `Workflow completed · ${state.agents.length} agent(s) · ${state.tools.length} tool call(s) · ${state.phases.length} phase(s) · ${formatDuration(Date.now() - startedAt)}.`,
    failedLabels.length > 0
      ? `Steps that did not complete successfully: ${failedLabels.join(', ')}.`
      : null,
    '',
    '<workflow_result>',
    state.resultJson,
    '</workflow_result>',
  ].filter((line) => line !== null)
  return lines.join('\n')
}

export function createProgressEmitter({ onUpdate, buildDetails, sessionId, runId, isSettled }) {
  let progressTimer = null
  let progressPending = false
  let lastProgressAt = 0

  function clear() {
    if (progressTimer) {
      clearTimeout(progressTimer)
      progressTimer = null
    }
  }

  function emit(force = false) {
    if (!onUpdate || isSettled()) return
    const elapsed = Date.now() - lastProgressAt
    if (!force && elapsed < PROGRESS_THROTTLE_MS) {
      progressPending = true
      if (!progressTimer) {
        progressTimer = setTimeout(() => {
          progressTimer = null
          if (progressPending) {
            progressPending = false
            emit(true)
          }
        }, PROGRESS_THROTTLE_MS - elapsed)
        progressTimer.unref?.()
      }
      return
    }
    clear()
    progressPending = false
    lastProgressAt = Date.now()
    try {
      onUpdate({ content: [], details: buildDetails() })
    } catch (error) {
      logger.warn(`Failed to emit workflow progress for ${runId}:`, error, { sessionId, runId })
    }
  }

  return { emit, clear }
}
