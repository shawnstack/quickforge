import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSessionStream, mocks, resetSseMocks, TestEventEmitter } from '../helpers/routes-agent-test-helpers.mjs'

describe('agent SSE connection lifecycle and split-session frames', () => {
  beforeEach(() => {
    resetSseMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('logs session SSE event write failure without payload and cleans up', async () => {
    const eventBus = new TestEventEmitter()
    mocks.getSessionEventBus.mockReturnValue(eventBus)
    mocks.tryAcquireSse.mockReturnValue(true)
    mocks.getSessionState.mockReturnValue(null)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const req = new TestEventEmitter()
    req.method = 'GET'
    req.headers = {}
    const sensitivePayload = 'sensitive-sse-event-payload'
    const res = new TestEventEmitter()
    res.writableEnded = false
    res.writeHead = vi.fn()
    res.write = vi.fn(() => { throw new Error('socket write failed') })
    res.end = vi.fn(() => { res.writableEnded = true })

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/session-write-failure/stream'))
    eventBus.emit('agent_event', { type: 'message_end', content: sensitivePayload })
    res.emit('error', new TypeError('repeated response error'))
    req.emit('error', new Error('request error after cleanup'))
    req.emit('close')

    expect(mocks.releaseSse).toHaveBeenCalledTimes(1)
    expect(mocks.releaseSse).toHaveBeenCalledWith('session-write-failure')
    expect(eventBus.listenerCount('agent_event')).toBe(0)
    expect(res.end).toHaveBeenCalledTimes(1)
    expect(mocks.logger.warn).toHaveBeenCalledTimes(1)
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      'Session agent SSE connection failure',
      expect.objectContaining({
        streamScope: 'session',
        sessionId: 'session-write-failure',
        failureType: 'event_write_failed',
        errorName: 'Error',
      }),
    )
    expect(JSON.stringify(mocks.logger.warn.mock.calls)).not.toContain(sensitivePayload)
  })

  it('logs one global SSE failure and cleans up once across repeated error paths', async () => {
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const req = new TestEventEmitter()
    req.method = 'GET'
    req.headers = {}
    const res = new TestEventEmitter()
    res.writableEnded = false
    res.writeHead = vi.fn()
    res.flushHeaders = vi.fn()
    res.write = vi.fn()
    res.end = vi.fn(() => { res.writableEnded = true })

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/events'))
    expect(mocks.agentEvents.listenerCount('agent_event')).toBe(1)
    res.emit('error', new Error('socket error with private payload'))
    res.emit('error', new TypeError('repeated socket error'))
    req.emit('error', new Error('request error after cleanup'))
    req.emit('close')

    expect(mocks.agentEvents.listenerCount('agent_event')).toBe(0)
    expect(res.end).toHaveBeenCalledTimes(1)
    expect(mocks.logger.warn).toHaveBeenCalledTimes(1)
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      'Global agent SSE connection failure',
      expect.objectContaining({ streamScope: 'global', failureType: 'response_socket_error', errorName: 'Error' }),
    )
    expect(JSON.stringify(mocks.logger.warn.mock.calls)).not.toContain('private payload')
  })

  it('sends a lightweight initial state frame for split sessions on SSE connect', async () => {
    const { EventEmitter } = await import('node:events')
    const eventBus = new EventEmitter()
    eventBus.setMaxListeners(100)
    mocks.getSessionEventBus.mockReturnValue(eventBus)
    mocks.tryAcquireSse.mockReturnValue(true)
    mocks.touchSession.mockReturnValue(undefined)
    mocks.getSessionState.mockReturnValue({
      sessionId: 'session-1',
      messageStorage: 'split',
      messages: [{ role: 'user', content: 'a' }, { role: 'user', content: 'b' }],
      stateVersion: 2,
    })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const chunks = []
    const req = new EventEmitter()
    req.method = 'GET'
    req.headers = {}
    const res = {
      writableEnded: false,
      writeHead() {},
      write(chunk) { chunks.push(chunk) },
      end() { this.writableEnded = true },
      on() {},
    }

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/session-1/stream'))
    req.emit('close')

    expect(mocks.releaseSse).toHaveBeenCalledTimes(1)
    expect(mocks.logger.warn).not.toHaveBeenCalled()
    const frame = chunks.join('')
    expect(frame).toContain('event: state')
    expect(frame).not.toContain('"messages"')
    expect(frame).toContain('"messagesSummary":{"count":2}')
    expect(frame).toContain('"stateVersion":2')
  })

  it('aborts session SSE setup without acquiring lock or listeners when client disconnects during restoreAgent', async () => {
    vi.useFakeTimers()
    const eventBus = new TestEventEmitter()
    const connected = new Set()
    let resolveRestore
    mocks.getSessionEventBus.mockReturnValue(null)
    mocks.restoreAgent.mockImplementation(() => new Promise((resolve) => {
      resolveRestore = resolve
    }))
    mocks.tryAcquireSse.mockImplementation((id) => {
      if (connected.has(id)) return false
      connected.add(id)
      return true
    })
    mocks.releaseSse.mockImplementation((id) => {
      connected.delete(id)
    })
    const { isSseConnected } = await import('../../../server/agent-manager.mjs')
    isSseConnected.mockImplementation((id) => connected.has(id))
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')

    const req = new TestEventEmitter()
    req.method = 'GET'
    req.headers = {}
    req.destroyed = false
    const res = new TestEventEmitter()
    res.destroyed = false
    res.closed = false
    res.writableEnded = false
    res.writeHead = vi.fn()
    res.write = vi.fn()
    res.end = vi.fn(() => { res.writableEnded = true })

    const pending = handleAgentApi(req, res, new URL('http://localhost/api/agents/session-early-disconnect/stream'))
    req.destroyed = true
    res.destroyed = true
    req.emit('close')
    res.emit('close')
    resolveRestore({ eventBus })
    await pending

    expect(isSseConnected('session-early-disconnect')).toBe(false)
    expect(mocks.tryAcquireSse).not.toHaveBeenCalled()
    expect(res.writeHead).not.toHaveBeenCalled()
    expect(eventBus.listenerCount('agent_event')).toBe(0)
    vi.advanceTimersByTime(15_000)
    expect(res.write).not.toHaveBeenCalled()
  })

  it('releases SSE lock on init failure after acquire and cleans up idempotently on res close', async () => {
    vi.useFakeTimers()
    const eventBus = new TestEventEmitter()
    const connected = new Set()
    mocks.getSessionEventBus.mockReturnValue(eventBus)
    mocks.getSessionState.mockReturnValue(null)
    mocks.tryAcquireSse.mockImplementation((id) => {
      if (connected.has(id)) return false
      connected.add(id)
      return true
    })
    mocks.releaseSse.mockImplementation((id) => {
      connected.delete(id)
    })
    const { isSseConnected } = await import('../../../server/agent-manager.mjs')
    isSseConnected.mockImplementation((id) => connected.has(id))
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')

    mocks.touchSession.mockImplementationOnce(() => {
      throw new Error('touch failed')
    })
    const failReq = new TestEventEmitter()
    failReq.method = 'GET'
    failReq.headers = {}
    const failRes = new TestEventEmitter()
    failRes.writableEnded = false
    failRes.writeHead = vi.fn()
    failRes.write = vi.fn()
    failRes.end = vi.fn(() => { failRes.writableEnded = true })

    await handleAgentApi(failReq, failRes, new URL('http://localhost/api/agents/session-init-fail/stream'))
    expect(isSseConnected('session-init-fail')).toBe(false)
    expect(mocks.releaseSse).toHaveBeenCalledTimes(1)
    expect(eventBus.listenerCount('agent_event')).toBe(0)
    expect(failRes.end).toHaveBeenCalledTimes(1)

    const req = new TestEventEmitter()
    req.method = 'GET'
    req.headers = {}
    const res = new TestEventEmitter()
    res.writableEnded = false
    res.writeHead = vi.fn()
    res.write = vi.fn()
    res.end = vi.fn(() => { res.writableEnded = true })

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/session-res-close/stream'))
    expect(isSseConnected('session-res-close')).toBe(true)
    expect(eventBus.listenerCount('agent_event')).toBe(1)

    res.emit('close')
    expect(isSseConnected('session-res-close')).toBe(false)
    expect(mocks.releaseSse).toHaveBeenCalledTimes(2)
    expect(eventBus.listenerCount('agent_event')).toBe(0)
    req.emit('close')
    expect(mocks.releaseSse).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(15_000)
    expect(res.write).not.toHaveBeenCalled()
  })
})

