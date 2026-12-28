import { isContextOverflow, isRetryableAssistantError } from '@earendil-works/pi-ai'
import { DEFAULT_AI_MAX_RETRY_DELAY_MS } from './ai-provider-options.mjs'

export const MAX_EMPTY_STREAM_RETRIES = 1

const NON_RETRYABLE_STATUS_CODES = new Set([400, 401, 402, 403, 404, 405, 413, 415, 422])
const RETRYABLE_STATUS_CODES = new Set([408, 409, 429, 500, 502, 503, 504, 520, 522, 524, 529])
const RETRYABLE_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNREFUSED',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  'ERR_STREAM_PREMATURE_CLOSE',
])

const NON_RETRYABLE_MODEL_ERROR_PATTERN = new RegExp([
  'insufficient_quota',
  'quota exceeded',
  'out of budget',
  'billing',
  'GoUsageLimitError',
  'FreeUsageLimitError',
  'Monthly usage limit reached',
  'available balance',
  'credit balance is too low',
  'payment required',
  'invalid_api_key',
  'authentication_error',
  'permission_error',
  'invalid_request_error',
  'not_found_error',
  'model_not_found',
  'unauthorized',
  'forbidden',
  'content_policy',
  'content_filter',
  'safety_block',
  '^(?:http\\s+)?(?:400|401|402|403|404|405|413|415|422)\\b',
  '(?:http\\s+|status(?:\\s+code)?\\s*[:=]?\\s*)(?:400|401|402|403|404|405|413|415|422)\\b',
  '\\b(?:http\\s+)?(?:400|401|402|403|404|422)\\b\\s*(?:bad request|unauthorized|forbidden|not found|unprocessable|invalid)',
].join('|'), 'i')

const EXTRA_RETRYABLE_MODEL_ERROR_PATTERN = new RegExp([
  '\\b(?:ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|EPIPE)\\b',
  '\\bUND_ERR_(?:CONNECT|HEADERS|BODY)_TIMEOUT\\b',
  '\\bUND_ERR_SOCKET\\b',
  '\\bERR_STREAM_PREMATURE_CLOSE\\b',
  'bad gateway',
  'gateway timeout',
  'stream ended before',
  '(?:http\\s+|status(?:\\s+code)?\\s*[:=]?\\s*)(?:408|409|520|522|524|529)\\b',
  '^(?:408|409|520|522|524|529)\\b',
].join('|'), 'i')

const RATE_LIMIT_OR_OVERLOADED_PATTERN = /(?:429|529|rate.?limit|too many requests|overloaded)/i

/** Normalize a non-negative integer retry cap while preserving explicit zero. */
export function normalizeAiMaxRetries(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.floor(value))
  }
  return fallback
}

/** Normalize the maximum allowed backoff delay for a single model retry attempt. */
export function normalizeMaxRetryDelayMs(value, fallback = DEFAULT_AI_MAX_RETRY_DELAY_MS) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.floor(value))
  }
  return fallback
}

/** Check whether an error or message represents an explicit user/signal abort. */
export function isModelAbortError(errorOrMessage) {
  if (!errorOrMessage) return false
  if (errorOrMessage.stopReason === 'aborted') return true
  if (errorOrMessage.name === 'AbortError') return true
  const message = typeof errorOrMessage === 'string'
    ? errorOrMessage
    : typeof errorOrMessage.errorMessage === 'string'
      ? errorOrMessage.errorMessage
      : typeof errorOrMessage.message === 'string'
        ? errorOrMessage.message
        : ''
  return /^(?:request was aborted|this operation was aborted|the operation was aborted)/i.test(message.trim())
}

/** Determine whether an assistant content array contains no substantive output blocks. */
export function isEmptyAssistantContent(content) {
  if (!Array.isArray(content)) return false
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    if (block.type === 'text') {
      if (typeof block.text === 'string' && block.text.trim().length > 0) return false
      continue
    }
    if (block.type === 'thinking') {
      if (typeof block.thinking === 'string' && block.thinking.trim().length > 0) return false
      continue
    }
    return false
  }
  return true
}

