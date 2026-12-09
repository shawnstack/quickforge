const DIAGNOSTICS_SLOW_QUEUE_MS = 500
export const DIAGNOSTICS_WARN_THROTTLE_MS = 30_000
const DIAGNOSTICS_SLOW_SAMPLE_LIMIT = 50
const DIAGNOSTICS_REPORT_TOP_LIMIT = 5
const DIAGNOSTICS_WARN_PRUNE_INTERVAL_MS = 60_000
const DIAGNOSTICS_PATH_STAT_LIMIT = 200

const FETCH_WRAPPED_FLAG = '__quickforgeConnectionDiagnostics'
const instrumentedEventSources = new WeakSet<object>()
const LONG_LIVED_CONTENT_TYPES = ['text/event-stream', 'application/x-ndjson']
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

export type DiagnosticsResourceEntry = {
  name: string
  startTime: number
  requestStart: number
  duration: number
}

type DiagnosticsSample = {
  path: string
  url: string
  queueMs: number
  durationMs: number
}

type DiagnosticsPathStat = {
  path: string
  count: number
  totalMs: number
  maxQueueMs: number
  maxDurationMs: number
}

/** 是否采集：同源，或 hostname 为 localhost / 127.0.0.1 / ::1。 */
export function isTrackedUrl(url: string, base?: string): boolean {
  if (typeof url !== 'string' || url.length === 0) return false

  let target: URL
  try {
    target = base ? new URL(url, base) : new URL(url)
  } catch {
    return false
  }

  if (target.protocol !== 'http:' && target.protocol !== 'https:') return false
  if (LOCAL_HOSTNAMES.has(target.hostname)) return true
  if (!base) return false

  try {
    return new URL(base).origin === target.origin
  } catch {
    return false
  }
}

type DiagnosticsConsole = {
  warn: (...args: unknown[]) => void
}

export type DiagnosticsObserverEntryList = {
  getEntries(): readonly unknown[]
}

type DiagnosticsObserverHandle = {
  observe(options: { type: 'resource'; buffered?: boolean }): void
  disconnect(): void
}

export type DiagnosticsObserverFactory = (
  callback: (list: DiagnosticsObserverEntryList) => void,
) => DiagnosticsObserverHandle | null

export type BrowserConnectionDiagnosticsOptions = {
  enabled?: boolean
  base?: string
  slowQueueMs?: number
  warnThrottleMs?: number
  slowSampleLimit?: number
  reportTopLimit?: number
  performance?: { now(): number }
  performanceObserver?: DiagnosticsObserverFactory | null
  fetch?: typeof fetch | null
  eventSource?: typeof EventSource | null
  console?: DiagnosticsConsole
  setTimeout?: (handler: () => void, timeoutMs: number) => number
  clearTimeout?: (handle: number) => void
  now?: () => number
  isTracked?: (url: string) => boolean
}

export type BrowserConnectionDiagnosticsSession = {
  stop(): void
}

type DiagnosticsState = {
  enabled: boolean
  running: boolean
  slowQueueMs: number
  warnThrottleMs: number
  slowSampleLimit: number
  reportTopLimit: number
  totalEntries: number
  trackedEntries: number
  queueWarnCount: number
  maxQueueMs: number
  inFlight: number
  activeLongLived: number
  slowQueue: DiagnosticsSample[]
  slowRequests: DiagnosticsSample[]
  byPath: Map<string, DiagnosticsPathStat>
  warnedAt: Map<string, number>
}

let activeState: DiagnosticsState | null = null
let activeSession: BrowserConnectionDiagnosticsSession | null = null

const NOOP_SESSION: BrowserConnectionDiagnosticsSession = {
  stop: () => {
    // 采集关闭时无需清理
  },
}

/** 采集开关：`VITE_QUICKFORGE_DIAGNOSTICS=0` 关闭。 */
function isBrowserDiagnosticsEnabled(): boolean {
  return import.meta.env?.VITE_QUICKFORGE_DIAGNOSTICS !== '0'
}

/**
 * 启动采集：PerformanceObserver 监听 resource 条目 + 包装 fetch 统计连接。
 * 重复调用复用同一会话（fetch 包装幂等）。
 */
