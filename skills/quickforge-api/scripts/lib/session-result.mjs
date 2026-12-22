import { hasToolCall, messageDisplay as baseDisplay, sensitiveText, summarizeSession } from './help-and-format.mjs'

const MAX_TAIL = 2048
const SUMMARY_LIMIT = 1200

/** Check decoded JSON strings too, including those embedded in prose or split across text parts. */
function protectedJson(text) {
  const pending = [text]
  while (pending.length) {
    const value = pending.pop()
    if (value && typeof value === 'object') {
      if (Object.hasOwn(value, 'toolCallId') && Object.hasOwn(value, 'toolName') && Object.hasOwn(value, 'content')) return true
      for (const item of Object.values(value)) pending.push(item)
      continue
    }
    if (typeof value !== 'string' || (!value.includes('{') && !value.includes('\\u'))) continue
    const decoded = value.replace(/\\u([\da-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    if (sensitiveText(decoded)) return true
    try {
      pending.push(JSON.parse(value))
      continue
    } catch {
      if (/"toolCallId"\s*:/i.test(decoded) && /"toolName"\s*:/i.test(decoded) && /"content"\s*:/i.test(decoded)) return true
    }
    for (const [quoted] of value.matchAll(/"(?:[^"\\]|\\.)*"/g)) {
      if (!quoted.includes('\\')) continue
      try {
        pending.push(JSON.parse(quoted))
      } catch {
        continue
      }
    }
  }
  return false
}

function messageDisplay(message, limit) {
  const display = baseDisplay(message, limit)
  if (!display.visible) return display
  const parts = Array.isArray(message.content) ? message.content : [message.content]
  const text = typeof message.content === 'string' ? message.content : parts
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text).join('')
  if (protectedJson(text) || /^\s*[\w.-]*(?:token|password|passwd|secret|api[-_]?key)\s*[:=]/i.test(text)) {
    return { chars: null, preview: '[redacted]', visible: false }
  }
  return display
}

export function messagePreview(message, limit) {
  const { chars, preview } = messageDisplay(message, limit)
  return { chars, preview }
}

function rateLimited(value) {
  return [value, value?.status, value?.statusCode, value?.code, value?.message].some((part) =>
    part === 429 || (typeof part === 'string' && /\b429\b|rate[_ -]?limit|too many requests|请求过于频繁|限流/i.test(part)))
}

export function requestFailure(stage, sessionId, error) {
  const status = Number.isInteger(error.status) ? error.status : null
  let type = 'request_error'
  if (status === 401 || status === 403) type = 'access_denied'
  else if (status === 429 || rateLimited(error.errorCode) || rateLimited(error.message)) type = 'rate_limited'
  else if (status === 404) type = 'not_found'
  else if (status === 409) type = 'conflict'
  else if (error.name === 'TimeoutError') type = 'request_timeout'
  const retryable = type === 'rate_limited' || (status !== null && status >= 500) ? true
    : status !== null && status >= 400 ? false : null
  const fields = { stage, sessionId, type, status, retryable }
  return Object.assign(new Error(JSON.stringify(fields)), fields)
}

function userBoundary(message) {
  return (message?.role === 'user' || message?.role === 'user-with-attachments') && !message.details?.quickforgeBackgroundCommand
}

function safePath(path) {
  return typeof path === 'string' && path.length <= 512 && /^[\p{L}\p{N}._ /()-]+$/u.test(path)
    && !path.split('/').some((part) => !part || part.trim().startsWith('.'))
    && !/(?:^|\/)(?:id_rsa|id_ed25519|credentials|secrets?)(?:\.|$)|\.(?:pem|key|p12)$/i.test(path) && !sensitiveText(path)
}

function evidence(messages, offset) {
  const verification = []
  const artifacts = new Set()
  messages.forEach((message, index) => {
    if (message?.role !== 'toolResult') return
    const details = message.details
    if (message.toolName === 'run_command' && Number.isInteger(details?.code) && !details.running) {
      verification.push({ seq: offset + index, exitCode: details.code })
    }
    if (!message.isError && message.toolName === 'present_files' && details?.type === 'present_files_result' && Array.isArray(details.files)) {
      for (const file of details.files) if (safePath(file?.path)) artifacts.add(file.path)
    }
  })
  return { verification, artifacts: [...artifacts] }
}

function millis(value) {
  if (Number.isFinite(value)) return value
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.+Z-]+$/.test(value) ? Date.parse(value) : NaN
}

function outcomeOf(view, last, first) {
  const failure = (type, retryable = null) => ({ outcome: 'failed', error: { type, retryable } })
  if (view.isStreaming || view.status === 'running') return { outcome: 'running' }
  const stale = millis(view.finishedAt) < millis(first?.timestamp)
  if (stale) view = { pendingToolCalls: view.pendingToolCalls }
  if (['aborted', 'cancelled', 'canceled'].includes(view.status) || last?.stopReason === 'aborted') {
    return { outcome: 'cancelled', error: { type: 'cancelled', retryable: false } }
  }
  const final = last?.role === 'assistant' ? last : null
  if (['error', 'failed'].includes(view.status) || view.errorMessage || final?.stopReason === 'error' || final?.errorMessage) {
    if (view.errorType === 'rate_limited' || [view.errorMessage, final?.errorMessage, final?.errorCode].some(rateLimited)
      || final?.statusCode === 429) return failure('rate_limited', true)
    return failure('generation_error')
  }
  if (!first || !final || view.pendingToolCalls?.length || hasToolCall(final) || final.stopReason === 'toolUse') return { outcome: 'unknown' }
  const currentStop = final.stopReason === 'stop' && millis(final.timestamp) >= millis(first.timestamp)
  if (millis(final.timestamp) < millis(first.timestamp) || (stale && !currentStop)) {
    return { outcome: 'unknown' }
  }
  if (final.stopReason === 'length') return failure('length_limit')
  if (final.stopReason && final.stopReason !== 'stop') return { outcome: 'unknown' }
  if (view.status && !['idle', 'completed'].includes(view.status)) return { outcome: 'unknown' }
  if (!final.stopReason && !view.finishedAt) return { outcome: 'unknown' }
  const { chars, preview, visible } = messageDisplay(final, SUMMARY_LIMIT)
  if (visible) {
    return { outcome: 'completed', summary: preview, summaryTruncated: chars > SUMMARY_LIMIT }
  }
  return { outcome: 'empty', error: { type: 'empty_completion', retryable: null } }
}

