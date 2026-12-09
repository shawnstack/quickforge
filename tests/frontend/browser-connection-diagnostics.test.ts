import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  DIAGNOSTICS_WARN_THROTTLE_MS,
  formatDiagnosticsReport,
  isTrackedUrl,
  startBrowserConnectionDiagnostics,
  type BrowserConnectionDiagnosticsOptions,
  type BrowserConnectionDiagnosticsSession,
  type DiagnosticsObserverEntryList,
  type DiagnosticsObserverFactory,
  type DiagnosticsResourceEntry,
} from '../../src/lib/browser-connection-diagnostics'

type FakeObserver = {
  callback: (list: DiagnosticsObserverEntryList) => void
  observed: { type: 'resource'; buffered?: boolean }[]
  disconnected: boolean
}

function createFakeObserver() {
  const observers: FakeObserver[] = []
  const factory: DiagnosticsObserverFactory = (callback) => {
    const observer: FakeObserver = { callback, observed: [], disconnected: false }
    observers.push(observer)
    return {
      observe(options) {
        observer.observed.push(options)
      },
      disconnect() {
        observer.disconnected = true
      },
    }
  }
  return {
    factory,
    observers,
    emit(entries: DiagnosticsResourceEntry[]) {
      for (const observer of observers) observer.callback({ getEntries: () => entries })
    },
  }
}

function entry(name: string, startTime: number, requestStart: number, duration: number): DiagnosticsResourceEntry {
  return { name, startTime, requestStart, duration }
}

function silentConsole() {
  return { warn: () => {} }
}

const sessions: BrowserConnectionDiagnosticsSession[] = []

/** 统一注入手动计时器，避免测试进程残留 prune 定时器。 */
function startDiagnostics(options: BrowserConnectionDiagnosticsOptions = {}): BrowserConnectionDiagnosticsSession {
  const session = startBrowserConnectionDiagnostics({
    console: silentConsole(),
    setTimeout: () => 0,
    clearTimeout: () => {},
    ...options,
  })
  sessions.push(session)
  return session
}