export function startBrowserConnectionDiagnostics(
  options: BrowserConnectionDiagnosticsOptions = {},
): BrowserConnectionDiagnosticsSession {
  if (activeSession) return activeSession

  const enabled = options.enabled ?? isBrowserDiagnosticsEnabled()
  if (!enabled) return NOOP_SESSION

  const consoleImpl = options.console ?? globalThis.console
  const performanceImpl = options.performance ?? globalThis.performance
  const now =
    options.now ??
    (() => (performanceImpl && typeof performanceImpl.now === 'function' ? performanceImpl.now() : Date.now()))
  const schedule = options.setTimeout ?? defaultSchedule
  const cancel = options.clearTimeout ?? ((handle: number) => globalThis.clearTimeout(handle))
  const base = options.base ?? (typeof globalThis.location === 'undefined' ? undefined : globalThis.location.href)
  const isTracked = options.isTracked ?? ((url: string) => isTrackedUrl(url, base))

  const state: DiagnosticsState = {
    enabled: true,
    running: true,
    slowQueueMs: options.slowQueueMs ?? DIAGNOSTICS_SLOW_QUEUE_MS,
    warnThrottleMs: options.warnThrottleMs ?? DIAGNOSTICS_WARN_THROTTLE_MS,
    slowSampleLimit: options.slowSampleLimit ?? DIAGNOSTICS_SLOW_SAMPLE_LIMIT,
    reportTopLimit: options.reportTopLimit ?? DIAGNOSTICS_REPORT_TOP_LIMIT,
    totalEntries: 0,
    trackedEntries: 0,
    queueWarnCount: 0,
    maxQueueMs: 0,
    inFlight: 0,
    activeLongLived: 0,
    slowQueue: [],
    slowRequests: [],
    byPath: new Map<string, DiagnosticsPathStat>(),
    warnedAt: new Map<string, number>(),
  }
  activeState = state

  // --- resource 条目：排队时长采集与告警 ---------------------------------
  const handleEntry = (raw: unknown) => {
    const entry = raw as Partial<DiagnosticsResourceEntry> | null | undefined
    if (
      !entry ||
      typeof entry.name !== 'string' ||
      typeof entry.startTime !== 'number' ||
      typeof entry.duration !== 'number'
    ) {
      return
    }

    state.totalEntries += 1
    if (!isTracked(entry.name)) return
    state.trackedEntries += 1

    const sample = toSample({
      name: entry.name,
      startTime: entry.startTime,
      duration: entry.duration,
      requestStart: typeof entry.requestStart === 'number' ? entry.requestStart : 0,
    })

    state.maxQueueMs = Math.max(state.maxQueueMs, sample.queueMs)
    accumulatePathStat(state.byPath, sample)
    insertTopSample(state.slowRequests, sample, state.reportTopLimit, durationMetric)

    if (sample.queueMs >= state.slowQueueMs) {
      state.queueWarnCount += 1
      state.slowQueue.push(sample)
      if (state.slowQueue.length > state.slowSampleLimit) state.slowQueue.shift()
      warnSlowQueue(state, sample, consoleImpl, now())
    }
  }

  const observerFactory = options.performanceObserver === undefined ? createDefaultObserverFactory() : options.performanceObserver
  let observer: DiagnosticsObserverHandle | null = null
  if (observerFactory) {
    try {
      observer = observerFactory((list) => {
        for (const entry of list.getEntries()) handleEntry(entry)
      })
      observer?.observe({ type: 'resource', buffered: true })
    } catch {
      observer = null
    }
  }

  let pruneHandle: number | null = null
  const schedulePrune = () => {
    pruneHandle = schedule(() => {
      pruneHandle = null
      pruneExpiredWarnings(state, now())
      trimPathStats(state.byPath, DIAGNOSTICS_PATH_STAT_LIMIT)
      if (state.running) schedulePrune()
    }, DIAGNOSTICS_WARN_PRUNE_INTERVAL_MS)
  }
  schedulePrune()

  const restoreFetch = installFetchTracking(state, options)
  const restoreEventSource = installEventSourceTracking(state, options)

  const session: BrowserConnectionDiagnosticsSession = {
    stop() {
      if (!state.running) return
      state.running = false
      try {
        observer?.disconnect()
      } catch {
        // disconnect 失败不影响停止流程
      }
      observer = null
      if (pruneHandle !== null) {
        cancel(pruneHandle)
        pruneHandle = null
      }
      restoreFetch?.()
      restoreEventSource?.()
      if (activeSession === session) activeSession = null
    },
  }
  activeSession = session
  return session
}

