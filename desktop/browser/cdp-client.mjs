import { EventEmitter } from 'node:events'

const DEFAULT_PROTOCOL_VERSION = '1.3'
const SEND_TIMEOUT_MS = 30_000

export class CdpTimeoutError extends Error {
  constructor(method) {
    super(`CDP command timed out: ${method}`)
    this.name = 'CdpTimeoutError'
    this.method = method
  }
}

export class CdpClient extends EventEmitter {
  constructor(webContents, { protocolVersion = DEFAULT_PROTOCOL_VERSION } = {}) {
    super()
    this.webContents = webContents
    this.protocolVersion = protocolVersion
    this.bound = false
    this.onMessage = (_event, method, params) => this.emit(method, params)
    this.onDetach = (_event, reason) => {
      this.emit('detach', { reason })
    }
  }

  get attached() {
    if (!this.webContents || this.webContents.isDestroyed()) return false
    return this.webContents.debugger.isAttached()
  }

  unbindListeners() {
    if (!this.bound || !this.webContents) return
    const dbg = this.webContents.debugger
    const remove = dbg?.off?.bind(dbg) || dbg?.removeListener?.bind(dbg)
    if (remove) {
      remove('message', this.onMessage)
      remove('detach', this.onDetach)
    }
    this.bound = false
  }

  attach() {
    if (this.attached) return true
    if (!this.webContents || this.webContents.isDestroyed()) {
      throw new Error('Browser view is not available for debugging')
    }
    this.webContents.debugger.attach(this.protocolVersion)
    if (!this.bound) {
      this.webContents.debugger.on('message', this.onMessage)
      this.webContents.debugger.on('detach', this.onDetach)
      this.bound = true
    }
    return true
  }

  detach() {
    if (!this.attached) {
      this.unbindListeners()
      return false
    }
    try {
      this.webContents.debugger.detach()
    } finally {
      this.unbindListeners()
    }
    return true
  }

  async send(method, params = {}) {
    if (!this.attached) this.attach()
    let timer
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new CdpTimeoutError(method)), SEND_TIMEOUT_MS)
    })
    let result
    try {
      result = await Promise.race([
        this.webContents.debugger.sendCommand(method, params),
        timeout,
      ])
    } catch (error) {
      if (error instanceof CdpTimeoutError) {
        try {
          this.detach()
        } catch {
          this.unbindListeners()
        }
        throw error
      }
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`CDP ${method} failed: ${message}`, { cause: error })
    } finally {
      clearTimeout(timer)
    }
    return result
  }

  /** 等待某个 CDP 事件；超时返回 null，不抛错；返回 Promise 附带 cancel() 便于调用方提前清理定时器。 */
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