/** An ACK's idle status is not evidence about the original turn. */
function beforeNotice(view, first, last, notice, userSeq, endSeq) {
  const prior = view.beforeNotice
  if (prior?.userSeq === userSeq && (prior.endSeq ?? prior.assistantSeq) === endSeq) return outcomeOf(prior, last, first)
  const finished = millis(view.finishedAt)
  if (finished >= millis(first.timestamp) && finished < millis(notice.timestamp)
    && !(finished < millis(last.timestamp)) && !view.isStreaming && view.status !== 'running') {
    return outcomeOf(view, last, first)
  }
  const result = outcomeOf({ finishedAt: last.details?.quickforgeProcessFinishedAt }, last, first)
  return result.outcome === 'completed' ? { outcome: 'unknown' } : result
}

/** After a tool, only a proven terminal cuts off further work. A lone reply is ambiguous. */
function deliveryWindow(view, messages, start, offset) {
  let ambiguous = null
  for (let index = start + 1; start >= 0 && index < messages.length; index++) {
    const message = messages[index]
    if (message?.role === 'toolResult' || (message?.role === 'assistant' && (message.stopReason === 'toolUse' || hasToolCall(message)))) {
      ambiguous = null
    }
    if (message?.role !== 'user' || !message.details?.quickforgeBackgroundCommand) continue
    const last = messages[index - 1]
    if (last?.role !== 'assistant' && last?.role !== 'toolResult') continue
    if (ambiguous !== null) return { end: ambiguous, result: { outcome: 'unknown' } }
    const result = beforeNotice(view, messages[start], last, message, offset + start, offset + index - 1)
    if (result.outcome !== 'unknown' || (last.role === 'assistant' && last.stopReason !== 'toolUse' && !hasToolCall(last))) {
      return { end: index, result }
    }
    ambiguous = index
  }
  if (ambiguous !== null && !view.isStreaming && view.status !== 'running') return { end: ambiguous, result: { outcome: 'unknown' } }
  return { end: messages.length, result: outcomeOf(view, messages.at(-1), messages[start]) }
}

function projectResult(view, messages, start, options) {
  const offset = view.messagesAfter ?? 0
  const at = messages[start]?.timestamp
  const stamp = Number.isFinite(millis(at)) ? at : null
  const turnId = start >= 0 ? `${offset + start}:${stamp ?? '?'}` : null
  const mismatch = options.turn !== undefined && options.turn !== turnId
  const { end, result } = mismatch || view.turnUnverified
    ? { end: start, result: { outcome: 'unknown', ...(mismatch ? { error: { type: 'turn_mismatch', retryable: false } } : {}) } }
    : deliveryWindow(view, messages, start, offset)
  const pending = result.outcome === 'running'
  const unknown = result.outcome === 'unknown'
  const metadata = summarizeSession(view)
  if (typeof metadata.title === 'string' && sensitiveText(metadata.title)) metadata.title = '[redacted]'
  return {
    ...metadata,
    messageCount: view.messagesSummary?.count ?? offset + messages.length,
    turnId,
    historyIncomplete: start < 0 && offset > 0,
    terminal: unknown ? null : !pending,
    delivery: pending ? 'pending' : result.outcome === 'completed' ? 'available' : 'unavailable',
    summary: null,
    error: null,
    ...result,
    ...evidence(start < 0 || mismatch || view.turnUnverified || pending ? [] : messages.slice(start + 1, end), offset + start + 1),
  }
}

/** Read one coherent window; never merge pages from different turns or wake a cold session. */
export async function readResult(client, sessionId, options, deadline = Infinity) {
  for (let tail = 32; ; tail *= 2) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) return null
    let view
    try {
      view = await client.get(`/api/sessions/${encodeURIComponent(sessionId)}/view?tail=${tail}`, Math.min(remaining, 20000))
    } catch (error) {
      if (error.name === 'TimeoutError' && remaining <= 20000) return null
      throw requestFailure('read', sessionId, error)
    }
    if (view.sessionId !== sessionId || (options.project && view.projectId !== options.project)) {
      throw requestFailure('read', sessionId, { status: 403 })
    }
    const messages = Array.isArray(view.messages) ? view.messages : []
    const start = messages.findLastIndex(userBoundary)
    const running = view.isStreaming || view.status === 'running'
    const needBoundary = options.turn !== undefined || messages.some((m) => m?.details?.quickforgeBackgroundCommand)
    if (start >= 0 || !view.messagesAfter || tail >= MAX_TAIL || (running && !needBoundary)) {
      return projectResult(view, messages, start, options)
    }
  }
}
