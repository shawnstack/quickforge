import { randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { runWorkflowSubagent } from './agent-subagent-runner.mjs'
import { createWorkflowToolset, runWorkflowTool } from './agent-workflow-tools.mjs'
import { hasFullAccess } from './agent-access-mode.mjs'
import { logger } from './utils/logger.mjs'
import {
  formatDuration,
  normalizeAgentRequest,
  normalizeToolRequest,
  parseStructuredAgentResult,
  stringifyResult,
  validateAgainstSchema,
  validateWorkflowParams,
} from './workflow/validation.mjs'
import {
  appendWorkflowLog,
  buildCompletionContent,
  buildFailureSummaryMessage,
  buildWorkflowDetails,
  createProgressEmitter,
  createWorkflowState,
  ensureWorkflowPhase,
  subagentRunDetails,
} from './workflow/trace-summary.mjs'

export {
  WORKFLOW_DEFAULT_MAX_AGENTS,
  WORKFLOW_MAX_AGENTS_LIMIT,
  WORKFLOW_DEFAULT_MAX_TOOLS,
  WORKFLOW_MAX_TOOLS_LIMIT,
  WORKFLOW_DEFAULT_CONCURRENCY,
  WORKFLOW_CONCURRENCY_LIMIT,
  WORKFLOW_DEFAULT_MAX_RUNTIME_MS,
  WORKFLOW_MAX_RUNTIME_MS,
  WORKFLOW_MIN_RUNTIME_MS,
  parseStructuredAgentResult,
} from './workflow/validation.mjs'

/**
 * Run one workflow script to completion.
 *
 * `dependencies.runAgent` is injectable for tests; production uses the normal
 * subagent lifecycle. The injected function has the same contract as
 * runWorkflowSubagent: (parentSession, toolCallId, params, signal, onUpdate).
 */
export async function runWorkflow(parentSession, toolCallId, params, parentSignal, onUpdate, dependencies = {}) {
  if (!parentSession?.projectContext?.workspaceRoot) throw new Error('Workflows require an active workspace.')
  if (!parentSession.model) throw new Error('No active model is configured for the parent session.')

  const { script, options, workflowArgs } = validateWorkflowParams(params)
  const effectiveConcurrency = hasFullAccess(parentSession) ? options.concurrency : 1

  const runAgent = dependencies.runAgent || runWorkflowSubagent
  const runTool = dependencies.runTool || runWorkflowTool
  const createToolset = dependencies.createToolset || createWorkflowToolset
  const runId = typeof toolCallId === 'string' && toolCallId ? toolCallId : `workflow-${randomUUID()}`
  const startedAt = Date.now()
  const controller = new AbortController()
  const state = createWorkflowState()

  let currentPhase = ''
  let worker = null
  let deadlineTimer = null
  let settled = false
  let resolveWorkflow = null
  let rejectWorkflow = null
  const completion = new Promise((resolve, reject) => {
    resolveWorkflow = resolve
    rejectWorkflow = reject
  })
  void completion.catch(() => {})
  const queue = []
  const inFlight = new Set()
  let stopping = false
  let toolsetPromise = null

  function ensurePhase(title) {
    ensureWorkflowPhase(state, title)
  }

  function appendLog(message, level = 'info', phase = currentPhase) {
    appendWorkflowLog(state, message, level, phase)
  }

  function buildDetails(status = state.status) {
    return buildWorkflowDetails({ runId, startedAt, options, effectiveConcurrency, state }, status)
  }

  const progressEmitter = createProgressEmitter({
    onUpdate,
    buildDetails,
    sessionId: parentSession.sessionId,
    runId,
    isSettled: () => settled,
  })

  function emitProgress(force = false) {
    if (!stopping) progressEmitter.emit(force)
  }

  function stopWorker() {
    if (!worker) return
    const current = worker
    worker = null
    current.removeAllListeners()
    current.terminate().catch(() => {})
  }

  function clearTimers() {
    if (deadlineTimer) {
      clearTimeout(deadlineTimer)
      deadlineTimer = null
    }
    progressEmitter.clear()
  }

  function cleanupParentListener() {
    parentSignal?.removeEventListener?.('abort', onParentAbort)
  }

  function abortQueuedSteps() {
    while (queue.length > 0) {
      const job = queue.shift()
      const kind = job.kind === 'tool' ? 'tool call' : 'agent'
      job.record.status = 'aborted'
      job.record.error = `Workflow stopped before this ${kind} started.`
      job.resolve({ ok: false, aborted: true, error: job.record.error })
    }
  }

  function markRunningStepsStopped(message) {
    for (const record of [...state.agents, ...state.tools]) {
      if (record.status !== 'running' && record.status !== 'queued') continue
      record.status = 'aborted'
      record.error = message
      if (record.startedAt) record.durationMs = Math.max(0, Date.now() - record.startedAt)
    }
  }

  /** Freeze scheduling first; give cancelled steps a bounded chance to return their terminal evidence. */
  async function finishWorkflow(status, message, timedOut, aborted) {
    if (stopping || settled) return
    stopping = true
    state.status = status
    state.error = message
    state.timedOut = timedOut
    state.aborted = aborted
    clearTimers()
    cleanupParentListener()
    stopWorker()
    controller.abort()
    abortQueuedSteps()
    markRunningStepsStopped(status === 'done' ? 'Workflow completed before this step settled.' : 'Workflow stopped while this step was running.')
    if (inFlight.size) {
      let timer
      await Promise.race([
        Promise.allSettled(inFlight),
        new Promise((resolve) => { timer = setTimeout(resolve, 250) }),
      ])
      clearTimeout(timer)
    }
    progressEmitter.emit(true)
    settled = true
    const details = buildDetails(status)
    if (status === 'done') {
      resolveWorkflow({ content: buildCompletionContent({ startedAt, state }), details })
      return
    }
    const error = new Error(buildFailureSummaryMessage(message, state))
    error.errorCode = aborted ? 'WORKFLOW_ABORTED' : timedOut ? 'WORKFLOW_TIMEOUT' : 'WORKFLOW_FAILED'
    error.quickforgeWorkflowDetails = details
    rejectWorkflow(error)
  }

  function failWorkflow(message, { status = 'error', timedOut = false, aborted = false } = {}) {
    void finishWorkflow(status, message, timedOut, aborted).catch(rejectWorkflow)
  }

  function completeWorkflow(result) {
    if (stopping || settled) return
    state.resultJson = stringifyResult(result)
    void finishWorkflow('done', null, false, false).catch(rejectWorkflow)
  }

  function sendAgentResult(requestId, response) {
    if (!worker || settled) return
    try {
      worker.postMessage({ type: 'agent-result', requestId, ...response })
    } catch (error) {
      logger.warn(`Failed to deliver workflow agent result for ${runId}:`, error, { sessionId: parentSession.sessionId, runId })
    }
  }

  async function executeAgent(job) {
    const { request, record } = job
    record.status = 'running'
    record.startedAt = Date.now()
    ensurePhase(record.phase)
    emitProgress(true)
    const signalParts = [controller.signal]
    if (parentSignal) signalParts.push(parentSignal)
    const signal = AbortSignal.any(signalParts)
    try {
      const response = await runAgent(parentSession, `workflow:${runId}:${record.index}`, {
        prompt: request.prompt,
        profile: request.profile,
        label: record.label,
        context: request.context,
        expectedOutput: request.expectedOutput,
        workflowLabel: request.workflowLabel,
        maxRuntimeMs: request.maxRuntimeMs,
        maxToolCalls: request.maxToolCalls,
        model: request.model,
        ...(request.isolation ? { isolation: request.isolation } : {}),
      }, signal, (update) => {
        if (settled || job.finished) return
        const toolCalls = Number(update?.details?.toolCalls)
        const toolCallsChanged = Number.isFinite(toolCalls) && toolCalls !== record.toolCalls
        const subagentRun = subagentRunDetails(update?.details)
        if (subagentRun) record.subagentRun = subagentRun
        if (toolCallsChanged) record.toolCalls = toolCalls
        if (subagentRun || toolCallsChanged) emitProgress()
      })
      if (settled) return
      const subagentRun = subagentRunDetails(response?.details)
      if (subagentRun) record.subagentRun = subagentRun
      const text = String(response?.content ?? '')
      record.resultText = text
      if (stopping) return
      if (request.schema !== null && request.schema !== undefined) {
        const parsed = parseStructuredAgentResult(text)
        if (!parsed.ok) throw new Error(parsed.error)
        const validation = validateAgainstSchema(request.schema, parsed.value)
        if (!validation.ok) throw new Error(validation.error)
        record.schemaValidated = true
        record.resultText = stringifyResult(parsed.value)
        job.resolve({ ok: true, hasValue: true, value: parsed.value })
      } else {
        job.resolve({ ok: true, hasValue: false, text })
      }
      record.status = 'done'
    } catch (error) {
      if (settled) return
      const message = error?.message || 'Agent run failed.'
      const stopped = state.aborted || state.timedOut || signal.aborted
      const terminalSubagentRun = subagentRunDetails(error?.quickforgeSubagentDetails)
      if (terminalSubagentRun) record.subagentRun = terminalSubagentRun
      record.status = stopped ? 'aborted' : 'error'
      record.error = message
      if (!stopped) appendLog(`${record.label} failed: ${message}`, 'error', record.phase)
      job.resolve({ ok: false, aborted: stopped, error: message })
    } finally {
      job.finished = true
      record.durationMs = record.startedAt ? Date.now() - record.startedAt : 0
      emitProgress(true)
    }
  }

  async function getWorkflowToolset() {
    if (!toolsetPromise) {
      toolsetPromise = Promise.resolve()
        .then(() => createToolset(parentSession))
        .catch((error) => {
          toolsetPromise = null
          throw error
        })
    }
    return toolsetPromise
  }

  async function executeTool(job) {
    const { record } = job
    record.status = 'running'
    record.startedAt = Date.now()
    ensurePhase(record.phase)
    emitProgress(true)
    const signalParts = [controller.signal]
    if (parentSignal) signalParts.push(parentSignal)
    const signal = AbortSignal.any(signalParts)
    try {
      const toolset = await getWorkflowToolset()
      if (stopping) return
      const response = await runTool(parentSession, toolset, `workflow:tool:${runId}:${record.index}`, {
        name: record.name,
        args: record.args,
        label: record.label,
        phase: record.phase,
        workflowLabel: runId,
      }, signal, (update) => {
        if (settled || job.finished) return
        const partial = Array.isArray(update?.content)
          ? update.content.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n')
          : ''
        if (partial && partial !== record.resultText) {
          record.resultText = partial
          emitProgress()
        }
      })
      const text = String(response?.content ?? '')
      if (settled) return
      if (stopping) {
        if (text && !record.resultText) record.resultText = text
        else if (text && text !== record.resultText) record.resultText += '\n' + text
        return
      }
      record.resultText = text
      record.status = 'done'
      job.resolve({ ok: true, content: record.resultText })
    } catch (error) {
      if (settled) return
      const message = error?.message || 'Tool call failed.'
      const stopped = state.aborted || state.timedOut || signal.aborted
      record.status = stopped ? 'aborted' : 'error'
      record.error = message
      if (!stopped) appendLog(`${record.name} failed: ${message}`, 'error', record.phase)
      job.resolve({ ok: false, aborted: stopped, error: message })
    } finally {
      job.finished = true
      record.durationMs = record.startedAt ? Date.now() - record.startedAt : 0
      emitProgress(true)
    }
  }

  function drainQueue() {
    while (!stopping && inFlight.size < effectiveConcurrency && queue.length > 0) {
      const job = queue.shift()
      const execute = job.kind === 'tool' ? executeTool : executeAgent
      const step = Promise.resolve().then(() => stopping ? undefined : execute(job))
      inFlight.add(step)
      void step.catch((error) => failWorkflow(error.message)).finally(() => {
        inFlight.delete(step)
        drainQueue()
      })
    }
  }

  function enqueueAgent(message) {
    const request = normalizeAgentRequest(message, runId)
    if (settled) return Promise.resolve({ ok: false, aborted: true, error: 'Workflow is not running.' })
    if (state.agents.length >= options.maxAgents) {
      const error = `Agent budget exhausted (${options.maxAgents}); this agent() call was skipped.`
      state.skipped.agents += 1
      appendLog(error, 'error', request.phase || currentPhase)
      return Promise.resolve({ ok: false, error })
    }
    const index = state.agents.length + 1
    const record = {
      id: `agent-${index}`,
      index,
      seq: ++state.nextSeq,
      label: request.label || `${request.profile} #${index}`,
      profile: request.profile,
      phase: request.phase || currentPhase,
      status: 'queued',
      startedAt: null,
      durationMs: 0,
      toolCalls: 0,
      promptPreview: request.prompt,
      context: request.context,
      expectedOutput: request.expectedOutput,
      resultText: '',
      error: '',
      schemaValidated: false,
    }
    state.agents.push(record)
    ensurePhase(record.phase)
    emitProgress()
    return new Promise((resolve) => {
      queue.push({ kind: 'agent', request, record, resolve })
      drainQueue()
    })
  }

  function enqueueTool(message) {
    const request = normalizeToolRequest(message, runId)
    if (settled) return Promise.resolve({ ok: false, aborted: true, error: 'Workflow is not running.' })
    if (!request.name) return Promise.resolve({ ok: false, error: 'tool name is required' })
    if (state.tools.length >= options.maxTools) {
      const error = `Tool budget exhausted (${options.maxTools}); this tool() call was skipped.`
      state.skipped.tools += 1
      appendLog(error, 'error', request.phase || currentPhase)
      return Promise.resolve({ ok: false, error })
    }
    const index = state.tools.length + 1
    const record = {
      id: `tool-${index}`,
      index,
      seq: ++state.nextSeq,
      name: request.name,
      label: request.label || request.name,
      args: request.args,
      phase: request.phase || currentPhase,
      status: 'queued',
      startedAt: null,
      durationMs: 0,
      resultText: '',
      error: '',
    }
    state.tools.push(record)
    ensurePhase(record.phase)
    emitProgress()
    return new Promise((resolve) => {
      queue.push({ kind: 'tool', request, record, resolve })
      drainQueue()
    })
  }

  function onWorkerMessage(message) {
    if (!message || stopping) return
    if (message.type === 'phase') {
      const title = typeof message.title === 'string' ? message.title : ''
      if (!title) return
      currentPhase = title
      ensurePhase(title)
      emitProgress()
      return
    }
    if (message.type === 'log') {
      appendLog(message.message, 'info', typeof message.phase === 'string' ? message.phase : currentPhase)
      emitProgress()
      return
    }
    if (message.type === 'agent') {
      void enqueueAgent(message).then((response) => sendAgentResult(message.requestId, response))
      return
    }
    if (message.type === 'tool') {
      void enqueueTool(message).then((response) => sendAgentResult(message.requestId, response))
      return
    }
    if (message.type === 'done') {
      completeWorkflow(message.result)
      return
    }
    if (message.type === 'error') {
      failWorkflow(`Workflow script failed: ${message.error || 'unknown error'}`)
    }
  }

  function onParentAbort() {
    failWorkflow('Workflow aborted with parent run.', { status: 'aborted', aborted: true })
  }

  if (parentSignal) {
    if (parentSignal.aborted) {
      failWorkflow('Workflow aborted with parent run.', { status: 'aborted', aborted: true })
      return completion
    }
    parentSignal.addEventListener('abort', onParentAbort, { once: true })
  }

  deadlineTimer = setTimeout(() => {
    failWorkflow(`Workflow timed out after ${formatDuration(options.maxRuntimeMs)}.`, { timedOut: true })
  }, options.maxRuntimeMs)
  deadlineTimer.unref?.()

  try {
    worker = new Worker(new URL('./agent-workflow-worker.mjs', import.meta.url), {
      type: 'module',
      workerData: { script, args: workflowArgs },
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 64 },
    })
  } catch (error) {
    failWorkflow(`Failed to start workflow worker: ${error?.message || 'unknown error'}`)
    return completion
  }
  worker.on('message', onWorkerMessage)
  worker.on('error', (error) => {
    failWorkflow(`Workflow worker failed: ${error?.message || 'unknown error'}`)
  })
  worker.on('exit', (code) => {
    if (settled) return
    failWorkflow(`Workflow worker exited unexpectedly (code ${code}).`)
  })
  emitProgress(true)
  return completion
}