describe('agent global events stream', () => {
  beforeEach(() => {
    resetSseMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('flushes SSE headers immediately and detaches listeners on close', async () => {
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const { agentEvents } = await import('../../../server/agent-manager.mjs')
    const req = new Readable({ read() {} })
    req.method = 'GET'
    req.headers = {}
    const res = {
      status: 0,
      headers: null,
      flushed: false,
      writableEnded: false,
      writeHead(status, headers) { this.status = status; this.headers = headers },
      flushHeaders() { this.flushed = true },
      write() {},
      end() { this.writableEnded = true },
      on() {},
    }

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/events'), {})

    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe('text/event-stream')
    expect(res.flushed).toBe(true)
    expect(agentEvents.listenerCount('agent_event')).toBe(1)

    req.emit('close')
    expect(agentEvents.listenerCount('agent_event')).toBe(0)
    expect(res.writableEnded).toBe(true)
    expect(mocks.logger.warn).not.toHaveBeenCalled()
  })

  it('cleans up and avoids subscribing when Last-Event-ID replay throws on first write', async () => {
    vi.useFakeTimers()
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const { globalEventLog } = await import('../../../server/event-log.mjs')
    globalEventLog.reset()
    const seq1 = globalEventLog.publish('s1', { type: 'message_end', sessionId: 's1' })
    globalEventLog.publish('s1', { type: 'agent_end', sessionId: 's1' })

    const req = new TestEventEmitter()
    req.method = 'GET'
    req.headers = { 'last-event-id': String(seq1) }
    const res = new TestEventEmitter()
    res.writableEnded = false
    res.writeHead = vi.fn()
    res.flushHeaders = vi.fn()
    res.write = vi.fn(() => { throw new Error('replay write failed') })
    res.end = vi.fn(() => { res.writableEnded = true })

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/events'))

    expect(mocks.agentEvents.listenerCount('agent_event')).toBe(0)
    expect(res.end).toHaveBeenCalledTimes(1)
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      'Global agent SSE connection failure',
      expect.objectContaining({ streamScope: 'global', failureType: 'replay_failed', errorName: 'Error' }),
    )
    const writesAfterFailure = res.write.mock.calls.length
    vi.advanceTimersByTime(15_000)
    expect(res.write).toHaveBeenCalledTimes(writesAfterFailure)
    globalEventLog.reset()
  })

  it('exits immediately if global stream is already closed and cleans up on res close', async () => {
    vi.useFakeTimers()
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')

    const closedReq = new TestEventEmitter()
    closedReq.method = 'GET'
    closedReq.headers = {}
    closedReq.destroyed = true
    const closedRes = new TestEventEmitter()
    closedRes.writableEnded = false
    closedRes.writeHead = vi.fn()
    closedRes.flushHeaders = vi.fn()
    closedRes.write = vi.fn()
    closedRes.end = vi.fn()

    await handleAgentApi(closedReq, closedRes, new URL('http://localhost/api/agents/events'))
    expect(closedRes.writeHead).not.toHaveBeenCalled()
    expect(mocks.agentEvents.listenerCount('agent_event')).toBe(0)

    const req = new TestEventEmitter()
    req.method = 'GET'
    req.headers = {}
    const res = new TestEventEmitter()
    res.writableEnded = false
    res.writeHead = vi.fn()
    res.flushHeaders = vi.fn()
    res.write = vi.fn()
    res.end = vi.fn(() => { res.writableEnded = true })

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/events'))
    expect(mocks.agentEvents.listenerCount('agent_event')).toBe(1)

    res.emit('close')
    expect(mocks.agentEvents.listenerCount('agent_event')).toBe(0)
    expect(res.end).toHaveBeenCalledTimes(1)
    req.emit('close')
    expect(res.end).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(15_000)
    expect(res.write).not.toHaveBeenCalled()
  })
})

describe('SSE streaming throttle and backpressure', () => {
  beforeEach(() => {
    resetSseMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('coalesces message_update frames inside the throttle window to the last one', async () => {
    vi.useFakeTimers()
    const { createSseUpdateThrottle, SSE_MESSAGE_UPDATE_THROTTLE_MS } = await import('../../../server/routes/agent.mjs')
    const frames = []
    const throttle = createSseUpdateThrottle({ write: (event) => frames.push(event) })

    throttle.push({ type: 'message_update', seq: 1 })
    throttle.push({ type: 'message_update', seq: 2 })
    throttle.push({ type: 'message_update', seq: 3 })
    expect(frames).toEqual([])

    vi.advanceTimersByTime(SSE_MESSAGE_UPDATE_THROTTLE_MS - 1)
    expect(frames).toEqual([])
    vi.advanceTimersByTime(1)
    expect(frames.map((event) => event.seq)).toEqual([3])

    throttle.dispose()
  })

  it('coalesces message_update and tool_execution_update into separate slots', async () => {
    vi.useFakeTimers()
    const { createSseUpdateThrottle, SSE_MESSAGE_UPDATE_THROTTLE_MS } = await import('../../../server/routes/agent.mjs')
    const frames = []
    const throttle = createSseUpdateThrottle({ write: (event) => frames.push(event) })

    throttle.push({ type: 'message_update', seq: 1 })
    throttle.push({ type: 'tool_execution_update', seq: 2 })
    throttle.push({ type: 'message_update', seq: 3 })
    throttle.push({ type: 'tool_execution_update', seq: 4 })
    expect(frames).toEqual([])

    vi.advanceTimersByTime(SSE_MESSAGE_UPDATE_THROTTLE_MS)
    expect(frames.map((event) => `${event.type}:${event.seq}`)).toEqual([
      'message_update:3',
      'tool_execution_update:4',
    ])

    throttle.push({ type: 'message_update', seq: 5 })
    throttle.push({ type: 'message_end', seq: 6 })
    expect(frames.map((event) => event.seq)).toEqual([3, 4, 5, 6])

    throttle.dispose()
  })

  it('flushes the pending message_update before writing message_end', async () => {
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const { eventBus, req, res, chunks } = createSessionStream()

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/session-throttle/stream'))

    eventBus.emit('agent_event', { type: 'message_update', seq: 1 })
    eventBus.emit('agent_event', { type: 'message_update', seq: 2 })
    eventBus.emit('agent_event', { type: 'message_end', seq: 2 })

    const frame = chunks.join('')
    const updateIndex = frame.indexOf('event: message_update')
    const endIndex = frame.indexOf('event: message_end')
    expect(updateIndex).toBeGreaterThan(-1)
    expect(endIndex).toBeGreaterThan(updateIndex)
    expect(frame).not.toContain('"seq":1')
    expect(frame).toContain('"seq":2')
    expect(mocks.logger.warn).not.toHaveBeenCalled()

    req.emit('close')
  })

  it('drops droppable frames above the writableLength threshold but always keeps terminal frames', async () => {
    vi.useFakeTimers()
    const { handleAgentApi, SSE_BACKPRESSURE_BYTES, SSE_MESSAGE_UPDATE_THROTTLE_MS } = await import('../../../server/routes/agent.mjs')
    const { eventBus, req, res, chunks } = createSessionStream()

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/session-throttle/stream'))

    res.writableLength = 0
    eventBus.emit('agent_event', { type: 'message_update', seq: 1 })
    vi.advanceTimersByTime(SSE_MESSAGE_UPDATE_THROTTLE_MS)
    expect(chunks.join('')).toContain('event: message_update')

    chunks.length = 0
    res.writableLength = SSE_BACKPRESSURE_BYTES + 1
    eventBus.emit('agent_event', { type: 'message_update', seq: 2 })
    vi.advanceTimersByTime(SSE_MESSAGE_UPDATE_THROTTLE_MS)
    eventBus.emit('agent_event', { type: 'tool_execution_update', seq: 2 })
    expect(chunks).toEqual([])

    eventBus.emit('agent_event', { type: 'message_end', seq: 2 })
    eventBus.emit('agent_event', { type: 'agent_end', seq: 2 })

    const frame = chunks.join('')
    expect(frame).not.toContain('event: message_update')
    expect(frame).not.toContain('event: tool_execution_update')
    expect(frame).toContain('event: message_end')
    expect(frame).toContain('event: agent_end')

    req.emit('close')
  })

  it('disposes the pending throttle timer on cleanup without writing after close', async () => {
    vi.useFakeTimers()
    const { handleAgentApi, SSE_MESSAGE_UPDATE_THROTTLE_MS } = await import('../../../server/routes/agent.mjs')
    const { eventBus, req, res, chunks } = createSessionStream()

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/session-throttle/stream'))
    eventBus.emit('agent_event', { type: 'message_update', seq: 1 })
    expect(chunks).toEqual([])

    req.emit('close')
    vi.advanceTimersByTime(SSE_MESSAGE_UPDATE_THROTTLE_MS * 4)

    expect(chunks).toEqual([])
    expect(res.end).toHaveBeenCalledTimes(1)
    expect(eventBus.listenerCount('agent_event')).toBe(0)
  })

  it('throttles the global agent stream through the same writer', async () => {
    vi.useFakeTimers()
    const { handleAgentApi, SSE_MESSAGE_UPDATE_THROTTLE_MS } = await import('../../../server/routes/agent.mjs')
    const req = new TestEventEmitter()
    req.method = 'GET'
    req.headers = {}
    const chunks = []
    const res = new TestEventEmitter()
    res.writableEnded = false
    res.writableLength = 0
    res.writeHead = vi.fn()
    res.flushHeaders = vi.fn()
    res.write = vi.fn((chunk) => { chunks.push(chunk) })
    res.end = vi.fn(() => { res.writableEnded = true })

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/events'))
    mocks.agentEvents.emit('agent_event', { type: 'message_update', seq: 1 })
    mocks.agentEvents.emit('agent_event', { type: 'message_update', seq: 2 })
    expect(chunks).toEqual([])

    vi.advanceTimersByTime(SSE_MESSAGE_UPDATE_THROTTLE_MS)
    expect(chunks.join('')).toContain('"seq":2')
    expect(chunks.join('')).not.toContain('"seq":1')

    req.emit('close')
  })

  it('projects attachment bytes out of wire frames', async () => {
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const req = new TestEventEmitter()
    req.method = 'GET'
    req.headers = {}
    const chunks = []
    const res = new TestEventEmitter()
    res.writableEnded = false
    res.writableLength = 0
    res.writeHead = vi.fn()
    res.flushHeaders = vi.fn()
    res.write = vi.fn((chunk) => { chunks.push(chunk) })
    res.end = vi.fn(() => { res.writableEnded = true })

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/events'))
    mocks.agentEvents.emit('agent_event', {
      type: 'message_end',
      sessionId: 'session-1',
      message: {
        role: 'user-with-attachments',
        content: 'look',
        attachments: [{ id: 'a1', type: 'image', mimeType: 'image/png', content: 'AAAA', preview: 'AAAA' }],
      },
    })

    const frame = chunks.join('')
    expect(frame).toContain('/api/sessions/session-1/attachments/a1')
    expect(frame).not.toContain('"content":"AAAA"')

    req.emit('close')
  })

  it('tracks active global SSE client count accurately across connect, failed init, and repeated close/error events', async () => {
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const { getActiveGlobalSseClientCount } = await import('../../../server/routes/agent/stream.mjs')

    expect(getActiveGlobalSseClientCount()).toBe(0)

    const createClient = () => {
      const req = new TestEventEmitter()
      req.method = 'GET'
      req.headers = {}
      const res = new TestEventEmitter()
      res.writableEnded = false
      res.writeHead = vi.fn()
      res.flushHeaders = vi.fn()
      res.write = vi.fn()
      res.end = vi.fn(() => { res.writableEnded = true })
      return { req, res }
    }

    const failedInit = createClient()
    failedInit.res.writeHead = vi.fn(() => { throw new Error('writeHead failed') })
    await handleAgentApi(failedInit.req, failedInit.res, new URL('http://localhost/api/agents/events'))
    expect(getActiveGlobalSseClientCount()).toBe(0)

    const first = createClient()
    const second = createClient()
    await handleAgentApi(first.req, first.res, new URL('http://localhost/api/agents/events'))
    expect(getActiveGlobalSseClientCount()).toBe(1)

    await handleAgentApi(second.req, second.res, new URL('http://localhost/api/agents/events'))
    expect(getActiveGlobalSseClientCount()).toBe(2)

    first.res.emit('error', new Error('socket reset'))
    first.res.emit('close')
    first.req.emit('close')
    expect(getActiveGlobalSseClientCount()).toBe(1)

    second.req.emit('close')
    second.res.emit('close')
    expect(getActiveGlobalSseClientCount()).toBe(0)
  })
})