/** 生成可读的多行诊断报告（供 `window.__quickforgePerf()` 使用）。 */
export function formatDiagnosticsReport(): string {
  if (!isBrowserDiagnosticsEnabled()) {
    return ['[QuickForge] 浏览器连接池诊断', '采集：已关闭（VITE_QUICKFORGE_DIAGNOSTICS=0）'].join('\n')
  }

  const state = activeState
  if (!state) {
    return ['[QuickForge] 浏览器连接池诊断', '采集：未启动（startBrowserConnectionDiagnostics() 尚未运行）'].join('\n')
  }

  const lines = [
    '[QuickForge] 浏览器连接池诊断',
    `采集：${state.running ? '运行中' : '已停止'}（排队阈值 ${state.slowQueueMs}ms，告警节流 ${state.warnThrottleMs}ms）`,
    `in-flight: ${state.inFlight} | activeLongLived: ${state.activeLongLived}（SSE + NDJSON）`,
    `采样：命中 ${state.trackedEntries} / 共 ${state.totalEntries} 条 | 排队超阈值：${state.queueWarnCount} 次 | 最大排队：${roundMs(state.maxQueueMs)}ms`,
  ]

  const slowQueue = [...state.slowQueue].sort((left, right) => right.queueMs - left.queueMs).slice(0, state.reportTopLimit)
  lines.push(`慢排队 top ${slowQueue.length}（阈值 ${state.slowQueueMs}ms）：`)
  if (slowQueue.length === 0) {
    lines.push('  （无超过阈值的请求）')
  } else {
    slowQueue.forEach((sample, index) => {
      lines.push(`  ${index + 1}) ${sample.path} 排队 ${roundMs(sample.queueMs)}ms · 耗时 ${roundMs(sample.durationMs)}ms`)
    })
  }

  const slowRequests = state.slowRequests.slice(0, state.reportTopLimit)
  lines.push(`慢请求 top ${slowRequests.length}：`)
  if (slowRequests.length === 0) {
    lines.push('  （暂无采样）')
  } else {
    slowRequests.forEach((sample, index) => {
      lines.push(`  ${index + 1}) ${sample.path} 耗时 ${roundMs(sample.durationMs)}ms · 排队 ${roundMs(sample.queueMs)}ms`)
    })
  }

  const byPath = sortPathStats(state.byPath).slice(0, state.reportTopLimit)
  lines.push(`按路径 top ${byPath.length}：`)
  if (byPath.length === 0) {
    lines.push('  （暂无采样）')
  } else {
    byPath.forEach((stat, index) => {
      lines.push(
        `  ${index + 1}) ${stat.path} 次数 ${stat.count} · 累计排队 ${roundMs(stat.totalMs)}ms · 最大排队 ${roundMs(stat.maxQueueMs)}ms · 最大耗时 ${roundMs(stat.maxDurationMs)}ms`,
      )
    })
  }

  lines.push('提示：最大排队很大而耗时接近 → 浏览器侧排队；排队很小但耗时很长 → 服务端阻塞。')
  return lines.join('\n')
}

// --- 内部实现 ----------------------------------------------------------------

function toSample(entry: DiagnosticsResourceEntry): DiagnosticsSample {
  return {
    path: pathOf(entry.name),
    url: entry.name,
    queueMs: queueMsOf(entry),
    durationMs: Number.isFinite(entry.duration) ? Math.max(0, entry.duration) : 0,
  }
}

function queueMsOf(entry: DiagnosticsResourceEntry): number {
  if (!Number.isFinite(entry.startTime) || !Number.isFinite(entry.requestStart)) return 0
  if (entry.requestStart <= 0) return 0
  return Math.max(0, entry.requestStart - entry.startTime)
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname || url
  } catch {
    return url
  }
}

