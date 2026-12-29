import { useSyncExternalStore } from 'react'
import { getDirectBackendBaseUrl } from '@/lib/backend-url'

const ACTIVE_LAN_HOST_KEY = 'quickforge:active-lan-host:v1'
const LAN_HOST_NOTICE_KEY = 'quickforge:lan-host-notice:v1'
const ROUTING_INSTALLED_FLAG = '__quickforgeLanHostRoutingInstalled'

export type ActiveLanHost = {
  id: string
  peerInstanceId: string
  name: string
  platform?: string
  baseUrl: string
}

const LOCAL_ONLY_API_PREFIXES = [
  '/api/lan-access',
  '/api/lan-proxy',
  '/api/health',
  '/api/diagnostics',
  '/api/system/about',
  '/api/system/update',
  '/api/system/restart',
]

let revokingRedirectTriggered = false
let snapshotInitialized = false
let currentHostSnapshot: ActiveLanHost | null = null
const hostListeners = new Set<() => void>()
const noticeListeners = new Set<(message: string) => void>()

function readSessionStorage(key: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null
    return window.sessionStorage.getItem(key)
  } catch {
    return null
  }
}

function writeSessionStorage(key: string, value: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return
    if (value === null) window.sessionStorage.removeItem(key)
    else window.sessionStorage.setItem(key, value)
  } catch {
    // 忽略私密模式或存储配额异常
  }
}

function readStoredLanHost(): ActiveLanHost | null {
  const raw = readSessionStorage(ACTIVE_LAN_HOST_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<ActiveLanHost>
    if (typeof parsed?.id === 'string' && parsed.id.trim() && typeof parsed?.name === 'string' && parsed.name.trim()) {
      return {
        id: parsed.id.trim(),
        peerInstanceId: typeof parsed.peerInstanceId === 'string' ? parsed.peerInstanceId : '',
        name: parsed.name.trim(),
        platform: typeof parsed.platform === 'string' ? parsed.platform : undefined,
        baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : '',
      }
    }
  } catch {
    // 数据损坏时回退本机
  }
  return null
}

function isSameLanHost(a: ActiveLanHost | null, b: ActiveLanHost | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.id === b.id
    && a.peerInstanceId === b.peerInstanceId
    && a.name === b.name
    && a.platform === b.platform
    && a.baseUrl === b.baseUrl
}

function emitHostChange(): void {
  for (const listener of [...hostListeners]) {
    try {
      listener()
    } catch {
      // 单个订阅者异常不影响其他订阅者
    }
  }
}

function emitNotice(message: string): void {
  if (noticeListeners.size === 0) {
    saveLanHostNotice(message)
    return
  }
  for (const listener of [...noticeListeners]) {
    try {
      listener(message)
    } catch {
      // 忽略通知订阅异常
    }
  }
}

/** 读取当前标签页选中的已配对局域网电脑（null 表示本机）。返回稳定引用以兼容 useSyncExternalStore。 */
export function getActiveLanHost(): ActiveLanHost | null {
  if (!snapshotInitialized) {
    currentHostSnapshot = readStoredLanHost()
    snapshotInitialized = true
  }
  return currentHostSnapshot
}

export function setActiveLanHost(host: ActiveLanHost | null): void {
  const normalized = host
    ? {
        id: host.id.trim(),
        peerInstanceId: host.peerInstanceId || '',
        name: host.name.trim(),
        platform: host.platform,
        baseUrl: host.baseUrl || '',
      }
    : null
  const prev = getActiveLanHost()
  snapshotInitialized = true
  if (!normalized) {
    writeSessionStorage(ACTIVE_LAN_HOST_KEY, null)
  } else {
    writeSessionStorage(ACTIVE_LAN_HOST_KEY, JSON.stringify(normalized))
  }
  if (isSameLanHost(prev, normalized)) return
  currentHostSnapshot = normalized
  emitHostChange()
}

export function subscribeActiveLanHost(listener: () => void): () => void {
  hostListeners.add(listener)
  return () => {
    hostListeners.delete(listener)
  }
}

/** React 响应式订阅当前活跃局域网电脑（null 表示本机）。 */
export function useActiveLanHost(): ActiveLanHost | null {
  return useSyncExternalStore(subscribeActiveLanHost, getActiveLanHost, () => null)
}

export function saveLanHostNotice(message: string): void {
  writeSessionStorage(LAN_HOST_NOTICE_KEY, message)
}

export function consumeLanHostNotice(): string | null {
  const message = readSessionStorage(LAN_HOST_NOTICE_KEY)
  if (message) writeSessionStorage(LAN_HOST_NOTICE_KEY, null)
  return message
}

export function subscribeLanHostNotice(listener: (message: string) => void): () => void {
  noticeListeners.add(listener)
  return () => {
    noticeListeners.delete(listener)
  }
}

/** 无刷新切换当前标签页查看的电脑（null 切回本机），不触发整页重载与启动页闪屏。 */
export function switchActiveLanHost(host: ActiveLanHost | null, options?: { notice?: string }): void {
  revokingRedirectTriggered = false
  setActiveLanHost(host)
  if (options?.notice) {
    emitNotice(options.notice)
  }
}

