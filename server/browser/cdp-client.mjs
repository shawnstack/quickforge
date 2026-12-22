import { EventEmitter } from 'node:events'
import WebSocket from 'ws'

const SEND_TIMEOUT_MS = 30_000
const CONNECT_TIMEOUT_MS = 15_000

export class CdpTimeoutError extends Error {
  constructor(method) {
    super(`CDP command timed out: ${method}`)
    this.name = 'CdpTimeoutError'
    this.method = method
  }
}

/** 基于 WebSocket 的原生 CDP 1.3 客户端：支持请求/响应关联、事件分发、30s 熔断与断连清理。 */
export class CdpClient extends EventEmitter {
  constructor(wsUrl, { WebSocketImpl = WebSocket, sendTimeoutMs = SEND_TIMEOUT_MS, connectTimeoutMs = CONNECT_TIMEOUT_MS } = {}) {
    super()
    this.wsUrl = wsUrl
    this.WebSocketImpl = WebSocketImpl
    this.sendTimeoutMs = sendTimeoutMs
    this.connectTimeoutMs = connectTimeoutMs
    this.socket = null
    this.connectPromise = null
    this.nextId = 1
    this.pending = new Map()
    this.detached = false
  }

  get attached() {
    return Boolean(this.socket && this.socket.readyState === this.WebSocketImpl.OPEN && !this.detached)
  }

  async attach() {
    if (this.attached) return true
    if (this.connectPromise) return this.connectPromise
    if (!this.wsUrl) throw new Error('CDP WebSocket URL is required')

    this.detached = false
    this.connectPromise = new Promise((resolve, reject) => {
      let settled = false
      const socket = new this.WebSocketImpl(this.wsUrl)
      this.socket = socket

      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        try {
          socket.terminate?.()
        } catch {
          socket.close?.()
        }
        this.socket = null
        reject(new Error(`Timed out connecting to CDP endpoint (${this.connectTimeoutMs}ms)`))
      }, this.connectTimeoutMs)

      const finishError = (error) => {
        clearTimeout(timer)
        if (!settled) {
          settled = true
          this.socket = null
          reject(error instanceof Error ? error : new Error(String(error)))
          return
        }
        this.handleDisconnect(error instanceof Error ? error.message : String(error))
      }

      socket.on('open', () => {
        clearTimeout(timer)
        if (settled) return
        settled = true
        resolve(true)
      })

      socket.on('message', (raw) => this.handleMessage(raw))
      socket.on('error', finishError)
      socket.on('close', (_code, reasonBuffer) => {
        clearTimeout(timer)
        const reason = reasonBuffer ? String(reasonBuffer) : 'socket closed'
        if (!settled) {
          settled = true
          this.socket = null
          reject(new Error(`CDP connection closed before ready (${reason})`))
          return
        }
        this.handleDisconnect(reason)
      })
    }).finally(() => {
      this.connectPromise = null
    })

    return this.connectPromise
  }

  handleMessage(raw) {
    let payload
    try {
      payload = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'))
    } catch {
      return
    }
    if (typeof payload.id === 'number') {
      const entry = this.pending.get(payload.id)
      if (!entry) return
      this.pending.delete(payload.id)
      clearTimeout(entry.timer)
      if (payload.error) {
        const message = payload.error.message || JSON.stringify(payload.error)
        entry.reject(new Error(`CDP ${entry.method} failed: ${message}`))
      } else {
        entry.resolve(payload.result ?? {})
      }
      return
    }
    if (typeof payload.method === 'string') {
      this.emit(payload.method, payload.params || {})
    }
  }

  rejectPending(error) {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(error)
    }
    this.pending.clear()
  }

  handleDisconnect(reason) {
    if (this.detached) return
    this.detached = true
    this.socket = null
    this.rejectPending(new Error(`CDP disconnected: ${reason}`))
    this.emit('detach', { reason })
  }

  detach() {
    if (this.detached && !this.socket) return false
    this.detached = true
    const socket = this.socket
    this.socket = null
    this.rejectPending(new Error('CDP detached'))
    if (socket) {
      try {
        socket.removeAllListeners?.()
        socket.close?.()
      } catch {
        socket.terminate?.()
      }
    }
    return true
  }

  async send(method, params = {}) {
    if (!this.attached) await this.attach()
    const socket = this.socket
    if (!socket || socket.readyState !== this.WebSocketImpl.OPEN) {
      throw new Error(`CDP ${method} failed: connection is not open`)
    }
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        const error = new CdpTimeoutError(method)
        this.detach()
        reject(error)
      }, this.sendTimeoutMs)

      this.pending.set(id, { method, resolve, reject, timer })
      try {
        socket.send(JSON.stringify({ id, method, params }))
      } catch (error) {
        this.pending.delete(id)
        clearTimeout(timer)
        const message = error instanceof Error ? error.message : String(error)
        reject(new Error(`CDP ${method} failed: ${message}`, { cause: error }))
      }
    })
  }

  /** 等待某个 CDP 事件；超时返回 null，不抛错；返回的 Promise 附带 cancel() 以便调用方提前清理。 */
  waitForEvent(method, { timeoutMs = 15_000, predicate } = {}) {
    let cancel = () => {}
    const promise = new Promise((resolve) => {
      let settled = false
      let timer
      const cleanup = () => {
        clearTimeout(timer)
        this.off(method, handler)
      }
      const finish = (value) => {
        if (settled) return
        settled = true
        cleanup()
        resolve(value)
      }
      const handler = (params) => {
        if (predicate && !predicate(params)) return
        finish(params)
      }
      cancel = () => finish(null)
      timer = setTimeout(() => finish(null), timeoutMs)
      this.on(method, handler)
    })
    promise.cancel = cancel
    return promise
  }
}
