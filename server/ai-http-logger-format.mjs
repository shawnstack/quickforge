const SENSITIVE_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'x-api-key',
  'api-key',
  'idempotency-key',
  'cookie',
  'set-cookie',
])

const INTERNAL_LOG_CONTEXT_FIELDS = [
  'parentSessionId',
  'subagentSessionId',
  'toolCallId',
  'subagent',
]

export function sanitizeHttpHeaders(headers) {
  const result = {}
  if (!headers) return result

  try {
    const iterable = typeof headers.entries === 'function' ? headers.entries() : Object.entries(headers)
    for (const [key, value] of iterable) {
      const name = String(key)
      result[name] = SENSITIVE_HEADER_NAMES.has(name.toLowerCase())
        ? '[REDACTED]'
        : Array.isArray(value) ? value.join(', ') : String(value)
    }
  } catch {
    return result
  }

  return result
}

function isRequest(value) {
  return typeof Request !== 'undefined' && value instanceof Request
}

export function requestUrl(input) {
  if (isRequest(input)) return input.url
  if (input instanceof URL) return input.href
  return String(input)
}

export function requestMethod(input, init) {
  return String(init?.method || (isRequest(input) ? input.method : 'GET')).toUpperCase()
}

export function requestHeaders(input, init) {
  return {
    ...(isRequest(input) ? sanitizeHttpHeaders(input.headers) : {}),
    ...sanitizeHttpHeaders(init?.headers),
  }
}

async function bodyToText(body) {
  if (body === undefined || body === null) return null
  if (typeof body === 'string') return body
  if (body instanceof URLSearchParams) return body.toString()
  if (typeof Blob !== 'undefined' && body instanceof Blob) return body.text()
  if (body instanceof ArrayBuffer) return Buffer.from(body).toString('utf8')
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString('utf8')
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    const entries = []
    for (const [key, value] of body.entries()) {
      entries.push([
        key,
        typeof value === 'string'
          ? value
          : { name: value.name, type: value.type, size: value.size },
      ])
    }
    return JSON.stringify(entries)
  }
  if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) {
    return '[ReadableStream body not captured to avoid consuming the request stream]'
  }
  if (typeof body === 'object') {
    try {
      return JSON.stringify(body)
    } catch {
      return String(body)
    }
  }
  return String(body)
}

export async function readRequestBody(input, init) {
  if (init && Object.hasOwn(init, 'body')) return bodyToText(init.body)
  if (!isRequest(input)) return null

  try {
    return await input.clone().text()
  } catch (error) {
    return `[request body capture failed: ${error instanceof Error ? error.message : String(error)}]`
  }
}

export function combineAbortSignals(...signals) {
  const active = signals.filter(Boolean)
  if (active.length === 0) return undefined
  if (active.length === 1) return active[0]
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(active)

  const controller = new AbortController()
  const abort = () => controller.abort()
  for (const signal of active) {
    if (signal.aborted) {
      controller.abort()
      break
    }
    signal.addEventListener('abort', abort, { once: true })
  }
  return controller.signal
}

export function normalizeInternalLogContext(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const result = {}
  for (const field of INTERNAL_LOG_CONTEXT_FIELDS) {
    if (typeof value[field] === 'string' && value[field]) result[field] = value[field]
  }
  if (Number.isFinite(value.timeoutMs)) result.subagentTimeoutMs = value.timeoutMs
  return result
}