function isLocalOnlyApiPath(pathname: string): boolean {
  return LOCAL_ONLY_API_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
}

function isLocalBackendOrigin(parsed: URL): boolean {
  if (parsed.origin === window.location.origin) return true
  if ((parsed.protocol === 'ws:' || parsed.protocol === 'wss:') && parsed.host === window.location.host) {
    return true
  }
  const directBase = getDirectBackendBaseUrl()
  if (!directBase) return false
  try {
    const directUrl = new URL(directBase)
    if (parsed.origin === directUrl.origin) return true
    if ((parsed.protocol === 'ws:' || parsed.protocol === 'wss:') && parsed.host === directUrl.host) {
      return true
    }
  } catch {
    // 忽略无效直连地址
  }
  return false
}

/** 把业务同源（含 --dev 直连本机后端端口）的 /api/* URL 重写为本机代理路径 /api/lan-proxy/<hostId>/api/*。 */
export function rewriteUrlForLanHost(rawUrl: string, hostId: string): string {
  if (typeof window === 'undefined' || !rawUrl || !hostId) return rawUrl
  let parsed: URL
  try {
    parsed = new URL(rawUrl, window.location.origin)
  } catch {
    return rawUrl
  }
  if (!isLocalBackendOrigin(parsed)) return rawUrl
  if (!parsed.pathname.startsWith('/api/')) return rawUrl
  if (isLocalOnlyApiPath(parsed.pathname)) return rawUrl

  const proxyPrefix = `/api/lan-proxy/${encodeURIComponent(hostId)}`
  if (parsed.pathname.startsWith(`${proxyPrefix}/`)) return rawUrl
  const nextPath = `${proxyPrefix}${parsed.pathname}${parsed.search}${parsed.hash}`
  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://') || rawUrl.startsWith('ws://') || rawUrl.startsWith('wss://')) {
    return `${parsed.origin}${nextPath}`
  }
  return nextPath
}

function handleRevokedRemoteHost(host: ActiveLanHost): void {
  if (revokingRedirectTriggered) return
  const current = getActiveLanHost()
  // 防止旧主机的迟到 401 误踢已经切走的新主机
  if (!current || current.id !== host.id) return
  revokingRedirectTriggered = true
  switchActiveLanHost(null, {
    notice: `「${host.name}」的局域网授权已失效或被撤销，已自动切回本机。`,
  })
}

/**
 * 在应用启动最早阶段常驻安装局域网远端主机透明路由：
 * 本机态零开销直接透传；无刷新切换到远端电脑后，业务 fetch / EventSource / WebSocket
 * 自动经本机 /api/lan-proxy/<hostId> 转发至目标电脑，本机控制面路由始终直连本机。
 */
export function installLanHostRouting(): void {
  if (typeof window === 'undefined') return
  const win = window as unknown as Record<string, unknown>
  if (win[ROUTING_INSTALLED_FLAG]) return
  win[ROUTING_INSTALLED_FLAG] = true

  const originalFetch = window.fetch.bind(window)
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const active = getActiveLanHost()
    if (!active) return originalFetch(input, init)

    let nextInput: RequestInfo | URL = input
    if (typeof input === 'string') {
      nextInput = rewriteUrlForLanHost(input, active.id)
    } else if (input instanceof URL) {
      const rewritten = rewriteUrlForLanHost(input.toString(), active.id)
      nextInput = rewritten === input.toString() ? input : new URL(rewritten, window.location.origin)
    } else if (typeof Request !== 'undefined' && input instanceof Request) {
      const rewritten = rewriteUrlForLanHost(input.url, active.id)
      if (rewritten !== input.url) {
        nextInput = new Request(rewritten, input)
      }
    }

    const response = await originalFetch(nextInput, init)
    if (response.headers?.get('x-quickforge-lan-host-revoked') === '1') {
      handleRevokedRemoteHost(active)
    }
    return response
  }

  if (typeof window.EventSource === 'function') {
    const OriginalEventSource = window.EventSource
    class LanRoutedEventSource extends OriginalEventSource {
      constructor(url: string | URL, eventSourceInitDict?: EventSourceInit) {
        const active = getActiveLanHost()
        const nextUrl = active ? rewriteUrlForLanHost(String(url), active.id) : url
        super(nextUrl, eventSourceInitDict)
      }
    }
    window.EventSource = LanRoutedEventSource as unknown as typeof EventSource
  }

  if (typeof window.WebSocket === 'function') {
    const OriginalWebSocket = window.WebSocket
    class LanRoutedWebSocket extends OriginalWebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        const active = getActiveLanHost()
        const nextUrl = active ? rewriteUrlForLanHost(String(url), active.id) : url
        if (protocols === undefined) super(nextUrl)
        else super(nextUrl, protocols)
      }
    }
    window.WebSocket = LanRoutedWebSocket as unknown as typeof WebSocket
  }
}