/** Determine whether a completed assistant message ended normally with empty content. */
export function isEmptyDoneAssistantMessage(message) {
  return Boolean(
    message
    && typeof message === 'object'
    && message.stopReason === 'stop'
    && Array.isArray(message.content)
    && isEmptyAssistantContent(message.content),
  )
}

function collectErrorText(errorOrMessage) {
  if (typeof errorOrMessage === 'string') return errorOrMessage
  if (!errorOrMessage || typeof errorOrMessage !== 'object') return ''
  const parts = []
  if (typeof errorOrMessage.errorMessage === 'string' && errorOrMessage.errorMessage) {
    parts.push(errorOrMessage.errorMessage)
  }
  if (typeof errorOrMessage.message === 'string' && errorOrMessage.message) {
    parts.push(errorOrMessage.message)
  }
  if (typeof errorOrMessage.cause?.message === 'string' && errorOrMessage.cause.message) {
    parts.push(errorOrMessage.cause.message)
  }
  return parts.join('\n')
}

function extractStatusCode(errorOrMessage) {
  const candidates = [
    errorOrMessage?.status,
    errorOrMessage?.statusCode,
    errorOrMessage?.cause?.status,
    errorOrMessage?.cause?.statusCode,
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return candidate
  }
  return null
}

function extractErrorCode(errorOrMessage) {
  const candidates = [
    errorOrMessage?.code,
    errorOrMessage?.cause?.code,
  ]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate) return candidate
  }
  return null
}

/** Classify whether a model failure is transient and safe to retry before any output is emitted. */
export function isRetryableModelError(errorOrMessage, { model } = {}) {
  if (!errorOrMessage || isModelAbortError(errorOrMessage)) return false
  const isAssistantMessage = typeof errorOrMessage === 'object' && 'stopReason' in errorOrMessage
  if (isAssistantMessage && errorOrMessage.stopReason !== 'error') return false

  const errorText = collectErrorText(errorOrMessage)
  const syntheticMessage = isAssistantMessage
    ? errorOrMessage
    : { stopReason: 'error', errorMessage: errorText }

  if (isContextOverflow(syntheticMessage, model?.contextWindow)) return false

  const statusCode = extractStatusCode(errorOrMessage)
  if (statusCode !== null && NON_RETRYABLE_STATUS_CODES.has(statusCode)) return false
  if (errorText && NON_RETRYABLE_MODEL_ERROR_PATTERN.test(errorText)) return false

  if (statusCode !== null && (RETRYABLE_STATUS_CODES.has(statusCode) || statusCode >= 500)) {
    return true
  }

  const errorCode = extractErrorCode(errorOrMessage)
  if (errorCode && RETRYABLE_NETWORK_CODES.has(errorCode)) return true

  if (!errorText) return false
  if (isRetryableAssistantError(syntheticMessage)) return true
  return EXTRA_RETRYABLE_MODEL_ERROR_PATTERN.test(errorText)
}

/** Extract a server-requested retry wait duration in milliseconds from provider error text, if present. */
export function extractRetryDelayMsFromError(errorText) {
  if (typeof errorText !== 'string' || !errorText) return null

  const msHeader = errorText.match(/retry-after-ms\s*[:=]\s*(\d+(?:\.\d+)?)/i)
  if (msHeader) {
    const ms = Number(msHeader[1])
    if (Number.isFinite(ms) && ms >= 0) return Math.ceil(ms)
  }

  const unitMatch = errorText.match(/(?:retry(?:ing)?(?:\s+your\s+request)?\s+(?:after|in)|try\s+again\s+in|wait(?:\s+for)?)\s+(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|sec(?:ond)?s?|m|min(?:ute)?s?)\b/i)
  if (unitMatch) {
    const amount = Number(unitMatch[1])
    const unit = unitMatch[2].toLowerCase()
    if (Number.isFinite(amount) && amount >= 0) {
      if (unit.startsWith('ms') || unit.startsWith('millisecond')) return Math.ceil(amount)
      if (unit.startsWith('m')) return Math.ceil(amount * 60_000)
      return Math.ceil(amount * 1000)
    }
  }

  const secHeader = errorText.match(/retry-after\s*[:=]\s*(\d+(?:\.\d+)?)\b/i)
  if (secHeader) {
    const seconds = Number(secHeader[1])
    if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000)
  }

  return null
}

