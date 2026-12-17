import { createNdjsonChannel, RPC_ERROR_CODES } from '../remote-daemon/protocol.mjs'

const DEFAULT_CALL_TIMEOUT_MS = 120_000

function mapRpcError(errorPayload) {
  const err = new Error(errorPayload?.message || 'Remote RPC error')
  err.rpcCode = errorPayload?.code ?? RPC_ERROR_CODES.INTERNAL_ERROR
  const data = errorPayload?.data
  if (data && typeof data === 'object') {
    if (typeof data.statusCode === 'number') err.statusCode = data.statusCode
    if (typeof data.code === 'string' || typeof data.code === 'number') err.code = data.code
    if (typeof data.errorCode === 'string') err.errorCode = data.errorCode
    if (typeof data.stderr === 'string') err.stderr = data.stderr
  }
  if (!err.statusCode) {
    if (err.rpcCode === RPC_ERROR_CODES.FORBIDDEN_PATH || err.rpcCode === RPC_ERROR_CODES.SENSITIVE_PATH) err.statusCode = 403
    else if (err.rpcCode === RPC_ERROR_CODES.NOT_FOUND) err.statusCode = 404
    else if (err.rpcCode === RPC_ERROR_CODES.INVALID_PARAMS) err.statusCode = 400
    else if (err.rpcCode === RPC_ERROR_CODES.TIMEOUT) err.statusCode = 504
  }
  return err
}

/** Create a multiplexed JSON-RPC 2.0 client over an SSH forwarded stream. */
export function createRemoteRpcClient(stream, options = {}) {
  let nextId = 1
  let closed = false
  const pending = new Map()
  const notificationListeners = new Set()
  const closeListeners = new Set()

  const rejectAllPending = (reason) => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.cleanupAbort?.()
      entry.reject(reason)
    }
    pending.clear()
  }

  const handleClose = (reason) => {
    if (closed) return
    closed = true
    const err = reason instanceof Error ? reason : new Error('Remote RPC stream closed')
    err.code = err.code || 'SSH_DISCONNECTED'
    rejectAllPending(err)
    for (const listener of [...closeListeners]) {
      try {
        listener(err)
      } catch {
        continue
      }
    }
  }

  const channel = createNdjsonChannel(stream, {
    onMessage: (msg) => {
      if (!msg || typeof msg !== 'object') return
      if (msg.id !== undefined && msg.id !== null && !msg.method) {
        const entry = pending.get(msg.id)
        if (!entry) return
        pending.delete(msg.id)
        clearTimeout(entry.timer)
        entry.cleanupAbort?.()
        if (msg.error) entry.reject(mapRpcError(msg.error))
        else entry.resolve(msg.result)
        return
      }
      if (typeof msg.method === 'string') {
        for (const listener of [...notificationListeners]) {
          try {
            listener(msg.method, msg.params)
          } catch {
            continue
          }
        }
      }
    },
    onError: (err) => {
      options.onError?.(err)
    },
    onClose: () => handleClose(new Error('Remote daemon connection closed')),
  })

  return {
    call(method, params = {}, callOptions = {}) {
      if (closed) {
        const err = new Error('Remote daemon is disconnected')
        err.code = 'SSH_DISCONNECTED'
        err.statusCode = 503
        return Promise.reject(err)
      }
      const id = nextId++
      const timeoutMs = callOptions.timeoutMs === 0
        ? 0
        : (Number.isFinite(Number(callOptions.timeoutMs)) && Number(callOptions.timeoutMs) > 0
            ? Number(callOptions.timeoutMs)
            : DEFAULT_CALL_TIMEOUT_MS)
      const signal = callOptions.signal

      if (signal?.aborted) {
        const abortErr = new Error('RPC call aborted')
        abortErr.name = 'AbortError'
        abortErr.code = 'ABORT_ERR'
        return Promise.reject(abortErr)
      }

      return new Promise((resolve, reject) => {
        let timer = null
        const cleanupAbort = signal
          ? () => signal.removeEventListener('abort', onAbort)
          : null

        const onAbort = () => {
          if (!pending.has(id)) return
          pending.delete(id)
          if (timer) clearTimeout(timer)
          cleanupAbort?.()
          channel.send({ jsonrpc: '2.0', method: '$/cancelRequest', params: { id } })
          const abortErr = new Error(`RPC call ${method} aborted`)
          abortErr.name = 'AbortError'
          abortErr.code = 'ABORT_ERR'
          reject(abortErr)
        }

        if (timeoutMs > 0) {
          timer = setTimeout(() => {
            if (!pending.has(id)) return
            pending.delete(id)
            cleanupAbort?.()
            channel.send({ jsonrpc: '2.0', method: '$/cancelRequest', params: { id } })
            const timeoutErr = new Error(`RPC call ${method} timed out after ${timeoutMs}ms`)
            timeoutErr.code = 'RPC_TIMEOUT'
            timeoutErr.statusCode = 504
            reject(timeoutErr)
          }, timeoutMs)
          timer.unref?.()
        }

        signal?.addEventListener('abort', onAbort, { once: true })
        pending.set(id, { resolve, reject, timer, cleanupAbort })

        const sent = channel.send({
          jsonrpc: '2.0',
          id,
          method,
          params,
        })
        if (!sent) {
          pending.delete(id)
          if (timer) clearTimeout(timer)
          cleanupAbort?.()
          const err = new Error('Failed to write RPC frame to SSH stream')
          err.code = 'SSH_DISCONNECTED'
          err.statusCode = 503
          reject(err)
        }
      })
    },

    onNotification(listener) {
      notificationListeners.add(listener)
      return () => notificationListeners.delete(listener)
    },

    onClose(listener) {
      closeListeners.add(listener)
      return () => closeListeners.delete(listener)
    },

    isClosed() {
      return closed
    },

    close() {
      channel.close()
      handleClose(new Error('Remote RPC client closed'))
    },
  }
}
