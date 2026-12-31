import { getDirectBackendBaseUrl, getWebSocketBaseUrl } from './backend-url'
import type { PersistedBrowserAction, PersistedBrowserState } from './browser-history-client'

export type LiveBrowserAction = {
  tool: string
  label: string
}

export type LiveBrowserState = {
  available: boolean
  mode: 'launch' | 'external-cdp' | 'unavailable'
  unavailableReason: string | null
  running: boolean
  url: string
  title: string
  isLoading: boolean
  canGoBack: boolean
  canGoForward: boolean
  generation: number
  hasSnapshot: boolean
  zoom: number
  viewportWidth: number
  viewportHeight: number
  contentWidth?: number
  activeAction: LiveBrowserAction | null
  error: string | null
}

export type LiveBrowserFrame = {
  data: string
  format?: 'png' | 'jpeg'
  metadata?: {
    deviceWidth?: number
    deviceHeight?: number
    pageScaleFactor?: number
  }
}

export type LiveBrowserHighlight = {
  x: number
  y: number
  viewportWidth: number
  viewportHeight: number
  kind: 'click' | 'type'
}

export type BrowserStreamConnectionStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed'

type BrowserStreamMessage =
  | { type: 'state'; state: LiveBrowserState }
  | { type: 'frame'; format?: 'png' | 'jpeg'; data: string; metadata?: LiveBrowserFrame['metadata'] }
  | { type: 'highlight'; x: number; y: number; viewportWidth: number; viewportHeight: number; kind: 'click' | 'type' }
  | { type: 'history'; state?: PersistedBrowserState | null; action?: PersistedBrowserAction | null }
  | { type: 'history_state'; state?: PersistedBrowserState | null }
  | { type: 'history_cleared' }
  | { type: 'error'; message: string }

export type BrowserStreamClientOptions = {
  browserSessionId?: string
  wsUrl?: string
  WebSocketImpl?: typeof WebSocket
  maxReconnectAttempts?: number
  onState?: (state: LiveBrowserState) => void
  onFrame?: (frame: LiveBrowserFrame) => void
  onHighlight?: (highlight: LiveBrowserHighlight) => void
  onHistoryAction?: (payload: { state: PersistedBrowserState | null; action: PersistedBrowserAction | null }) => void
  onHistoryState?: (state: PersistedBrowserState | null) => void
  onHistoryCleared?: () => void
  onError?: (message: string) => void
  onConnectionChange?: (status: BrowserStreamConnectionStatus) => void
}

export type BrowserStreamClient = {
  connect: () => void
  disconnect: () => void
  navigate: (url: string) => void
  goBack: () => void
  goForward: () => void
  reload: () => void
  stop: () => void
  setViewport: (width: number, height: number, deviceScaleFactor: number) => void
  setZoom: (zoom: number) => void
  sendMouse: (payload: {
    eventType: 'mouseMoved' | 'mousePressed' | 'mouseReleased'
    x: number
    y: number
    button?: 'left' | 'right' | 'middle' | 'none'
    buttons?: number
    clickCount?: number
    modifiers?: number
  }) => void
  sendWheel: (payload: { x: number; y: number; deltaX: number; deltaY: number }) => void
  sendKey: (payload: {
    eventType: 'keyDown' | 'rawKeyDown' | 'keyUp' | 'char'
    key: string
    code: string
    text?: string
    modifiers?: number
    windowsVirtualKeyCode?: number
    nativeVirtualKeyCode?: number
    commands?: string[]
  }) => void
  insertText: (text: string) => void
}

const DEFAULT_MAX_RECONNECT_ATTEMPTS = 5
const BASE_RECONNECT_MS = 500
const MAX_RECONNECT_MS = 4_000

/** 查询服务端内嵌 CDP 浏览器可用性与当前状态（不会触发 Chromium 懒启动）。 */
export async function fetchBrowserStatus(signal?: AbortSignal, browserSessionId = 'user-browser'): Promise<LiveBrowserState | null> {
  try {
    const base = getDirectBackendBaseUrl()
    const response = await fetch(`${base}/api/browser/status?browserSessionId=${encodeURIComponent(browserSessionId)}`, { cache: 'no-store', signal })
    if (!response.ok) return null
    return await response.json() as LiveBrowserState
  } catch {
    return null
  }
}

