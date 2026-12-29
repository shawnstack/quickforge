import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

function createMemoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, String(value)) },
    removeItem: (key: string) => { map.delete(key) },
    clear: () => { map.clear() },
  }
}

describe('LAN host context routing & cache isolation', () => {
  beforeEach(() => {
    const sessionStorage = createMemoryStorage()
    vi.stubGlobal('window', {
      location: {
        origin: 'http://127.0.0.1:5176',
        host: '127.0.0.1:5176',
        protocol: 'http:',
        port: '5176',
        reload: vi.fn(),
      },
      sessionStorage,
    })
    vi.stubGlobal('location', {
      origin: 'http://127.0.0.1:5176',
      host: '127.0.0.1:5176',
      protocol: 'http:',
      port: '5176',
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('rewrites business /api/* URLs through /api/lan-proxy/<hostId> while keeping local control plane routes direct', async () => {
    const { rewriteUrlForLanHost } = await import('@/lib/lan-host-context')

    expect(rewriteUrlForLanHost('/api/project', 'host-1')).toBe('/api/lan-proxy/host-1/api/project')
    expect(rewriteUrlForLanHost('/api/agents/sess-1/stream?cursor=2', 'host-1'))
      .toBe('/api/lan-proxy/host-1/api/agents/sess-1/stream?cursor=2')
    expect(rewriteUrlForLanHost('ws://127.0.0.1:5176/api/browser/stream', 'host-1'))
      .toBe('ws://127.0.0.1:5176/api/lan-proxy/host-1/api/browser/stream')

    // 幂等：不重复嵌套
    expect(rewriteUrlForLanHost('/api/lan-proxy/host-1/api/project', 'host-1'))
      .toBe('/api/lan-proxy/host-1/api/project')

    // 控制面路由必须始终走本机
    expect(rewriteUrlForLanHost('/api/lan-access/pairing/state', 'host-1')).toBe('/api/lan-access/pairing/state')
    expect(rewriteUrlForLanHost('/api/lan-access/pairing/events', 'host-1')).toBe('/api/lan-access/pairing/events')
    expect(rewriteUrlForLanHost('/api/health', 'host-1')).toBe('/api/health')
    expect(rewriteUrlForLanHost('/api/diagnostics', 'host-1')).toBe('/api/diagnostics')
    expect(rewriteUrlForLanHost('/api/system/about', 'host-1')).toBe('/api/system/about')

    // 外部域名不改写
    expect(rewriteUrlForLanHost('https://example.com/api/project', 'host-1')).toBe('https://example.com/api/project')
  })

  it('isolates server cache key per active LAN host', async () => {
    const { setActiveLanHost } = await import('@/lib/lan-host-context')
    const { resolveServerCacheKey } = await import('@/lib/server-cache-key')

    expect(resolveServerCacheKey('http://127.0.0.1:5176')).toBe('http://127.0.0.1:5176')

    setActiveLanHost({
      id: 'host-mac',
      peerInstanceId: 'inst-mac',
      name: 'MacBook-Pro',
      baseUrl: 'http://192.168.1.68:5176',
    })
    expect(resolveServerCacheKey('http://127.0.0.1:5176')).toBe('http://127.0.0.1:5176::lan-host:host-mac')

    setActiveLanHost(null)
    expect(resolveServerCacheKey('http://127.0.0.1:5176')).toBe('http://127.0.0.1:5176')
  })
})

describe('useLanPairingStore race protection & minimize state', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('prevents stale loadState response from overwriting newer updateConfig mutation (out-of-order protection)', async () => {
    let resolveSlowLoad: ((value: Response) => void) | null = null
    const baseSnapshot = {
      config: {
        instanceId: 'inst-1',
        deviceName: 'Old-Name',
        discoverable: false,
        allowRequests: true,
        updatedAt: '2026-12-29T00:00:00.000Z',
        platform: 'Windows',
        version: 'v2.0.0',
        port: 5176,
        lanUrls: [],
      },
      discoveredPeers: [],
      connectedHosts: [],
      authorizedClients: [],
      incomingRequests: [],
      outgoingRequests: [],
      mutedPeers: [],
    }
    const updatedSnapshot = {
      ...baseSnapshot,
      ok: true,
      config: { ...baseSnapshot.config, deviceName: 'New-Name', discoverable: true },
    }

    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/lan-access/pairing/state') {
        return new Promise<Response>((resolve) => {
          resolveSlowLoad = resolve
        })
      }
      if (url === '/api/lan-access/pairing/config' && init?.method === 'PUT') {
        return Promise.resolve(new Response(JSON.stringify(updatedSnapshot), { status: 200 }))
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`))
    }))

    const { useLanPairingStore } = await import('@/stores/lan-pairing-store')
    useLanPairingStore.getState().reset()

    // 先发起慢请求 loadState，再发起快写 updateConfig，最后让旧 loadState 晚到
    const slowLoadPromise = useLanPairingStore.getState().loadState()
    await useLanPairingStore.getState().updateConfig({ deviceName: 'New-Name', discoverable: true })
    expect(useLanPairingStore.getState().config?.deviceName).toBe('New-Name')
    expect(useLanPairingStore.getState().config?.discoverable).toBe(true)

    resolveSlowLoad!(new Response(JSON.stringify(baseSnapshot), { status: 200 }))
    await slowLoadPromise

    // 旧响应绝不能把新状态冲回 Old-Name / discoverable=false
    expect(useLanPairingStore.getState().config?.deviceName).toBe('New-Name')
    expect(useLanPairingStore.getState().config?.discoverable).toBe(true)

    // minimize / restore 正常切换
    useLanPairingStore.getState().minimizeIncoming('req-1')
    expect(useLanPairingStore.getState().minimizedRequestIds).toEqual(['req-1'])
    useLanPairingStore.getState().restoreIncoming('req-1')
    expect(useLanPairingStore.getState().minimizedRequestIds).toEqual([])
  })
})