function accumulatePathStat(byPath: Map<string, DiagnosticsPathStat>, sample: DiagnosticsSample): void {
  const existing = byPath.get(sample.path)
  if (existing) {
    existing.count += 1
    existing.totalMs += sample.queueMs
    existing.maxQueueMs = Math.max(existing.maxQueueMs, sample.queueMs)
    existing.maxDurationMs = Math.max(existing.maxDurationMs, sample.durationMs)
    return
  }
  byPath.set(sample.path, {
    path: sample.path,
    count: 1,
    totalMs: sample.queueMs,
    maxQueueMs: sample.queueMs,
    maxDurationMs: sample.durationMs,
  })
}

function sortPathStats(byPath: Map<string, DiagnosticsPathStat>): DiagnosticsPathStat[] {
  return [...byPath.values()].sort(
    (left, right) => right.maxQueueMs - left.maxQueueMs || right.count - left.count || left.path.localeCompare(right.path),
  )
}

function durationMetric(sample: DiagnosticsSample): number {
  return sample.durationMs
}

function insertTopSample(
  list: DiagnosticsSample[],
  sample: DiagnosticsSample,
  limit: number,
  metric: (sample: DiagnosticsSample) => number,
): void {
  if (limit <= 0) return
  if (list.length >= limit && metric(sample) <= metric(list[list.length - 1])) return
  list.push(sample)
  list.sort((left, right) => metric(right) - metric(left))
  if (list.length > limit) list.length = limit
}

function warnSlowQueue(
  state: DiagnosticsState,
  sample: DiagnosticsSample,
  consoleImpl: DiagnosticsConsole,
  at: number,
): void {
  const lastWarnAt = state.warnedAt.get(sample.path)
  if (lastWarnAt !== undefined && at - lastWarnAt < state.warnThrottleMs) return
  state.warnedAt.set(sample.path, at)
  consoleImpl.warn(
    `[QuickForge] 请求在浏览器侧排队 ${roundMs(sample.queueMs)}ms（阈值 ${state.slowQueueMs}ms）：${sample.path} · 耗时 ${roundMs(sample.durationMs)}ms` +
      ' — 若同时存在常驻长连接，可能是同源连接池耗尽',
  )
}

function pruneExpiredWarnings(state: DiagnosticsState, at: number): void {
  for (const [path, lastWarnAt] of state.warnedAt) {
    if (at - lastWarnAt >= state.warnThrottleMs) state.warnedAt.delete(path)
  }
}

/**
 * 把按路径聚合表收敛到 `limit` 条以内：淘汰请求数最少的条目（保留热点），其余原样保留。
 * 调用方负责节流（复用 prune 定时器），写入路径 `accumulatePathStat` 保持 O(1) 不变。
 * count 相同时按 path 的码元顺序淘汰，保证结果确定、测试稳定。
 */
function trimPathStats(byPath: Map<string, DiagnosticsPathStat>, limit: number): void {
  if (byPath.size <= limit) return
  const evictable = [...byPath.values()].sort(
    (left, right) => left.count - right.count || (left.path < right.path ? -1 : left.path > right.path ? 1 : 0),
  )
  for (let index = 0; index < evictable.length - limit; index += 1) {
    byPath.delete(evictable[index].path)
  }
}

function roundMs(value: number): number {
  return Number.isFinite(value) ? Math.round(value) : 0
}

/** 默认计时器：优先 window.setTimeout（浏览器句柄为 number），Node 环境收敛为 number。 */
function defaultSchedule(handler: () => void, timeoutMs: number): number {
  if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
    return window.setTimeout(handler, timeoutMs)
  }
  return globalThis.setTimeout(handler, timeoutMs) as unknown as number
}

function createDefaultObserverFactory(): DiagnosticsObserverFactory | null {
  if (typeof PerformanceObserver === 'undefined') return null
  return (callback) => new PerformanceObserver((list) => callback(list))
}

function isLongLivedContentType(value: string | null): boolean {
  if (!value) return false
  const normalized = value.toLowerCase()
  return LONG_LIVED_CONTENT_TYPES.some((type) => normalized.includes(type))
}

function isWrappedFetch(value: unknown): boolean {
  return (
    typeof value === 'function' &&
    (value as unknown as Record<string, unknown>)[FETCH_WRAPPED_FLAG] === true
  )
}