/** 建立到 `/api/browser/stream` 的实时双向客户端（支持重连、待发命令合并与卸载清理）。 */
export function createBrowserStreamClient(options: BrowserStreamClientOptions = {}): BrowserStreamClient {
  const WS = options.WebSocketImpl ?? (typeof WebSocket !== 'undefined' ? WebSocket : undefined)
  const maxReconnectAttempts = options.maxReconnectAttempts ?? DEFAULT_MAX_RECONNECT_ATTEMPTS
  let socket: WebSocket | null = null
  let disposed = false
  let reconnectAttempts = 0
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null
  let pendingViewport: { width: number; height: number; deviceScaleFactor: number } | null = null
  let pendingZoom: number | null = null
  let pendingNavigateUrl: string | null = null

  function emitConnection(status: BrowserStreamConnectionStatus) {
    options.onConnectionChange?.(status)
  }

  function clearReconnectTimer() {
    if (reconnectTimer === null) return
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }

  function sendJson(payload: Record<string, unknown>): boolean {
    if (!socket || socket.readyState !== (WS?.OPEN ?? 1)) return false
    try {
      socket.send(JSON.stringify(payload))
      return true
    } catch {
      return false
    }
  }

  function flushPending() {
    if (pendingViewport) {
      const next = pendingViewport
      pendingViewport = null
      sendJson({ type: 'viewport', ...next })
    }
    if (pendingZoom !== null) {
      const next = pendingZoom
      pendingZoom = null
      sendJson({ type: 'zoom', zoom: next })
    }
    if (pendingNavigateUrl !== null) {
      const next = pendingNavigateUrl
      pendingNavigateUrl = null
      sendJson({ type: 'navigate', url: next })
    }
  }

  function handleMessage(raw: unknown) {
    let message: BrowserStreamMessage
    try {
      message = JSON.parse(String(raw)) as BrowserStreamMessage
    } catch {
      return
    }
    if (!message || typeof message !== 'object') return
    if (message.type === 'state' && message.state) {
      options.onState?.(message.state)
      return
    }
    if (message.type === 'frame' && typeof message.data === 'string') {
      options.onFrame?.({
        data: message.data,
        format: message.format === 'png' || message.format === 'jpeg' ? message.format : undefined,
        metadata: message.metadata,
      })
      return
    }
    if (message.type === 'highlight' && Number.isFinite(message.x) && Number.isFinite(message.y)) {
      options.onHighlight?.({
        x: message.x,
        y: message.y,
        viewportWidth: message.viewportWidth,
        viewportHeight: message.viewportHeight,
        kind: message.kind,
      })
      return
    }
    if (message.type === 'history') {
      options.onHistoryAction?.({
        state: message.state ?? null,
        action: message.action ?? null,
      })
      return
    }
    if (message.type === 'history_state') {
      options.onHistoryState?.(message.state ?? null)
      return
    }
    if (message.type === 'history_cleared') {
      options.onHistoryCleared?.()
      return
    }
    if (message.type === 'error' && typeof message.message === 'string') {
      options.onError?.(message.message)
    }
  }

  function scheduleReconnect() {
    if (disposed || reconnectAttempts >= maxReconnectAttempts) {
      emitConnection('closed')
      return
    }
    const delay = Math.min(MAX_RECONNECT_MS, BASE_RECONNECT_MS * (2 ** reconnectAttempts))
    reconnectAttempts += 1
    emitConnection('reconnecting')
    clearReconnectTimer()
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      if (!disposed) openSocket()
    }, delay)
  }

  function openSocket() {
    if (disposed || !WS) return
    if (socket && (socket.readyState === WS.OPEN || socket.readyState === WS.CONNECTING)) return
    const baseUrl = options.wsUrl || `${getWebSocketBaseUrl()}/api/browser/stream`
    const separator = baseUrl.includes('?') ? '&' : '?'
    const url = `${baseUrl}${separator}browserSessionId=${encodeURIComponent(options.browserSessionId || 'user-browser')}`
    emitConnection(reconnectAttempts > 0 ? 'reconnecting' : 'connecting')
    const next = new WS(url)
    socket = next

    next.addEventListener('open', () => {
      if (disposed || socket !== next) {
        next.close()
        return
      }
      reconnectAttempts = 0
      emitConnection('open')
      flushPending()
    })

    next.addEventListener('message', (event) => {
      if (disposed || socket !== next) return
      handleMessage(event.data)
    })

    next.addEventListener('close', () => {
      if (socket !== next) return
      socket = null
      if (disposed) {
        emitConnection('closed')
        return
      }
      scheduleReconnect()
    })

    next.addEventListener('error', () => {
      if (socket !== next) return
      options.onError?.('Browser stream connection interrupted')
    })
  }

  return {
    connect() {
      disposed = false
      reconnectAttempts = 0
      openSocket()
    },
    disconnect() {
      disposed = true
      clearReconnectTimer()
      pendingViewport = null
      pendingZoom = null
      pendingNavigateUrl = null
      const current = socket
      socket = null
      if (current) {
        try {
          current.close()
        } catch {
          emitConnection('closed')
          return
        }
      }
      emitConnection('closed')
    },
    navigate(url) {
      if (!sendJson({ type: 'navigate', url })) {
        pendingNavigateUrl = url
        if (!disposed && !socket) openSocket()
      }
    },
    goBack() {
      sendJson({ type: 'back' })
    },
    goForward() {
      sendJson({ type: 'forward' })
    },
    reload() {
      sendJson({ type: 'reload' })
    },
    stop() {
      sendJson({ type: 'stop' })
    },
    setViewport(width, height, deviceScaleFactor) {
      const payload = { width, height, deviceScaleFactor }
      if (!sendJson({ type: 'viewport', ...payload })) {
        pendingViewport = payload
      }
    },
    setZoom(zoom) {
      if (!sendJson({ type: 'zoom', zoom })) {
        pendingZoom = zoom
      }
    },
    sendMouse(payload) {
      sendJson({ type: 'mouse', ...payload })
    },
    sendWheel(payload) {
      sendJson({ type: 'wheel', ...payload })
    },
    sendKey(payload) {
      sendJson({ type: 'key', ...payload })
    },
    insertText(text) {
      if (!text) return
      sendJson({ type: 'insertText', text })
    },
  }
}