/** Compute bounded jittered backoff delay in ms, or return null when the wait exceeds limits. */
export function computeModelRetryDelayMs({
  attempt,
  errorText = '',
  maxRetryDelayMs = DEFAULT_AI_MAX_RETRY_DELAY_MS,
  remainingTotalMs = Number.POSITIVE_INFINITY,
  random = Math.random,
}) {
  const safeMaxDelay = normalizeMaxRetryDelayMs(maxRetryDelayMs)
  const hintMs = extractRetryDelayMsFromError(errorText)
  if (hintMs !== null && hintMs > safeMaxDelay) return null

  let delayMs
  if (hintMs !== null) {
    delayMs = hintMs
  } else {
    const isRateLimit = RATE_LIMIT_OR_OVERLOADED_PATTERN.test(errorText)
    const baseMs = isRateLimit ? 1500 : 800
    const capMs = isRateLimit ? 12_000 : 8_000
    const expMs = Math.min(capMs, baseMs * (2 ** Math.max(0, attempt - 1)))
    const jitter = 0.75 + 0.25 * Math.min(1, Math.max(0, random()))
    delayMs = Math.round(expMs * jitter)
  }

  delayMs = Math.min(delayMs, safeMaxDelay)
  if (Number.isFinite(remainingTotalMs) && delayMs >= remainingTotalMs) return null
  return Math.max(0, delayMs)
}

/** Throw an explicit error when a non-streaming auxiliary model call ended in error or abort. */
export function assertCompletedAssistantMessage(message, fallbackErrorMessage = 'Model request failed.') {
  if (message?.stopReason === 'aborted') {
    const error = new Error(message.errorMessage || 'Request was aborted')
    error.name = 'AbortError'
    throw error
  }
  if (message?.stopReason === 'error') {
    throw new Error(message.errorMessage || fallbackErrorMessage)
  }
  return message
}

/** Build a synthetic aborted assistant message when user abort interrupts a retry backoff. */
export function createAbortedAssistantMessage(lastMessage, { modelInfo, provider, model }) {
  if (lastMessage && typeof lastMessage === 'object') {
    return {
      ...lastMessage,
      stopReason: 'aborted',
      errorMessage: 'Request was aborted',
    }
  }
  return {
    role: 'assistant',
    content: [],
    api: modelInfo?.api,
    provider,
    model,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'aborted',
    errorMessage: 'Request was aborted',
    timestamp: Date.now(),
  }
}

/** Build an AbortError from a signal reason for rejected-stream retry cancellation. */
export function createStreamAbortError(signal) {
  const reason = signal?.reason
  if (reason instanceof Error) return reason
  const error = new Error(typeof reason === 'string' && reason ? reason : 'Request was aborted')
  error.name = 'AbortError'
  return error
}

/** Forward retry progress notifications without letting observer errors break retries. */
export function notifyStreamRetry(onStreamRetry, payload) {
  try {
    onStreamRetry?.(payload)
  } catch {
    return
  }
}

/** Run a side-effect-free auxiliary LLM call with one bounded retry on empty or malformed output. */
export async function runAuxiliaryModelWithFormatRetry({
  run,
  maxFormatRetries = 1,
  signal = null,
  totalTimeoutMs = undefined,
}) {
  const startedAt = Date.now()
  const maxAttempts = 1 + Math.max(0, Math.floor(maxFormatRetries))

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (signal?.aborted) {
      const abortError = new Error('Request was aborted')
      abortError.name = 'AbortError'
      throw abortError
    }
    const remainingTimeoutMs = Number.isFinite(totalTimeoutMs)
      ? attempt === 0
        ? totalTimeoutMs
        : Math.max(1, totalTimeoutMs - (Date.now() - startedAt))
      : undefined
    const outcome = await run({ attempt, remainingTimeoutMs })
    if (!outcome?.retry) return outcome?.value
    if (attempt + 1 >= maxAttempts || signal?.aborted) {
      throw outcome.error
    }
    if (Number.isFinite(totalTimeoutMs) && Date.now() - startedAt >= totalTimeoutMs) {
      throw outcome.error
    }
  }
}