async function flushMacrotask() {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

afterEach(() => {
  for (const session of sessions.splice(0)) session.stop()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('formatDiagnosticsReport before start', () => {
  it('未启动时给出启动提示', () => {
    expect(formatDiagnosticsReport()).toContain('采集：未启动')
  })
})

describe('isTrackedUrl', () => {
  it('同源或本机 hostname（不同端口）都命中', () => {
    expect(isTrackedUrl('/api/health', 'http://localhost:5176/')).toBe(true)
    expect(isTrackedUrl('http://localhost:5176/api/health', 'http://localhost:5176/')).toBe(true)
    expect(isTrackedUrl('http://localhost:32176/api/agents')).toBe(true)
    expect(isTrackedUrl('http://127.0.0.1:32176/api/agents')).toBe(true)
    expect(isTrackedUrl('http://[::1]:32176/api/agents')).toBe(true)
  })

  it('跨域、非 http 协议、非法地址与无 base 的相对路径都不命中', () => {
    expect(isTrackedUrl('https://cdn.example.com/x.js', 'http://localhost:5176/')).toBe(false)
    expect(isTrackedUrl('data:text/plain,hello', 'http://localhost:5176/')).toBe(false)
    expect(isTrackedUrl('blob:http://localhost:5176/abc', 'http://localhost:5176/')).toBe(false)
    expect(isTrackedUrl('not a url')).toBe(false)
    expect(isTrackedUrl('')).toBe(false)
    expect(isTrackedUrl('/api/health')).toBe(false)
  })
})

describe('startBrowserConnectionDiagnostics', () => {
  it('采集 resource 条目并在排队超阈值时告警，同 path 30s 内只告警一次', () => {
    const observer = createFakeObserver()
    const warnings: unknown[][] = []
    let clock = 1_000
    const session = startDiagnostics({
      console: {
        warn: (...args: unknown[]) => {
          warnings.push(args)
        },
      },
      performanceObserver: observer.factory,
      now: () => clock,
      fetch: null,
    })

    expect(observer.observers).toHaveLength(1)
    expect(observer.observers[0].observed).toEqual([{ type: 'resource', buffered: true }])

    observer.emit([entry('http://localhost:5176/api/fast', 0, 100, 120)])
    expect(warnings).toHaveLength(0)

    const slow = entry('http://localhost:5176/api/slow', 0, 900, 1_000)
    observer.emit([slow])
    expect(warnings).toHaveLength(1)
    expect(String(warnings[0][0])).toContain('/api/slow')
    expect(String(warnings[0][0])).toContain('排队 900ms')

    observer.emit([slow])
    expect(warnings).toHaveLength(1)

    observer.emit([entry('http://localhost:5176/api/other', 0, 700, 800)])
    expect(warnings).toHaveLength(2)

    clock += DIAGNOSTICS_WARN_THROTTLE_MS
    observer.emit([slow])
    expect(warnings).toHaveLength(3)

    const report = formatDiagnosticsReport()
    expect(report).toContain('采集：运行中')
    expect(report).toContain('in-flight: 0')
    expect(report).toContain('activeLongLived: 0')
    expect(report).toContain('排队超阈值：4 次')
    expect(report).toContain('最大排队：900ms')
    expect(report).toContain('慢排队 top 4')
    expect(report).toContain('/api/slow 排队 900ms')
    expect(report).toContain('慢请求 top 5')
    expect(report).toContain('按路径 top 3')

    session.stop()
    expect(observer.observers[0].disconnected).toBe(true)
    expect(formatDiagnosticsReport()).toContain('采集：已停止')
  })

  it('包装 fetch：统计 in-flight 与常驻长连接，重复 start 幂等，stop 恢复原 fetch', async () => {
    const observer = createFakeObserver()
    let resolveFetch: ((response: Response) => void) | undefined
    const fakeFetch = vi.fn(() => new Promise<Response>((resolve) => {
      resolveFetch = resolve
    }))
    vi.stubGlobal('fetch', fakeFetch)

    let closeStream: (() => void) | undefined
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: 1\n\n'))
        closeStream = () => controller.close()
      },
    })
    const sseResponse = new Response(stream, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } })

    const session = startDiagnostics({ performanceObserver: observer.factory })
    const wrappedFetch = globalThis.fetch
    expect(wrappedFetch).not.toBe(fakeFetch)

    const pending = wrappedFetch('/api/agents/events')
    expect(formatDiagnosticsReport()).toContain('in-flight: 1')

    resolveFetch?.(sseResponse)
    await pending
    expect(formatDiagnosticsReport()).toContain('in-flight: 0')
    expect(formatDiagnosticsReport()).toContain('activeLongLived: 1')

    const secondSession = startDiagnostics({ performanceObserver: observer.factory })
    expect(secondSession).toBe(session)
    expect(globalThis.fetch).toBe(wrappedFetch)
    expect(observer.observers).toHaveLength(1)

    closeStream?.()
    await flushMacrotask()
    expect(formatDiagnosticsReport()).toContain('activeLongLived: 0')

    session.stop()
    expect(globalThis.fetch).toBe(fakeFetch)
  })

  it('包装 EventSource：统计常驻 SSE 连接，close 与 CLOSED 释放，重连中不释放，stop 还原', () => {
    class FakeEventSource {
      static readonly CONNECTING = 0
      static readonly OPEN = 1
      static readonly CLOSED = 2
      readyState = 0
      closed = false
      private listeners = new Map<string, Array<() => void>>()
      constructor(public readonly url: string) {}
      addEventListener(type: string, listener: () => void) {
        const list = this.listeners.get(type) ?? []
        list.push(listener)
        this.listeners.set(type, list)
      }
      close() {
        this.closed = true
        this.readyState = FakeEventSource.CLOSED
      }
      emit(type: string) {
        for (const listener of this.listeners.get(type) ?? []) listener()
      }
    }

    const observer = createFakeObserver()
    vi.stubGlobal('EventSource', FakeEventSource)
    const session = startDiagnostics({
      performanceObserver: observer.factory,
      eventSource: FakeEventSource as unknown as typeof EventSource,
    })
    const Wrapped = globalThis.EventSource
    expect(Wrapped).not.toBe(FakeEventSource)

    const stream = new Wrapped('/api/agents/events') as unknown as FakeEventSource
    expect(formatDiagnosticsReport()).toContain('activeLongLived: 1')

    stream.emit('error')
    expect(formatDiagnosticsReport()).toContain('activeLongLived: 1')

    stream.readyState = FakeEventSource.CLOSED
    stream.emit('error')
    expect(formatDiagnosticsReport()).toContain('activeLongLived: 0')

    const second = new Wrapped('/api/agents/events') as unknown as FakeEventSource
    expect(formatDiagnosticsReport()).toContain('activeLongLived: 1')
    second.close()
    second.close()
    expect(formatDiagnosticsReport()).toContain('activeLongLived: 0')

    session.stop()
    expect(globalThis.EventSource).toBe(FakeEventSource)
  })

  it('普通 JSON 响应不计入常驻长连接，且 fetch 参数透传', async () => {
    const observer = createFakeObserver()
    const fakeFetch = vi.fn(async () => new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fakeFetch)

    startDiagnostics({ performanceObserver: observer.factory })
    const response = await globalThis.fetch('/api/health', { method: 'POST' })

    expect(await response.json()).toEqual({ ok: true })
    expect(fakeFetch).toHaveBeenCalledWith('/api/health', { method: 'POST' })
    expect(formatDiagnosticsReport()).toContain('in-flight: 0')
    expect(formatDiagnosticsReport()).toContain('activeLongLived: 0')
  })

  it('options.fetch 注入时包装注入实现，stop 后还原', async () => {
    const observer = createFakeObserver()
    vi.stubGlobal('fetch', vi.fn())
    const injected = vi.fn(async () => new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }))

    const session = startDiagnostics({ fetch: injected, performanceObserver: observer.factory })
    const wrappedFetch = globalThis.fetch
    expect(wrappedFetch).not.toBe(injected)

    await wrappedFetch('/api/health')
    expect(injected).toHaveBeenCalledTimes(1)
    expect(formatDiagnosticsReport()).toContain('in-flight: 0')

    session.stop()
    expect(globalThis.fetch).toBe(injected)
  })

  it('fetch 不可用时跳过包装且不抛错', () => {
    const observer = createFakeObserver()
    vi.stubGlobal('fetch', undefined)

    const session = startDiagnostics({ performanceObserver: observer.factory })

    expect(globalThis.fetch).toBeUndefined()
    expect(() => session.stop()).not.toThrow()
  })

  it('byPath 有条数上限：prune 时淘汰请求数最少的路径，保留热点', () => {
    const observer = createFakeObserver()
    let clock = 0
    const pruneTimers: Array<() => void> = []
    const session = startDiagnostics({
      performanceObserver: observer.factory,
      fetch: null,
      reportTopLimit: 1_000,
      now: () => clock,
      setTimeout: (handler) => {
        pruneTimers.push(handler)
        return pruneTimers.length
      },
    })

    const hot = ['/api/agents/session-hot/state', '/api/agents/session-hot/messages']
    const cold = Array.from({ length: 205 }, (_, index) => `/api/agents/session-${index}/state`)
    const emit = (path: string) => observer.emit([entry(`http://localhost:5176${path}`, 0, 10, 20)])
    for (const path of cold) emit(path)
    for (const path of hot) for (let i = 0; i < 5; i += 1) emit(path)

    const pathCount = (report: string) => Number(/按路径 top (\d+)/.exec(report)?.[1])
    // Only the per-path section reflects `byPath`; the slow-request section
    // lists raw samples and still mentions evicted paths.
    const pathSection = (report: string) => report.slice(report.indexOf('按路径 top'))
    const runPrune = () => {
      const handler = pruneTimers.shift()
      expect(handler).toBeDefined()
      handler?.()
    }

    expect(pathCount(formatDiagnosticsReport())).toBe(207)

    runPrune()
    let report = pathSection(formatDiagnosticsReport())
    expect(pathCount(report)).toBe(200)
    expect(report).toContain('/api/agents/session-hot/state 次数 5')
    expect(report).toContain('/api/agents/session-hot/messages 次数 5')
    const evicted = [...cold].sort().slice(0, 7)
    expect(evicted).toEqual([
      '/api/agents/session-0/state',
      '/api/agents/session-1/state',
      '/api/agents/session-10/state',
      '/api/agents/session-100/state',
      '/api/agents/session-101/state',
      '/api/agents/session-102/state',
      '/api/agents/session-103/state',
    ])
    for (const path of evicted) expect(report).not.toContain(path)
    for (const path of cold.filter((path) => !evicted.includes(path))) {
      expect(report).toContain(path)
    }

    clock += 60_000
    for (let index = 205; index < 215; index += 1) emit(`/api/agents/session-${index}/state`)
    runPrune()
    report = pathSection(formatDiagnosticsReport())
    expect(pathCount(report)).toBe(200)
    expect(report).toContain('/api/agents/session-hot/state 次数 5')

    session.stop()
  })

  it('VITE_QUICKFORGE_DIAGNOSTICS=0 时 start 直接 no-op', () => {
    vi.stubEnv('VITE_QUICKFORGE_DIAGNOSTICS', '0')
    const observer = createFakeObserver()
    const fakeFetch = vi.fn()
    vi.stubGlobal('fetch', fakeFetch)

    const session = startDiagnostics({ performanceObserver: observer.factory })

    expect(observer.observers).toHaveLength(0)
    expect(globalThis.fetch).toBe(fakeFetch)
    expect(formatDiagnosticsReport()).toContain('采集：已关闭')
    expect(() => session.stop()).not.toThrow()
  })

  it('enabled: false 时同样不采集', () => {
    const observer = createFakeObserver()
    const fakeFetch = vi.fn()
    vi.stubGlobal('fetch', fakeFetch)

    const session = startDiagnostics({ enabled: false, performanceObserver: observer.factory })

    expect(observer.observers).toHaveLength(0)
    expect(globalThis.fetch).toBe(fakeFetch)
    expect(() => session.stop()).not.toThrow()
  })
})

const mainSource = readFileSync(new URL('../../src/main.tsx', import.meta.url), 'utf8')

describe('browser diagnostics source contracts', () => {
  it('main.tsx 在 patchThinkingSelector 之后接线 start 与 window.__quickforgePerf', () => {
    expect(mainSource).toContain('startBrowserConnectionDiagnostics()')
    expect(mainSource).toContain('__quickforgePerf')
    expect(mainSource).toContain('formatDiagnosticsReport()')
    expect(mainSource.indexOf('patchThinkingSelector({ hideSelector: true })')).toBeLessThan(
      mainSource.indexOf('startBrowserConnectionDiagnostics()'),
    )
  })
})
