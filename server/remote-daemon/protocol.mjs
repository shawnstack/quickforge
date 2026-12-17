export const REMOTE_PROTOCOL_VERSION = 1
export const MAX_RPC_BASE64_PAYLOAD_BYTES = 50 * 1024 * 1024
export const MAX_RPC_LINE_BYTES = 72 * 1024 * 1024
export const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000

export const RPC_ERROR_CODES = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  UNAUTHORIZED: -32001,
  PROTOCOL_MISMATCH: -32002,
  FORBIDDEN_PATH: -32003,
  SENSITIVE_PATH: -32004,
  NOT_FOUND: -32005,
  CANCELLED: -32006,
  TIMEOUT: -32007,
  CONFLICT: -32008,
  UNSUPPORTED: -32009,
}

export const SENSITIVE_EXACT_NAMES = new Set([
  '.env',
  'credentials.json',
  'secrets.json',
  'id_rsa',
  'id_ed25519',
])

export const SENSITIVE_SUFFIXES = [
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.crt',
  '.cer',
  '.token',
]

/** Check whether a workspace-relative POSIX path points to a sensitive file or .git entry. */
export function isSensitiveRelativePath(relativePath) {
  const normalized = String(relativePath || '').replace(/\\/g, '/').replace(/^\/+/, '')
  const parts = normalized.split('/').filter(Boolean).map((part) => part.toLowerCase())
  const name = parts.at(-1) || ''
  if (parts.includes('.git')) return true
  if (SENSITIVE_EXACT_NAMES.has(name) || name.startsWith('.env.')) return true
  return SENSITIVE_SUFFIXES.some((suffix) => name.endsWith(suffix))
}

/** Create a typed RPC error carrying HTTP-compatible statusCode and machine errorCode. */
export function createRpcError(code, message, data = undefined) {
  const err = new Error(message || 'RPC error')
  err.rpcCode = code
  if (data !== undefined) err.rpcData = data
  return err
}

/** Serialize a single JSON-RPC message into an NDJSON line. */
export function encodeRpcMessage(payload) {
  return `${JSON.stringify(payload)}\n`
}

/** Attach an NDJSON reader/writer channel to a duplex stream (socket/stdio). */
export function createNdjsonChannel(stream, options = {}) {
  const maxLineBytes = options.maxLineBytes || MAX_RPC_LINE_BYTES
  const onMessage = options.onMessage || (() => {})
  const onError = options.onError || (() => {})
  const onClose = options.onClose || (() => {})

  let closed = false
  let chunks = []
  let bufferedBytes = 0

  const handleClose = () => {
    if (closed) return
    closed = true
    chunks = []
    bufferedBytes = 0
    onClose()
  }

  const processLine = (lineBuffer) => {
    const trimmed = lineBuffer.toString('utf8').trim()
    if (!trimmed) return
    try {
      const parsed = JSON.parse(trimmed)
      onMessage(parsed)
    } catch (err) {
      onError(createRpcError(RPC_ERROR_CODES.PARSE_ERROR, `Invalid JSON-RPC frame: ${err?.message || err}`))
    }
  }

  const onData = (chunk) => {
    if (closed) return
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    let start = 0
    for (let i = 0; i < buf.length; i += 1) {
      if (buf[i] === 0x0a) {
        const piece = buf.subarray(start, i)
        if (bufferedBytes + piece.length > maxLineBytes) {
          onError(createRpcError(RPC_ERROR_CODES.INVALID_REQUEST, `RPC frame exceeded ${maxLineBytes} bytes`))
          stream.destroy?.()
          return
        }
        const fullLine = chunks.length > 0 ? Buffer.concat([...chunks, piece]) : piece
        chunks = []
        bufferedBytes = 0
        processLine(fullLine)
        start = i + 1
      }
    }
    if (start < buf.length) {
      const tail = buf.subarray(start)
      bufferedBytes += tail.length
      if (bufferedBytes > maxLineBytes) {
        onError(createRpcError(RPC_ERROR_CODES.INVALID_REQUEST, `RPC frame exceeded ${maxLineBytes} bytes`))
        stream.destroy?.()
        return
      }
      chunks.push(tail)
    }
  }

  stream.on('data', onData)
  stream.on('end', handleClose)
  stream.on('close', handleClose)
  stream.on('error', (err) => {
    if (!closed) onError(err)
  })

  return {
    send(payload) {
      if (closed || stream.destroyed || !stream.writable) return false
      try {
        const encoded = encodeRpcMessage(payload)
        if (Buffer.byteLength(encoded, 'utf8') > maxLineBytes) {
          onError(createRpcError(RPC_ERROR_CODES.INVALID_REQUEST, `Outgoing RPC frame exceeded ${maxLineBytes} bytes`, {
            statusCode: 413,
            errorCode: 'RPC_FRAME_TOO_LARGE',
          }))
          return false
        }
        stream.write(encoded)
        return true
      } catch (err) {
        onError(err)
        return false
      }
    },
    close() {
      if (closed) return
      handleClose()
      try {
        stream.end?.()
      } catch {
        stream.destroy?.()
      }
    },
    isClosed() {
      return closed
    },
  }
}