/**
 * 包装 fetch：透传参数与返回值（保留原 fetch 的 this 绑定），统计 in-flight 与常驻长连接。
 * 幂等：已包装过的 fetch 直接跳过；options.fetch 注入时同样包装它并写回全局，stop 时还原。
 */
function installFetchTracking(
  state: DiagnosticsState,
  options: BrowserConnectionDiagnosticsOptions,
): (() => void) | null {
  const fetchImpl =
    options.fetch !== undefined
      ? options.fetch
      : typeof globalThis.fetch === 'function'
        ? globalThis.fetch
        : null

  if (!fetchImpl || isWrappedFetch(fetchImpl)) return null

  const original = fetchImpl
  const wrapped = async function trackedFetch(
    this: unknown,
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    state.inFlight += 1
    let response: Response
    try {
      response = await original.call(this, input, init)
    } catch (error) {
      state.inFlight = Math.max(0, state.inFlight - 1)
      throw error
    }
    state.inFlight = Math.max(0, state.inFlight - 1)

    if (isLongLivedContentType(response?.headers?.get?.('content-type') ?? null)) {
      state.activeLongLived += 1
      watchStreamingResponse(response, state)
    }
    return response
  } as typeof fetch

  Object.defineProperty(wrapped, FETCH_WRAPPED_FLAG, { value: true, enumerable: false })

  try {
    globalThis.fetch = wrapped
  } catch {
    return null
  }

  return () => {
    if (globalThis.fetch === wrapped) globalThis.fetch = original
  }
}

/**
 * 包装 `EventSource`：统计常驻 SSE 连接数。
 *
 * 为什么必须单独包——`EventSource` 不经过 `window.fetch`，只包 fetch 的话
 * `activeLongLived` 永远看不到 SSE，而 `/api/agents/events` 正是每窗口唯一一条
 * 常驻连接。放开多窗口后「连接池还够不够」全靠这个数，看不到就等于没法验证。
 *
 * 释放口径：`close()` 被调用，或 readyState 进入 `CLOSED(2)`（服务端关闭且不再
 * 重连）。`CONNECTING(0)` 是自动重连中的正常状态，不释放——否则每次网络抖动
 * 都会让计数漏减。
 *
 * 用 Proxy 而不是子类：Proxy 会转发静态常量（`EventSource.CONNECTING` 等），
 * 且 `instanceof` 仍然成立；幂等标记记在 WeakSet 上，避免往原生构造器挂属性。
 */
function installEventSourceTracking(
  state: DiagnosticsState,
  options: BrowserConnectionDiagnosticsOptions,
): (() => void) | null {
  const source =
    options.eventSource !== undefined
      ? options.eventSource
      : typeof globalThis.EventSource === 'function'
        ? globalThis.EventSource
        : null

  if (!source || instrumentedEventSources.has(source)) return null

  const original = source
  const wrapped = new Proxy(original, {
    construct(target, args) {
      const instance = Reflect.construct(target, args) as EventSource
      state.activeLongLived += 1
      let released = false
      const release = () => {
        if (released) return
        released = true
        state.activeLongLived = Math.max(0, state.activeLongLived - 1)
      }
      try {
        const originalClose = instance.close.bind(instance)
        instance.close = () => {
          release()
          originalClose()
        }
        instance.addEventListener('error', () => {
          if (instance.readyState === 2) release()
        })
      } catch {
        release()
      }
      return instance
    },
  })
  instrumentedEventSources.add(original)

  try {
    globalThis.EventSource = wrapped
  } catch {
    instrumentedEventSources.delete(original)
    return null
  }

  return () => {
    if (globalThis.EventSource === wrapped) globalThis.EventSource = original
  }
}

/** 通过克隆响应体观测流式响应何时结束，结束/异常时释放常驻长连接计数。 */
function watchStreamingResponse(response: Response, state: DiagnosticsState): void {
  const release = () => {
    state.activeLongLived = Math.max(0, state.activeLongLived - 1)
  }

  let clone: Response
  try {
    clone = response.clone()
  } catch {
    release()
    return
  }

  const body = clone.body
  if (!body || typeof body.getReader !== 'function') {
    release()
    return
  }

  const reader = body.getReader()
  void (async () => {
    try {
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) break
      }
    } catch {
      // 响应体中断/取消：同样视为连接已释放
    } finally {
      release()
    }
  })()
}
