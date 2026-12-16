import { Value } from 'typebox/value'

export const WORKFLOW_DEFAULT_MAX_AGENTS = 24
export const WORKFLOW_MAX_AGENTS_LIMIT = 64
export const WORKFLOW_DEFAULT_MAX_TOOLS = 64
export const WORKFLOW_MAX_TOOLS_LIMIT = 128
export const WORKFLOW_DEFAULT_CONCURRENCY = 4
export const WORKFLOW_CONCURRENCY_LIMIT = 8
export const WORKFLOW_DEFAULT_MAX_RUNTIME_MS = 60 * 60 * 1000
export const WORKFLOW_MAX_RUNTIME_MS = 2 * 60 * 60 * 1000
export const WORKFLOW_MIN_RUNTIME_MS = 1000

export const MAX_SCRIPT_LENGTH = 20_000
export const MAX_ARGS_JSON_LENGTH = 20_000
export const PROGRESS_THROTTLE_MS = 200
export const ERROR_TEXT_LIMIT = 2000
export const MAX_LOG_ENTRIES = 200

export function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function clampInteger(value, minimum, maximum, fallback) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.max(minimum, Math.min(maximum, Math.round(number)))
}

export function truncateText(value, limit) {
  const text = String(value ?? '')
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

export function formatDuration(ms) {
  const value = Math.max(0, Math.round(Number(ms) || 0))
  if (value < 1000) return `${value}ms`
  if (value < 60_000) return `${(value / 1000).toFixed(1)}s`
  const minutes = Math.floor(value / 60_000)
  const seconds = Math.round((value % 60_000) / 1000)
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`
}

export function normalizeWorkflowOptions(raw) {
  if (raw === undefined || raw === null) raw = {}
  if (!isPlainObject(raw)) {
    const error = new Error('run_workflow options must be an object')
    error.statusCode = 400
    throw error
  }
  return {
    maxAgents: clampInteger(raw.maxAgents, 1, WORKFLOW_MAX_AGENTS_LIMIT, WORKFLOW_DEFAULT_MAX_AGENTS),
    maxTools: clampInteger(raw.maxTools, 1, WORKFLOW_MAX_TOOLS_LIMIT, WORKFLOW_DEFAULT_MAX_TOOLS),
    concurrency: clampInteger(raw.concurrency, 1, WORKFLOW_CONCURRENCY_LIMIT, WORKFLOW_DEFAULT_CONCURRENCY),
    maxRuntimeMs: clampInteger(raw.maxRuntimeMs, WORKFLOW_MIN_RUNTIME_MS, WORKFLOW_MAX_RUNTIME_MS, WORKFLOW_DEFAULT_MAX_RUNTIME_MS),
  }
}

export function validationError(message) {
  const error = new Error(message)
  error.statusCode = 400
  error.errorCode = 'WORKFLOW_INVALID'
  return error
}

/** Validate and clone workflow script, options, and JSON-serializable args. */
export function validateWorkflowParams(params) {
  const script = typeof params?.script === 'string' ? params.script : ''
  if (!script.trim()) throw validationError('script is required')
  if (script.length > MAX_SCRIPT_LENGTH) throw validationError(`script is too large (max ${MAX_SCRIPT_LENGTH} characters)`)
  const options = normalizeWorkflowOptions(params?.options)
  let workflowArgs = params?.args === undefined ? null : params.args
  try {
    workflowArgs = structuredClone(workflowArgs)
  } catch {
    throw validationError('args must be JSON-serializable')
  }
  let serializedArgs
  try {
    serializedArgs = JSON.stringify(workflowArgs)
  } catch {
    throw validationError('args must be JSON-serializable')
  }
  if (typeof serializedArgs !== 'string') {
    throw validationError('args must be JSON-serializable')
  }
  if (serializedArgs.length > MAX_ARGS_JSON_LENGTH) {
    throw validationError(`args is too large (max ${MAX_ARGS_JSON_LENGTH} characters of JSON)`)
  }
  return { script, options, workflowArgs }
}

/** Extract a JSON value from a subagent's final text (raw, fenced, or embedded). */
export function parseStructuredAgentResult(text) {
  const raw = String(text ?? '').trim()
  if (!raw) return { ok: false, error: 'Agent returned no text to validate against the requested schema.' }
  const candidates = [raw]
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fenced?.[1]?.trim()) candidates.push(fenced[1].trim())
  const objectStart = raw.indexOf('{')
  const objectEnd = raw.lastIndexOf('}')
  if (objectStart >= 0 && objectEnd > objectStart) candidates.push(raw.slice(objectStart, objectEnd + 1))
  const arrayStart = raw.indexOf('[')
  const arrayEnd = raw.lastIndexOf(']')
  if (arrayStart >= 0 && arrayEnd > arrayStart) candidates.push(raw.slice(arrayStart, arrayEnd + 1))
  for (const candidate of candidates) {
    try {
      return { ok: true, value: JSON.parse(candidate) }
    } catch {
      continue
    }
  }
  return { ok: false, error: 'Agent response is not valid JSON, so it cannot satisfy the requested schema.' }
}

export function validateAgainstSchema(schema, value) {
  let valid
  try {
    valid = Value.Check(schema, value)
  } catch (error) {
    return { ok: false, error: `Agent schema could not be evaluated: ${error?.message || 'unknown schema error'}` }
  }
  if (valid) return { ok: true }
  let detail = ''
  try {
    const first = Value.Errors(schema, value).next?.().value
    if (first) {
      const pathText = Array.isArray(first.path) && first.path.length ? first.path.join('.') : '/'
      detail = ` (${pathText}: ${first.message || 'invalid value'})`
    }
  } catch {
    detail = ''
  }
  return { ok: false, error: `Agent result did not match the requested schema${detail}.` }
}

export function stringifyResult(value) {
  try {
    const json = JSON.stringify(value, null, 2)
    return json === undefined ? 'null' : json
  } catch {
    return String(value)
  }
}

export function normalizeToolRequest(message, runId) {
  const options = isPlainObject(message?.options) ? message.options : {}
  const args = isPlainObject(message?.args) ? message.args : {}
  return {
    name: String(message?.name || '').trim(),
    args,
    label: typeof options.label === 'string' && options.label.trim() ? options.label.trim() : '',
    phase: typeof options.phase === 'string' && options.phase.trim() ? options.phase.trim() : '',
    workflowLabel: runId,
  }
}

export function normalizeAgentRequest(message, runId) {
  const options = isPlainObject(message?.options) ? message.options : {}
  return {
    prompt: String(message?.prompt || ''),
    profile: typeof options.profile === 'string' && options.profile.trim() ? options.profile.trim() : 'general',
    label: typeof options.label === 'string' && options.label.trim() ? options.label.trim() : '',
    phase: typeof options.phase === 'string' && options.phase.trim() ? options.phase.trim() : '',
    context: typeof options.context === 'string' ? options.context : undefined,
    expectedOutput: typeof options.expectedOutput === 'string' ? options.expectedOutput : undefined,
    schema: options.schema === undefined || options.schema === null ? null : options.schema,
    maxRuntimeMs: options.maxRuntimeMs,
    maxToolCalls: options.maxToolCalls,
    model: options.model,
    isolation: options.isolation === 'worktree' ? 'worktree' : undefined,
    workflowLabel: runId,
  }
}
