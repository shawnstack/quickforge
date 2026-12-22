import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CdpClient, CdpTimeoutError } from '../../server/browser/cdp-client.mjs'

class FakeWebSocket extends EventEmitter {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3

  constructor(url) {
    super()
    this.url = url
    this.readyState = FakeWebSocket.CONNECTING
    this.sent = []
    this.closed = false
    FakeWebSocket.instances.push(this)
  }

  open() {
    this.readyState = FakeWebSocket.OPEN
    this.emit('open')
  }

  send(raw) {
    this.sent.push(JSON.parse(raw))
  }

  receive(payload) {
    this.emit('message', JSON.stringify(payload))
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.readyState = FakeWebSocket.CLOSED
    this.emit('close', 1000, Buffer.from('closed'))
  }

  terminate() {
    this.close()
  }
}

FakeWebSocket.instances = []

describe('server browser CdpClient', () => {
  afterEach(() => {
    FakeWebSocket.instances = []
    vi.useRealTimers()
  })

  it('connects idempotently, resolves JSON-RPC responses, and emits CDP events', async () => {
    const client = new CdpClient('ws://127.0.0.1:9222/devtools/page/1', { WebSocketImpl: FakeWebSocket })
    const attaching = client.attach()
    const ws = FakeWebSocket.instances[0]
    ws.open()
    await attaching
    expect(client.attached).toBe(true)

    const events = []
    client.on('Page.frameNavigated', (params) => events.push(params))

    const pending = client.send('Page.navigate', { url: 'https://example.com' })
    expect(ws.sent).toHaveLength(1)
    expect(ws.sent[0]).toMatchObject({ method: 'Page.navigate', params: { url: 'https://example.com' } })
    ws.receive({ id: ws.sent[0].id, result: { frameId: 'F1' } })
    await expect(pending).resolves.toEqual({ frameId: 'F1' })

    ws.receive({ method: 'Page.frameNavigated', params: { frame: { id: 'F1', url: 'https://example.com' } } })
    expect(events).toEqual([{ frame: { id: 'F1', url: 'https://example.com' } }])
  })

  it('detaches and throws CdpTimeoutError when a command times out', async () => {
    vi.useFakeTimers()
    const client = new CdpClient('ws://127.0.0.1:9222/devtools/page/2', {
      WebSocketImpl: FakeWebSocket,
      sendTimeoutMs: 1_000,
    })
    const attaching = client.attach()
    FakeWebSocket.instances[0].open()
    await attaching

    const stuck = client.send('Page.enable')
    const assertion = expect(stuck).rejects.toBeInstanceOf(CdpTimeoutError)
    await vi.advanceTimersByTimeAsync(1_100)
    await assertion
    expect(client.attached).toBe(false)
  })

  it('rejects pending requests and emits detach when the socket closes unexpectedly', async () => {
    const client = new CdpClient('ws://127.0.0.1:9222/devtools/page/3', { WebSocketImpl: FakeWebSocket })
    const attaching = client.attach()
    const ws = FakeWebSocket.instances[0]
    ws.open()
    await attaching

    const detached = []
    client.on('detach', (info) => detached.push(info))

    const inflight = client.send('Runtime.evaluate', { expression: '1+1' })
    ws.close()
    await expect(inflight).rejects.toThrow(/disconnected/i)
    expect(detached).toHaveLength(1)
  })

  it('supports waitForEvent predicate matching and explicit cancel', async () => {
    const client = new CdpClient('ws://127.0.0.1:9222/devtools/page/4', { WebSocketImpl: FakeWebSocket })
    const waiter = client.waitForEvent('Page.loadEventFired', {
      timeoutMs: 5_000,
      predicate: (p) => p.timestamp === 42,
    })
    client.emit('Page.loadEventFired', { timestamp: 1 })
    client.emit('Page.loadEventFired', { timestamp: 42 })
    await expect(waiter).resolves.toEqual({ timestamp: 42 })

    const cancelled = client.waitForEvent('Page.loadEventFired', { timeoutMs: 5_000 })
    cancelled.cancel()
    await expect(cancelled).resolves.toBeNull()
  })
})
