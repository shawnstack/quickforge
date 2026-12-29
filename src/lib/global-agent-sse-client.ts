import { fetchJsonWithTimeout } from './server-agent-http'
import type { SseConnectionStatus } from './server-agent-types'

declare const __QUICKFORGE_SERVER_PORT__: string | undefined

function getDirectBackendUrl(): string {
  const serverPort = typeof __QUICKFORGE_SERVER_PORT__ !== 'undefined' ? __QUICKFORGE_SERVER_PORT__ : ''
  if (serverPort && serverPort !== location.port) {
    return `${location.protocol}//127.0.0.1:${serverPort}`
  }
  return ''
}

type SseHandler = (event: Record<string, unknown>) => void

const SSE_HEALTH_PROBE_TIMEOUT_MS = 5000

export const MAX_SSE_RECONNECT_ATTEMPTS = 10

class GlobalAgentSseClient {
  private eventSource: EventSource | null = null
  private handlersBySession = new Map<string, Set<SseHandler>>()
  private baseUrl = ''
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectDelay = 1000
  private reconnectAttempts = 0
  private serverUnreachable = false
  private serverUnreachableSince: number | undefined
  private lastKnownBootId: string | undefined
  private healthProbeInFlight = false
  private connectionHandlers = new Set<(status: SseConnectionStatus) => void>()
  private lastConnectionStatus: SseConnectionStatus | null = null
  private directBaseUrl = getDirectBackendUrl()
  private fallbackBaseUrl = ''

  subscribe(sessionId: string, baseUrl: string, handler: SseHandler): () => void {
    this.fallbackBaseUrl = baseUrl
    const nextBaseUrl = this.directBaseUrl || this.fallbackBaseUrl
    if (!this.eventSource || this.baseUrl !== nextBaseUrl) {
      this.disconnect()
      this.baseUrl = nextBaseUrl
      this.connect()
    }

    let handlers = this.handlersBySession.get(sessionId)
    if (!handlers) {
      handlers = new Set()
      this.handlersBySession.set(sessionId, handlers)
    }
    handlers.add(handler)

    return () => {
      const currentHandlers = this.handlersBySession.get(sessionId)
      currentHandlers?.delete(handler)
      if (currentHandlers?.size === 0) {
        this.handlersBySession.delete(sessionId)
      }
      if (this.handlersBySession.size === 0 && this.globalHandlers.size === 0) {
        this.disconnect()
      }
    }
  }

  private globalHandlers = new Set<SseHandler>()

  subscribeAll(baseUrl: string, handler: SseHandler): () => void {
    this.fallbackBaseUrl = baseUrl
    const nextBaseUrl = this.directBaseUrl || this.fallbackBaseUrl
    if (!this.eventSource || this.baseUrl !== nextBaseUrl) {
      this.disconnect()
      this.baseUrl = nextBaseUrl
      this.connect()
    }

    this.globalHandlers.add(handler)

    return () => {
      this.globalHandlers.delete(handler)
      if (this.handlersBySession.size === 0 && this.globalHandlers.size === 0) {
        this.disconnect()
      }
    }
  }

