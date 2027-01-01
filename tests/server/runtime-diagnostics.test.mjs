import { createServer } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isStreamingResponse } from '../../server/bootstrap/http-access.mjs'

const mocks = vi.hoisted(() => {
  const logger = { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
  logger.child = vi.fn(() => logger)
  return { logger }
})

vi.mock('../../server/utils/logger.mjs', () => ({ logger: mocks.logger }))

const DIAGNOSTICS_ENV_KEYS = [
  'QUICKFORGE_DIAGNOSTICS',
  'QUICKFORGE_DIAGNOSTICS_INTERVAL_MS',
  'QUICKFORGE_DIAGNOSTICS_LAG_WARN_MS',
  'QUICKFORGE_DIAGNOSTICS_SLOW_REQUEST_MS',
]

const savedEnv = {}
for (const key of DIAGNOSTICS_ENV_KEYS) savedEnv[key] = process.env[key]

// The module freezes its env config at evaluation time, so every test loads a
// fresh module instance through vi.resetModules().
function applyEnv(env) {
  for (const key of DIAGNOSTICS_ENV_KEYS) {
    if (env[key] === undefined) delete process.env[key]
    else process.env[key] = env[key]
  }
}

let loaded = null

async function loadDiagnostics(env = {}) {
  applyEnv(env)
  vi.resetModules()
  loaded = await import('../../server/runtime-diagnostics.mjs')
  return loaded
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

afterEach(() => {
  loaded?.stopRuntimeDiagnostics()
  loaded = null
  applyEnv(savedEnv)
  vi.clearAllMocks()
  vi.resetModules()
})

describe('runtime diagnostics', () => {
  it('is enabled by default and exposes a complete snapshot', async () => {
    const diagnostics = await loadDiagnostics()

    expect(diagnostics.isRuntimeDiagnosticsEnabled()).toBe(true)

    const snapshot = diagnostics.getRuntimeDiagnosticsSnapshot({ sockets: 4 })
    expect(snapshot.enabled).toBe(true)
    expect(typeof snapshot.uptimeSec).toBe('number')
    expect(typeof snapshot.generatedAt).toBe('string')
    expect(snapshot.eventLoop).toMatchObject({
      resolutionMs: 20,
      intervalMs: 5000,
      samples: 0,
      lastMs: 0,
      p50Ms: 0,
      p99Ms: 0,
      maxMs: 0,
      meanMs: 0,
      lastSampleAt: null,
    })
    expect(snapshot.http).toMatchObject({
      inFlightCount: 0,
      streamingSettledCount: 0,
      inFlight: [],
      paths: [],
      slowRequests: [],
    })
    expect(snapshot.process.rss).toBeGreaterThan(0)
    expect(snapshot.process.heapUsed).toBeGreaterThan(0)
    expect(snapshot.process.heapTotal).toBeGreaterThan(0)
    expect(typeof snapshot.process.external).toBe('number')
    expect(snapshot.sockets).toBe(4)
    expect(snapshot.thresholds).toEqual({ lagWarnMs: 100, slowRequestMs: 1000 })

    expect(diagnostics.getRuntimeDiagnosticsSnapshot().sockets).toBeNull()
  })

  it('reads sampling interval and thresholds from env', async () => {
    const diagnostics = await loadDiagnostics({
      QUICKFORGE_DIAGNOSTICS_INTERVAL_MS: '250',
      QUICKFORGE_DIAGNOSTICS_LAG_WARN_MS: '40',
      QUICKFORGE_DIAGNOSTICS_SLOW_REQUEST_MS: '25',
    })

    const snapshot = diagnostics.getRuntimeDiagnosticsSnapshot()
    expect(snapshot.eventLoop.intervalMs).toBe(250)
    expect(snapshot.thresholds).toEqual({ lagWarnMs: 40, slowRequestMs: 25 })
  })

  it('falls back to defaults for invalid env values', async () => {
    const diagnostics = await loadDiagnostics({
      QUICKFORGE_DIAGNOSTICS_INTERVAL_MS: 'nope',
      QUICKFORGE_DIAGNOSTICS_LAG_WARN_MS: '-5',
      QUICKFORGE_DIAGNOSTICS_SLOW_REQUEST_MS: 'abc',
    })

    const snapshot = diagnostics.getRuntimeDiagnosticsSnapshot()
    expect(snapshot.eventLoop.intervalMs).toBe(5000)
    expect(snapshot.thresholds).toEqual({ lagWarnMs: 100, slowRequestMs: 1000 })
  })

  it.each(['0', 'false', 'off', 'no'])('is disabled by QUICKFORGE_DIAGNOSTICS=%s', async (value) => {
    const diagnostics = await loadDiagnostics({ QUICKFORGE_DIAGNOSTICS: value })

    expect(diagnostics.isRuntimeDiagnosticsEnabled()).toBe(false)
    expect(diagnostics.getRuntimeDiagnosticsSnapshot()).toEqual({ enabled: false })

    const handle = diagnostics.beginHttpRequest({ method: 'GET', path: '/api/health' })
    expect(handle.id).toBeNull()
    expect(diagnostics.endHttpRequest(handle, { status: 200 })).toBeNull()

    diagnostics.startRuntimeDiagnostics()
    diagnostics.stopRuntimeDiagnostics()
    expect(mocks.logger.warn).not.toHaveBeenCalled()
  })

  it('settles each request handle exactly once', async () => {
    const diagnostics = await loadDiagnostics()

    const handle = diagnostics.beginHttpRequest({ method: 'GET', path: '/api/health' })
    expect(diagnostics.getRuntimeDiagnosticsSnapshot().http.inFlightCount).toBe(1)

    const durationMs = diagnostics.endHttpRequest(handle, { status: 200 })
    expect(durationMs).toBeGreaterThanOrEqual(0)
    expect(diagnostics.endHttpRequest(handle, { status: 500 })).toBeNull()

    const snapshot = diagnostics.getRuntimeDiagnosticsSnapshot()
    expect(snapshot.http.inFlightCount).toBe(0)
    expect(snapshot.http.paths).toHaveLength(1)
    expect(snapshot.http.paths[0]).toMatchObject({
      path: '/api/health',
      count: 1,
      slowCount: 0,
      lastStatus: 200,
    })
  })

  it('reports in-flight requests with elapsed time', async () => {
    const diagnostics = await loadDiagnostics()

    diagnostics.beginHttpRequest({ method: 'POST', path: '/api/agent/chat' })
    await sleep(20)

    const snapshot = diagnostics.getRuntimeDiagnosticsSnapshot()
    expect(snapshot.http.inFlightCount).toBe(1)
    expect(snapshot.http.inFlight).toHaveLength(1)
    expect(snapshot.http.inFlight[0].method).toBe('POST')
    expect(snapshot.http.inFlight[0].path).toBe('/api/agent/chat')
    expect(snapshot.http.inFlight[0].elapsedMs).toBeGreaterThanOrEqual(5)
  })

  it('records slow requests, aggregates normalized paths and logs a warning', async () => {
    const diagnostics = await loadDiagnostics({ QUICKFORGE_DIAGNOSTICS_SLOW_REQUEST_MS: '1' })

    const handle = diagnostics.beginHttpRequest({ method: 'GET', path: '/api/sessions/42/messages' })
    await sleep(5)
    const durationMs = diagnostics.endHttpRequest(handle, { status: 200 })

    expect(durationMs).toBeGreaterThanOrEqual(1)

    const snapshot = diagnostics.getRuntimeDiagnosticsSnapshot()
    expect(snapshot.http.slowRequests).toHaveLength(1)
    expect(snapshot.http.slowRequests[0]).toMatchObject({
      method: 'GET',
      path: '/api/sessions/42/messages',
      status: 200,
      aborted: false,
    })
    expect(snapshot.http.paths).toHaveLength(1)
    expect(snapshot.http.paths[0]).toMatchObject({
      path: '/api/sessions/:id/messages',
      count: 1,
      slowCount: 1,
      lastStatus: 200,
    })

    expect(mocks.logger.warn).toHaveBeenCalledTimes(1)
    const [message, extra] = mocks.logger.warn.mock.calls[0]
    expect(message).toContain('Slow HTTP request GET /api/sessions/42/messages')
    expect(extra).toMatchObject({ method: 'GET', path: '/api/sessions/42/messages', status: 200 })
  })

  it('excludes streaming responses from slow requests and path stats', async () => {
    const diagnostics = await loadDiagnostics({ QUICKFORGE_DIAGNOSTICS_SLOW_REQUEST_MS: '1' })

    const handle = diagnostics.beginHttpRequest({ method: 'GET', path: '/api/agents/abc123def456/stream' })
    await sleep(5)
    const durationMs = diagnostics.endHttpRequest(handle, { status: 200, streaming: true })

    expect(durationMs).toBeGreaterThanOrEqual(1)

    const snapshot = diagnostics.getRuntimeDiagnosticsSnapshot()
    expect(snapshot.http.streamingSettledCount).toBe(1)
    expect(snapshot.http.slowRequests).toEqual([])
    expect(snapshot.http.paths).toEqual([])
    expect(mocks.logger.warn).not.toHaveBeenCalled()
  })

  it('keeps only the 20 most recent slow requests', async () => {
    const diagnostics = await loadDiagnostics({ QUICKFORGE_DIAGNOSTICS_SLOW_REQUEST_MS: '1' })

    for (let i = 0; i < 22; i += 1) {
      const handle = diagnostics.beginHttpRequest({ method: 'GET', path: `/api/sessions/${i}` })
      await sleep(2)
      diagnostics.endHttpRequest(handle, { status: 200 })
    }

    const snapshot = diagnostics.getRuntimeDiagnosticsSnapshot()
    expect(snapshot.http.slowRequests).toHaveLength(20)
    expect(snapshot.http.slowRequests[0].path).toBe('/api/sessions/2')
    expect(snapshot.http.slowRequests[19].path).toBe('/api/sessions/21')
  })

  it('drops new path keys once the 200-key cap is reached', async () => {
    const diagnostics = await loadDiagnostics()

    for (let i = 0; i < 200; i += 1) {
      const handle = diagnostics.beginHttpRequest({ method: 'GET', path: `/api/thing/route-${i}` })
      diagnostics.endHttpRequest(handle, { status: 200 })
    }
    for (let i = 200; i < 205; i += 1) {
      const handle = diagnostics.beginHttpRequest({ method: 'GET', path: `/api/thing/route-${i}` })
      await sleep(5)
      diagnostics.endHttpRequest(handle, { status: 200 })
    }

    const snapshot = diagnostics.getRuntimeDiagnosticsSnapshot()
    expect(snapshot.http.paths).toHaveLength(20)
    for (const entry of snapshot.http.paths) {
      expect(Number(entry.path.split('-')[1])).toBeLessThan(200)
    }
  })

  it('normalizes dynamic path segments', async () => {
    const { normalizePathKey } = await loadDiagnostics()

    expect(normalizePathKey('/api/agents/abc123def456/stream')).toBe('/api/agents/:id/stream')
    expect(normalizePathKey('/api/terminal/sessions/42')).toBe('/api/terminal/sessions/:id')
    expect(normalizePathKey('/api/sessions/3f2504e0-4f89-11d3-9a0c-0305e82c3301/messages')).toBe('/api/sessions/:id/messages')
    expect(normalizePathKey('/api/sessions/42/messages?limit=10')).toBe('/api/sessions/:id/messages')
    expect(normalizePathKey('/api/health')).toBe('/api/health')
    expect(normalizePathKey('/api/agents/live-agent/stream')).toBe('/api/agents/live-agent/stream')
    expect(normalizePathKey('')).toBe('/')
  })

  it('samples event loop lag, warns once per throttle window and stops cleanly', async () => {
    const diagnostics = await loadDiagnostics({
      QUICKFORGE_DIAGNOSTICS_INTERVAL_MS: '50',
      QUICKFORGE_DIAGNOSTICS_LAG_WARN_MS: '0',
    })

    diagnostics.startRuntimeDiagnostics()
    diagnostics.startRuntimeDiagnostics()
    try {
      await sleep(200)

      const snapshot = diagnostics.getRuntimeDiagnosticsSnapshot()
      expect(snapshot.eventLoop.samples).toBeGreaterThan(0)
      expect(typeof snapshot.eventLoop.lastSampleAt).toBe('string')
      expect(snapshot.eventLoop.p99Ms).toBeGreaterThanOrEqual(0)

      const lagWarnings = mocks.logger.warn.mock.calls.filter(([message]) => message === 'Event loop lag high')
      expect(lagWarnings).toHaveLength(1)
      expect(lagWarnings[0][1]).toMatchObject({ intervalMs: 50 })
    } finally {
      diagnostics.stopRuntimeDiagnostics()
      diagnostics.stopRuntimeDiagnostics()
    }
  })
})

async function withInstrumentedServer(diagnostics, handler, run) {
  const server = createServer((req, res) => {
    const diagHandle = diagnostics.beginHttpRequest({ method: req.method, path: req.url })
    res.on('finish', () => {
      diagnostics.endHttpRequest(diagHandle, { status: res.statusCode, streaming: isStreamingResponse(res) })
    })
    res.on('close', () => {
      diagnostics.endHttpRequest(diagHandle, {
        status: res.statusCode,
        streaming: isStreamingResponse(res),
        aborted: !res.writableEnded,
      })
    })
    handler(req, res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    await run(`http://127.0.0.1:${port}`)
  } finally {
    server.closeAllConnections?.()
    await new Promise((resolve) => server.close(resolve))
  }
}

async function waitForInFlightZero(diagnostics, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (diagnostics.getRuntimeDiagnosticsSnapshot().http.inFlightCount === 0) return
    await sleep(10)
  }
}

describe('HTTP streaming exemption with real ServerResponse', () => {
  it('exempts slow SSE and NDJSON responses written via writeHead on normal close and client abort', async () => {
    const diagnostics = await loadDiagnostics({ QUICKFORGE_DIAGNOSTICS_SLOW_REQUEST_MS: '5' })

    await withInstrumentedServer(diagnostics, (req, res) => {
      if (req.url === '/api/agents/events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
        })
        res.flushHeaders()
        res.write(': ping\n\n')
        return
      }
      if (req.url === '/api/ssh/events') {
        res.writeHead(200, { 'Content-Type': 'TEXT/EVENT-STREAM; charset=utf-8' })
        setTimeout(() => {
          if (!res.writableEnded) res.end(': bye\n\n')
        }, 20)
        return
      }
      if (req.url === '/api/side-chat/stream') {
        res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8' })
        setTimeout(() => {
          if (!res.writableEnded) res.end('{"type":"done"}\n')
        }, 20)
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end('{}')
    }, async (baseUrl) => {
      // 1) Long-lived SSE ended by client disconnect (res.on('close') with aborted: true)
      const controller = new AbortController()
      const sseRes = await fetch(`${baseUrl}/api/agents/events`, { signal: controller.signal })
      expect(sseRes.status).toBe(200)
      await sleep(25)
      controller.abort()
      await sseRes.body?.cancel().catch(() => {})

      // 2) SSE ended by server (res.on('finish')), uppercase Content-Type with charset
      const sshRes = await fetch(`${baseUrl}/api/ssh/events`)
      expect(sshRes.status).toBe(200)
      await sshRes.text()

      // 3) NDJSON streaming response via writeHead
      const ndjsonRes = await fetch(`${baseUrl}/api/side-chat/stream`, { method: 'POST' })
      expect(ndjsonRes.status).toBe(200)
      await ndjsonRes.text()

      await waitForInFlightZero(diagnostics)
    })

    const snapshot = diagnostics.getRuntimeDiagnosticsSnapshot()
    expect(snapshot.http.inFlightCount).toBe(0)
    expect(snapshot.http.streamingSettledCount).toBe(3)
    expect(snapshot.http.slowRequests).toEqual([])
    expect(snapshot.http.paths).toEqual([])
    expect(mocks.logger.warn).not.toHaveBeenCalled()
  })

  it('still warns on slow normal JSON HTTP responses written via writeHead', async () => {
    const diagnostics = await loadDiagnostics({ QUICKFORGE_DIAGNOSTICS_SLOW_REQUEST_MS: '5' })

    await withInstrumentedServer(diagnostics, (_req, res) => {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: true }))
      }, 20)
    }, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/projects`)
      expect(response.status).toBe(200)
      await response.json()
      await waitForInFlightZero(diagnostics)
    })

    const snapshot = diagnostics.getRuntimeDiagnosticsSnapshot()
    expect(snapshot.http.streamingSettledCount).toBe(0)
    expect(snapshot.http.slowRequests).toHaveLength(1)
    expect(snapshot.http.slowRequests[0]).toMatchObject({
      method: 'GET',
      path: '/api/projects',
      status: 200,
      aborted: false,
    })

    expect(mocks.logger.warn).toHaveBeenCalledTimes(1)
    const [message, extra] = mocks.logger.warn.mock.calls[0]
    expect(message).toMatch(/^Slow HTTP request GET \/api\/projects \d+ms$/)
    expect(extra).toMatchObject({ method: 'GET', path: '/api/projects', status: 200 })
    expect(extra.durationMs).toBeGreaterThanOrEqual(5)
  })

  it('still warns when an SSE endpoint returns a slow non-SSE JSON error response', async () => {
    const diagnostics = await loadDiagnostics({ QUICKFORGE_DIAGNOSTICS_SLOW_REQUEST_MS: '5' })

    await withInstrumentedServer(diagnostics, (req, res) => {
      setTimeout(() => {
        if (req.url === '/api/agents/events') {
          res.writeHead(503, {
            'content-type': 'application/json; charset=utf-8',
            'x-custom-hint': 'text/event-stream',
          })
          res.end(JSON.stringify({ ok: false, maintenance: true }))
          return
        }
        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ error: 'Not found' }))
      }, 20)
    }, async (baseUrl) => {
      const res503 = await fetch(`${baseUrl}/api/agents/events`)
      expect(res503.status).toBe(503)
      await res503.json()

      const res404 = await fetch(`${baseUrl}/api/agents/missing-session/stream`)
      expect(res404.status).toBe(404)
      await res404.json()

      await waitForInFlightZero(diagnostics)
    })

    const snapshot = diagnostics.getRuntimeDiagnosticsSnapshot()
    expect(snapshot.http.streamingSettledCount).toBe(0)
    expect(snapshot.http.slowRequests).toHaveLength(2)

    expect(mocks.logger.warn).toHaveBeenCalledTimes(2)
    expect(mocks.logger.warn.mock.calls[0][0]).toMatch(/^Slow HTTP request GET \/api\/agents\/events \d+ms$/)
    expect(mocks.logger.warn.mock.calls[0][1]).toMatchObject({
      method: 'GET',
      path: '/api/agents/events',
      status: 503,
    })
    expect(mocks.logger.warn.mock.calls[0][1].durationMs).toBeGreaterThanOrEqual(5)

    expect(mocks.logger.warn.mock.calls[1][0]).toMatch(/^Slow HTTP request GET \/api\/agents\/missing-session\/stream \d+ms$/)
    expect(mocks.logger.warn.mock.calls[1][1]).toMatchObject({
      method: 'GET',
      path: '/api/agents/missing-session/stream',
      status: 404,
    })
    expect(mocks.logger.warn.mock.calls[1][1].durationMs).toBeGreaterThanOrEqual(5)
  })

  it('recognizes streaming content-type from both getHeader and serialized writeHead headers', () => {
    expect(isStreamingResponse({ getHeader: () => 'text/event-stream' })).toBe(true)
    expect(isStreamingResponse({ getHeader: () => 'TEXT/EVENT-STREAM; charset=utf-8' })).toBe(true)
    expect(isStreamingResponse({ getHeader: () => 'application/json' })).toBe(false)
    expect(isStreamingResponse({
      getHeader: () => undefined,
      _header: 'HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\n\r\n',
    })).toBe(true)
    expect(isStreamingResponse({
      getHeader: () => undefined,
      _header: 'HTTP/1.1 503 Service Unavailable\r\nX-Note: text/event-stream\r\nContent-Type: application/json\r\n\r\n',
    })).toBe(false)
    expect(isStreamingResponse(null)).toBe(false)
  })
})

