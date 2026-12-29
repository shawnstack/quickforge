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

/** 读取当前标签页选中的已配对局域网电脑（null 表示本机）。 */
export function getActiveLanHost(): ActiveLanHost | null {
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

export function setActiveLanHost(host: ActiveLanHost | null): void {
  if (!host) {
    writeSessionStorage(ACTIVE_LAN_HOST_KEY, null)
    return
  }
  writeSessionStorage(ACTIVE_LAN_HOST_KEY, JSON.stringify(host))
}

export function saveLanHostNotice(message: string): void {
  writeSessionStorage(LAN_HOST_NOTICE_KEY, message)
}

export function consumeLanHostNotice(): string | null {
  const message = readSessionStorage(LAN_HOST_NOTICE_KEY)
  if (message) writeSessionStorage(LAN_HOST_NOTICE_KEY, null)
  return message
}

/** 切换当前标签页查看的电脑（null 切回本机），通过整页重载保证全部 store 与 SSE 干净隔离。 */
export function switchActiveLanHost(host: ActiveLanHost | null, options?: { notice?: string }): void {
  setActiveLanHost(host)
  if (options?.notice) saveLanHostNotice(options.notice)
  if (typeof window !== 'undefined') {
    window.location.reload()
  }
}

function isLocalOnlyApiPath(pathname: string): boolean {
  return LOCAL_ONLY_API_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
}

/** 把业务同源 /api/* URL 重写为本机代理路径 /api/lan-proxy/<hostId>/api/*。 */
export function rewriteUrlForLanHost(rawUrl: string, hostId: string): string {
  if (typeof window === 'undefined' || !rawUrl || !hostId) return rawUrl
  let parsed: URL
  try {
    parsed = new URL(rawUrl, window.location.origin)
  } catch {
    return rawUrl
  }
  const isSameOrigin = parsed.origin === window.location.origin
    || (parsed.protocol === 'ws:' || parsed.protocol === 'wss:') && parsed.host === window.location.host
  if (!isSameOrigin) return rawUrl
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
  revokingRedirectTriggered = true
  switchActiveLanHost(null, {
    notice: `「${host.name}」的局域网授权已失效或被撤销，已自动切回本机。`,
  })
}

/**
 * 在应用启动最早阶段安装局域网远端主机透明路由：
 * 仅当当前标签页选中了已配对远端电脑时生效，将业务 fetch / EventSource / WebSocket
 * 自动经本机 /api/lan-proxy/<hostId> 转发至目标电脑，本机控制面路由始终直连本机。
 */
export function installLanHostRouting(): void {
  if (typeof window === 'undefined') return
  const host = getActiveLanHost()
  if (!host) return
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