  private connect() {
    const url = `${this.baseUrl}/api/agents/events`
    this.eventSource = new EventSource(url)

    this.eventSource.onopen = () => {
      this.reconnectDelay = 1000
      const recovered = this.reconnectAttempts > 0
      if (recovered) {
        this.reconnectAttempts = 0
        this.serverUnreachable = false
        this.serverUnreachableSince = undefined
        this.setConnectionStatus({ status: 'connected', recovered: true })
      }
      this.probeBootIdAfterConnect(recovered)
    }

    const eventTypes = [
      'state', 'agent_start', 'agent_end', 'message_start', 'message_end',
      'turn_start', 'turn_end', 'message_update',
      'tool_execution_start', 'tool_execution_update', 'tool_execution_end',
      'error', 'session_created', 'title_updated', 'session_forked', 'scheduled_task_notification', 'scheduled_task_started',
      'bot_heartbeat_notification', 'bot_reflection_progress',
      'tool_approval_required', 'ask_user_required', 'ask_user_answered', 'auto_compact_state', 'auto_compact_completed', 'auto_compact_failed', 'messages_replaced',
      'persist_degraded', 'model_stream_retry', 'goal_updated', 'background_commands', 'session_lease',
      'inline_cards_updated', 'next_intents_updated', 'plugins_changed',
      'resync',
    ]

    const logSseRx = (data: Record<string, unknown>, eventType?: string) => {
      if ((globalThis as { __QUICKFORGE_DEBUG_SSE__?: boolean }).__QUICKFORGE_DEBUG_SSE__ !== true) return
      const type = (eventType ?? data.type) as string | undefined
      if (type !== 'message_end' && type !== 'turn_end' && type !== 'agent_end' && type !== 'messages_replaced' && type !== 'state' && type !== 'tool_execution_end') return
      const sid = String(data.sessionId ?? '').slice(0, 8)
      let detail = ''
      if (type === 'message_end') {
        const message = data.message as { role?: string; content?: Array<{ type?: string }> } | undefined
        const blocks = Array.isArray(message?.content) ? message.content.map((block) => block?.type).join('+') : typeof message?.content
        detail = `msg=${message?.role ?? 'none'}(${blocks ?? '?'}) tail=${Array.isArray(data.messages) ? (data.messages as unknown[]).length : 0} incr=${data.messagesIncremental === true}`
      } else if (type === 'agent_end' || type === 'messages_replaced') {
        const summary = data.messagesSummary as { count?: number } | undefined
        detail = `msgs=${Array.isArray(data.messages) ? (data.messages as unknown[]).length : 0} after=${String(data.messagesAfter ?? '-')} incr=${data.messagesIncremental === true} summary=${summary?.count ?? '-'}`
      } else if (type === 'state') {
        const summary = data.messagesSummary as { count?: number } | undefined
        detail = `msgs=${Array.isArray(data.messages) ? (data.messages as unknown[]).length : 'strip'} summary=${summary?.count ?? '-'} streaming=${data.isStreaming === true}`
      } else if (type === 'tool_execution_end') {
        detail = `tool=${String(data.toolName ?? data.toolCallId ?? '?')}`
      }
      console.info(`[sse-rx] ${sid} ${type} ${detail}`)
    }

    const handleMessage = (eventType?: string) => (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data) as Record<string, unknown>
        logSseRx(data, eventType)
        const sessionId = data.sessionId as string | undefined
        if (eventType === 'resync' || (!sessionId && data.type === 'resync')) {
          if (data.type !== 'resync') data.type = 'resync'
          for (const id of [...this.handlersBySession.keys()]) this.emit(id, data)
          return
        }
        if (!sessionId && eventType !== 'scheduled_task_notification' && eventType !== 'bot_heartbeat_notification' && eventType !== 'plugins_changed') return
        if (eventType && data.type === undefined) data.type = eventType
        else if (eventType && data.type !== eventType) {
          const merged = { type: eventType, ...data }
          if (sessionId) this.emit(sessionId, merged)
          else this.emitGlobal(merged)
          return
        }
        if (sessionId) this.emit(sessionId, data)
        else this.emitGlobal(data)
      } catch {
        // ignore
      }
    }

    this.eventSource.onmessage = handleMessage()
    for (const eventType of eventTypes) {
      this.eventSource.addEventListener(eventType, handleMessage(eventType))
    }

    this.eventSource.onerror = () => {
      this.eventSource?.close()
      this.eventSource = null

      if (this.baseUrl === this.directBaseUrl && this.fallbackBaseUrl !== this.directBaseUrl) {
        this.baseUrl = this.fallbackBaseUrl
        this.noteReconnectAttempt(0)
        this.connect()
        return
      }

      this.scheduleReconnect()
    }
  }

  /** 记录一次重连尝试；超过上限时通知失败并停止自动重试。
   *  例外：健康检查确认后端整体不可达（serverUnreachable）时不设上限，
   *  持续退避重试（封顶 30s）直到后端恢复。 */
  private noteReconnectAttempt(waitMs: number): boolean {
    this.reconnectAttempts += 1
    if (this.reconnectAttempts > MAX_SSE_RECONNECT_ATTEMPTS && !this.serverUnreachable) {
      this.setConnectionStatus({ status: 'failed', maxAttempts: MAX_SSE_RECONNECT_ATTEMPTS })
      return false
    }
    this.setConnectionStatus({
      status: 'reconnecting',
      attempt: this.reconnectAttempts,
      maxAttempts: MAX_SSE_RECONNECT_ATTEMPTS,
      nextRetryAt: Date.now() + waitMs,
      ...this.unreachableStatusFields(),
    })
    return true
  }

  /** 不可达态在 reconnecting 广播上附加的增量字段（含不可达起始时刻）。 */
  private unreachableStatusFields(): { unreachable?: true; unreachableSince?: number } {
    if (!this.serverUnreachable) return {}
    return this.serverUnreachableSince === undefined
      ? { unreachable: true }
      : { unreachable: true, unreachableSince: this.serverUnreachableSince }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer || (this.handlersBySession.size === 0 && this.globalHandlers.size === 0)) return
    if (!this.noteReconnectAttempt(this.reconnectDelay)) return
    this.probeHealthInBackground()
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (this.handlersBySession.size === 0 && this.globalHandlers.size === 0) return
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, 30000)
      this.connect()
    }, this.reconnectDelay)
  }

  /** 探测 /api/health：后端整体是否可达（ok:true）及 bootId（重启检测）；异常/超时一律视为不可达。 */
  private async probeHealth(): Promise<{ reachable: boolean; bootId?: string }> {
    try {
      const { response, body } = await fetchJsonWithTimeout<{ ok?: boolean; bootId?: unknown }>(
        `${this.baseUrl}/api/health`,
        SSE_HEALTH_PROBE_TIMEOUT_MS,
        { cache: 'no-store' },
      )
      return {
        reachable: response.ok && body?.ok === true,
        bootId: typeof body?.bootId === 'string' ? body.bootId : undefined,
      }
    } catch {
      return { reachable: false }
    }
  }

  /** 重连期间的后台探测（single-flight：进行中就跳过）。 */
  private probeHealthInBackground(): void {
    if (this.healthProbeInFlight) return
    this.healthProbeInFlight = true
    void this.probeHealth().then(
      (result) => {
        this.healthProbeInFlight = false
        if (result.bootId) this.lastKnownBootId = result.bootId
        const current = this.lastConnectionStatus
        if (current?.status !== 'reconnecting') return
        const wasUnreachable = this.serverUnreachable
        this.serverUnreachable = !result.reachable
        if (this.serverUnreachable && !wasUnreachable) {
          this.serverUnreachableSince = Date.now()
        } else if (!this.serverUnreachable) {
          this.serverUnreachableSince = undefined
        }
        this.setConnectionStatus({
          status: 'reconnecting',
          attempt: current.attempt,
          maxAttempts: current.maxAttempts,
          nextRetryAt: current.nextRetryAt,
          ...this.unreachableStatusFields(),
        })
      },
      () => {
        this.healthProbeInFlight = false
      },
    )
  }

  /** 连上后的 bootId 探测：与已知基线不同则补播一次 restarted 提示（首次连接仅记录基线）。 */
  private probeBootIdAfterConnect(recovered: boolean): void {
    void this.probeHealth().then(
      (result) => {
        const bootId = result.bootId
        if (!bootId) return
        const previousBootId = this.lastKnownBootId
        this.lastKnownBootId = bootId
        if (recovered && previousBootId !== undefined && previousBootId !== bootId) {
          this.setConnectionStatus({ status: 'connected', recovered: true, restarted: true })
        }
      },
      () => {
        // 同上：probeHealth 不会 reject，仅防御。
      },
    )
  }

  private setConnectionStatus(status: SseConnectionStatus) {
    this.lastConnectionStatus = status
    for (const handler of this.connectionHandlers) {
      try { handler(status) } catch { /* ignore */ }
    }
  }

  subscribeConnectionState(handler: (status: SseConnectionStatus) => void): () => void {
    this.connectionHandlers.add(handler)
    return () => { this.connectionHandlers.delete(handler) }
  }

  getConnectionStatus(): SseConnectionStatus | null {
    return this.lastConnectionStatus
  }

  /** 手动重试：清掉退避状态立即重连（UI「立即重试」按钮）。 */
  retryNow(): void {
    this.disconnect()
    if (this.handlersBySession.size === 0 && this.globalHandlers.size === 0) return
    this.connect()
  }

  /** 无刷新切换局域网主机时，断开旧主机 SSE 并按当前路由重连目标主机。 */
  reconnectForHostChange(): void {
    this.lastKnownBootId = undefined
    this.disconnect()
    if (this.handlersBySession.size === 0 && this.globalHandlers.size === 0) return
    this.connect()
  }

  private emitGlobal(event: Record<string, unknown>) {
    for (const handler of this.globalHandlers) {
      try { handler(event) } catch { /* ignore */ }
    }
  }

  private emit(sessionId: string, event: Record<string, unknown>) {
    this.emitGlobal(event)
    const handlers = this.handlersBySession.get(sessionId)
    if (!handlers) return
    for (const handler of handlers) {
      try { handler(event) } catch { /* ignore */ }
    }
  }

  private disconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.eventSource?.close()
    this.eventSource = null
    this.reconnectAttempts = 0
    this.reconnectDelay = 1000
    this.serverUnreachable = false
    this.serverUnreachableSince = undefined
    this.lastConnectionStatus = null
  }
}

export const globalAgentSseClient = new GlobalAgentSseClient()

export function subscribeToAgentEvents(handler: SseHandler, baseUrl = ''): () => void {
  return globalAgentSseClient.subscribeAll(baseUrl, handler)
}

/** 订阅全局 Agent SSE 的连接状态（断连重试进度、成功恢复、重试上限）。 */
export function subscribeSseConnectionState(handler: (status: SseConnectionStatus) => void): () => void {
  return globalAgentSseClient.subscribeConnectionState(handler)
}

/** 当前连接状态快照；无连接活动时为 null。 */
export function getSseConnectionState(): SseConnectionStatus | null {
  return globalAgentSseClient.getConnectionStatus()
}

/** 用户手动触发立即重连（重置退避与计数）。 */
export function requestSseReconnectNow(): void {
  globalAgentSseClient.retryNow()
}

/** 无刷新切换局域网主机时重连全局 Agent SSE 通道。 */
export function reconnectGlobalAgentSseForHostChange(): void {
  globalAgentSseClient.reconnectForHostChange()
}
