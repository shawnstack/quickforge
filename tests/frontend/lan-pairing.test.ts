import { readFileSync } from 'node:fs'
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

describe('LAN host context routing, reload-free switching & cache isolation', () => {
  let reloadMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    const sessionStorage = createMemoryStorage()
    const localStorage = createMemoryStorage()
    reloadMock = vi.fn()
    vi.stubGlobal('window', {
      location: {
        origin: 'http://127.0.0.1:5176',
        host: '127.0.0.1:5176',
        protocol: 'http:',
        port: '5176',
        reload: reloadMock,
      },
      sessionStorage,
      localStorage,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    vi.stubGlobal('location', {
      origin: 'http://127.0.0.1:5176',
      host: '127.0.0.1:5176',
      protocol: 'http:',
      port: '5176',
    })
    vi.stubGlobal('localStorage', localStorage)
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

  it('switches hosts without calling window.location.reload and dynamically routes fetch after local boot', async () => {
    const requestedUrls: string[] = []
    let resolveStaleHostARevoke: ((res: Response) => void) | null = null

    const baseFetch = vi.fn((input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      requestedUrls.push(url)
      if (url === '/api/lan-proxy/host-a/api/slow-revoked') {
        return new Promise<Response>((resolve) => {
          resolveStaleHostARevoke = resolve
        })
      }
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    })
    ;(window as unknown as { fetch: typeof fetch }).fetch = baseFetch as unknown as typeof fetch

    const lanCtx = await import('@/lib/lan-host-context')

    // 启动时处于本机（activeHost === null），installLanHostRouting 仍应常驻安装
    expect(lanCtx.getActiveLanHost()).toBeNull()
    lanCtx.installLanHostRouting()

    const hostChanges: Array<string | null> = []
    const unsubHost = lanCtx.subscribeActiveLanHost(() => {
      hostChanges.push(lanCtx.getActiveLanHost()?.id ?? null)
    })
    const notices: string[] = []
    const unsubNotice = lanCtx.subscribeLanHostNotice((msg) => notices.push(msg))

    // 本机态直连
    await window.fetch('/api/project')
    expect(requestedUrls.at(-1)).toBe('/api/project')

    // 无刷新切到 host-a：不触发 window.location.reload
    lanCtx.switchActiveLanHost({
      id: 'host-a',
      peerInstanceId: 'inst-a',
      name: 'Mac-A',
      baseUrl: 'http://192.168.1.10:5176',
    })
    expect(reloadMock).not.toHaveBeenCalled()
    expect(hostChanges).toEqual(['host-a'])

    // 紧接着的 fetch 自动路由到 host-a
    const stalePromise = window.fetch('/api/slow-revoked')
    expect(requestedUrls.at(-1)).toBe('/api/lan-proxy/host-a/api/slow-revoked')

    // 在 host-a 慢请求返回前，用户已经切到 host-b
    lanCtx.switchActiveLanHost({
      id: 'host-b',
      peerInstanceId: 'inst-b',
      name: 'Mac-B',
      baseUrl: 'http://192.168.1.11:5176',
    })
    expect(hostChanges).toEqual(['host-a', 'host-b'])

    // host-a 的迟到响应带回 revoked 头，绝不能误踢当前的 host-b
    resolveStaleHostARevoke!(new Response(JSON.stringify({ error: 'revoked' }), {
      status: 401,
      headers: { 'x-quickforge-lan-host-revoked': '1' },
    }))
    await stalePromise
    expect(lanCtx.getActiveLanHost()?.id).toBe('host-b')
    expect(notices).toEqual([])

    // 切回本机：再次直连，且无 reload
    lanCtx.switchActiveLanHost(null)
    await window.fetch('/api/project')
    expect(requestedUrls.at(-1)).toBe('/api/project')
    expect(reloadMock).not.toHaveBeenCalled()

    unsubHost()
    unsubNotice()
  })

  it('isolates server cache key, api-cache, model-list-cache, and expanded project IDs per active LAN host', async () => {
    const { setActiveLanHost } = await import('@/lib/lan-host-context')
    const { resolveServerCacheKey } = await import('@/lib/server-cache-key')
    const { readApiCache, writeApiCache } = await import('@/lib/api-cache')
    const { readCachedModelList, writeCachedModelList } = await import('@/lib/model-list-cache')
    const { loadExpandedProjectIds, saveExpandedProjectIds } = await import('@/lib/project-expanded-ids')

    expect(resolveServerCacheKey('http://127.0.0.1:5176')).toBe('http://127.0.0.1:5176')

    // 本机写入三类缓存
    writeApiCache('/api/project', { projects: [{ id: 'local-p1' }] })
    writeCachedModelList([{ id: 'local-model' }] as never)
    saveExpandedProjectIds(['local-p1'])

    // 切到远端主机 host-mac：读不到本机缓存，写入也不影响本机
    setActiveLanHost({
      id: 'host-mac',
      peerInstanceId: 'inst-mac',
      name: 'MacBook-Pro',
      baseUrl: 'http://192.168.1.68:5176',
    })
    expect(resolveServerCacheKey('http://127.0.0.1:5176')).toBe('http://127.0.0.1:5176::lan-host:host-mac')
    expect(readApiCache('/api/project', 60_000)).toBeNull()
    expect(readCachedModelList(60_000)).toBeNull()
    expect([...loadExpandedProjectIds()]).toEqual([])

    writeApiCache('/api/project', { projects: [{ id: 'mac-p1' }] })
    writeCachedModelList([{ id: 'mac-model' }] as never)
    saveExpandedProjectIds(['mac-p1'])
    expect(readApiCache<{ projects: Array<{ id: string }> }>('/api/project', 60_000)?.projects[0]?.id).toBe('mac-p1')
    expect([...loadExpandedProjectIds()]).toEqual(['mac-p1'])

    // 切回本机：本机原缓存与展开状态完好无损
    setActiveLanHost(null)
    expect(resolveServerCacheKey('http://127.0.0.1:5176')).toBe('http://127.0.0.1:5176')
    expect(readApiCache<{ projects: Array<{ id: string }> }>('/api/project', 60_000)?.projects[0]?.id).toBe('local-p1')
    expect(readCachedModelList(60_000)?.[0]?.id).toBe('local-model')
    expect([...loadExpandedProjectIds()]).toEqual(['local-p1'])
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

    const slowLoadPromise = useLanPairingStore.getState().loadState()
    await useLanPairingStore.getState().updateConfig({ deviceName: 'New-Name', discoverable: true })
    expect(useLanPairingStore.getState().config?.deviceName).toBe('New-Name')
    expect(useLanPairingStore.getState().config?.discoverable).toBe(true)

    resolveSlowLoad!(new Response(JSON.stringify(baseSnapshot), { status: 200 }))
    await slowLoadPromise

    expect(useLanPairingStore.getState().config?.deviceName).toBe('New-Name')
    expect(useLanPairingStore.getState().config?.discoverable).toBe(true)

    useLanPairingStore.getState().minimizeIncoming('req-1')
    expect(useLanPairingStore.getState().minimizedRequestIds).toEqual(['req-1'])
    useLanPairingStore.getState().restoreIncoming('req-1')
    expect(useLanPairingStore.getState().minimizedRequestIds).toEqual([])
  })

  it('syncs active LAN host alias on renameHost and guards against stale loadState overwrite', async () => {
    const sessionStorage = createMemoryStorage()
    const reloadMock = vi.fn()
    vi.stubGlobal('window', {
      location: { origin: 'http://127.0.0.1:5176', host: '127.0.0.1:5176', protocol: 'http:', port: '5176', reload: reloadMock },
      sessionStorage,
      localStorage: createMemoryStorage(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })

    let resolveSlowLoad: ((value: Response) => void) | null = null
    const baseSnapshot = {
      config: {
        instanceId: 'inst-1',
        deviceName: 'Office-PC',
        discoverable: true,
        allowRequests: true,
        updatedAt: '2026-12-31T00:00:00.000Z',
        platform: 'Windows',
        version: 'v2.8.0',
        port: 5176,
        lanUrls: [],
      },
      discoveredPeers: [],
      connectedHosts: [
        {
          id: 'host-1',
          peerInstanceId: 'peer-host-1',
          name: 'MacBook-Pro',
          platform: 'macOS',
          baseUrl: 'http://192.168.1.68:5176',
          grantedAt: '2026-12-30T00:00:00.000Z',
          expiresAt: null,
          status: 'active' as const,
          online: true,
        },
      ],
      authorizedClients: [
        {
          id: 'client-1',
          peerInstanceId: 'peer-client-1',
          deviceName: 'Old-Client',
          platform: 'Windows',
          address: '192.168.1.42',
          issuedAt: '2026-12-30T00:00:00.000Z',
          expiresAt: null,
          lastSeenAt: null,
        },
      ],
      incomingRequests: [],
      outgoingRequests: [],
      mutedPeers: [],
    }
    const renamedHostSnapshot = {
      ...baseSnapshot,
      ok: true,
      connectedHosts: [{ ...baseSnapshot.connectedHosts[0], name: '主力开发机' }],
    }
    const renamedClientSnapshot = {
      ...renamedHostSnapshot,
      ok: true,
      authorizedClients: [{ ...baseSnapshot.authorizedClients[0], deviceName: '笔记本' }],
    }

    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/lan-access/pairing/state') {
        return new Promise<Response>((resolve) => {
          resolveSlowLoad = resolve
        })
      }
      if (url === '/api/lan-access/pairing/hosts/host-1' && init?.method === 'PATCH') {
        return Promise.resolve(new Response(JSON.stringify(renamedHostSnapshot), { status: 200 }))
      }
      if (url === '/api/lan-access/pairing/clients/client-1' && init?.method === 'PATCH') {
        return Promise.resolve(new Response(JSON.stringify(renamedClientSnapshot), { status: 200 }))
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`))
    }))

    const lanCtx = await import('@/lib/lan-host-context')
    const { useLanPairingStore } = await import('@/stores/lan-pairing-store')
    useLanPairingStore.getState().reset()

    lanCtx.setActiveLanHost({
      id: 'host-1',
      peerInstanceId: 'peer-host-1',
      name: 'MacBook-Pro',
      platform: 'macOS',
      baseUrl: 'http://192.168.1.68:5176',
    })

    const slowLoad = useLanPairingStore.getState().loadState()
    await useLanPairingStore.getState().renameHost('host-1', '主力开发机')
    expect(useLanPairingStore.getState().connectedHosts[0]?.name).toBe('主力开发机')
    expect(lanCtx.getActiveLanHost()?.name).toBe('主力开发机')
    expect(reloadMock).not.toHaveBeenCalled()

    await useLanPairingStore.getState().renameClient('client-1', '笔记本')
    expect(useLanPairingStore.getState().authorizedClients[0]?.deviceName).toBe('笔记本')

    // 迟到的旧快照绝不能把新别名覆盖回去
    resolveSlowLoad!(new Response(JSON.stringify(baseSnapshot), { status: 200 }))
    await slowLoad
    expect(useLanPairingStore.getState().connectedHosts[0]?.name).toBe('主力开发机')
    expect(useLanPairingStore.getState().authorizedClients[0]?.deviceName).toBe('笔记本')
    expect(lanCtx.getActiveLanHost()?.name).toBe('主力开发机')
  })

  it('keeps HTTP-reachable hosts online when peers_changed arrives with empty UDP discoveredPeers', async () => {
    const listeners = new Map<string, (event: MessageEvent) => void>()
    class MockEventSource {
      onerror: (() => void) | null = null
      addEventListener(type: string, fn: (event: MessageEvent) => void) {
        listeners.set(type, fn)
      }
      close() {}
    }
    vi.stubGlobal('EventSource', MockEventSource)
    vi.stubGlobal('window', {
      location: { origin: 'http://127.0.0.1:5176', host: '127.0.0.1:5176', protocol: 'http:', port: '5176', reload: vi.fn() },
      sessionStorage: createMemoryStorage(),
      localStorage: createMemoryStorage(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })

    const { useLanPairingStore } = await import('@/stores/lan-pairing-store')
    useLanPairingStore.getState().reset()

    const stop = useLanPairingStore.getState().startEventStream()
    try {
      const baseHost = {
        id: 'host-corp',
        peerInstanceId: 'peer-corp',
        name: 'Corp-PC',
        platform: 'Windows',
        baseUrl: 'http://10.20.31.88:5176',
        grantedAt: '2026-12-30T00:00:00.000Z',
        expiresAt: null,
        status: 'active' as const,
        online: true,
      }
      listeners.get('snapshot')?.({
        data: JSON.stringify({
          config: {
            instanceId: 'inst-local',
            deviceName: 'Local-PC',
            discoverable: false,
            allowRequests: true,
            updatedAt: '2026-12-31T00:00:00.000Z',
            platform: 'Windows',
            version: 'v2.9.0',
            port: 5176,
            lanUrls: [],
          },
          discoveredPeers: [],
          connectedHosts: [baseHost],
          authorizedClients: [],
          incomingRequests: [],
          outgoingRequests: [],
          mutedPeers: [],
        }),
      } as MessageEvent)
      expect(useLanPairingStore.getState().connectedHosts[0]?.online).toBe(true)

      // 1) 新版 peers_changed 携带服务端权威 connectedHosts（UDP 空但 HTTP 探活在线）
      listeners.get('peers_changed')?.({
        data: JSON.stringify({
          discoveredPeers: [],
          connectedHosts: [{ ...baseHost, online: true }],
        }),
      } as MessageEvent)
      expect(useLanPairingStore.getState().connectedHosts[0]?.online).toBe(true)

      // 2) 兼容旧格式 peers_changed（未带 connectedHosts）时，不应把已在线主机误洗成离线
      listeners.get('peers_changed')?.({
        data: JSON.stringify({
          discoveredPeers: [],
        }),
      } as MessageEvent)
      expect(useLanPairingStore.getState().connectedHosts[0]?.online).toBe(true)

      // 3) 服务端明确通过 connectedHosts 通知离线时，正确更新为离线
      listeners.get('peers_changed')?.({
        data: JSON.stringify({
          discoveredPeers: [],
          connectedHosts: [{ ...baseHost, online: false }],
        }),
      } as MessageEvent)
      expect(useLanPairingStore.getState().connectedHosts[0]?.online).toBe(false)
    } finally {
      stop()
    }
  })
})

describe('LAN switcher & settings UI redesign contracts', () => {
  const readSrc = (relPath: string) =>
    readFileSync(new URL(`../../src/${relPath}`, import.meta.url), 'utf8')

  it('mounts LanHostSwitcher beside the top brand icon and portals the menu to avoid sidebar clipping', () => {
    const headerNav = readSrc('components/sidebar/chat-sidebar/SidebarHeaderNav.tsx')
    const switcher = readSrc('components/sidebar/chat-sidebar/LanHostSwitcher.tsx')

    // 位置 A：紧邻顶部 QuickForgeBrandIcon，且不再挂在智能体按钮下方
    const brandIdx = headerNav.indexOf('<QuickForgeBrandIcon')
    const switcherIdx = headerNav.indexOf('<LanHostSwitcher sidebarOpen={sidebarOpen} variant="header"')
    const agentsIdx = headerNav.indexOf("t('agentsTab')")
    expect(brandIdx).toBeGreaterThan(-1)
    expect(switcherIdx).toBeGreaterThan(brandIdx)
    expect(switcherIdx).toBeLessThan(agentsIdx)
    expect(headerNav).toContain('<LanHostCollapsedDot />')

    // 下拉菜单经 createPortal 定位，且移除冗余分组头
    expect(switcher).toContain('createPortal(')
    expect(switcher).not.toContain("t('lanPairingSwitcherLocalGroup')")
    expect(switcher).not.toContain("t('lanPairingSwitcherRemoteGroup')")
  })

  it('uses segmented device tabs and InfoTip popovers in Network & Devices settings', () => {
    const networkTab = readSrc('components/settings/tabs/NetworkSettingsTab.tsx')
    const pairingSection = readSrc('components/settings/tabs/LanPairingSettingsSection.tsx')
    const deviceLists = readSrc('components/settings/tabs/LanPairingDeviceLists.tsx')
    const badge = readSrc('components/lan/ActiveLanHostBadge.tsx')

    // 分组标题与设置项通过 InfoTip 收拢长说明
    expect(networkTab).toContain("t('lanPairingOneWayTip')")
    expect(pairingSection).toContain('<InfoTip label={t(\'lanPairingDiscoverableDesc\')} />')
    expect(pairingSection).toContain('<InfoTip label={t(\'lanPairingAllowRequestsDesc\')} />')
    expect(pairingSection).not.toContain('quickforge-settings-row-description')

    // 设备管理卡片使用 segmented 分段切换三类列表，支持行内修改别名并关闭设置页直达切换目标
    expect(deviceLists).toContain('quickforge-settings-segmented')
    expect(deviceLists).toContain("t('lanPairingTabConnectable')")
    expect(deviceLists).toContain("t('lanPairingTabNearby')")
    expect(deviceLists).toContain("t('lanPairingTabAuthorized')")
    expect(deviceLists).toContain("t('lanPairingEditAlias')")
    expect(deviceLists).toContain('onRenameHost')
    expect(deviceLists).toContain('onRenameClient')
    expect(deviceLists).toContain('setSettingsDialogOpen(false)')

    // 顶栏一体化轻量胶囊支持进入设置和一键返回本机
    expect(badge).toContain("requestSettingsTab('network')")
    expect(badge).toContain('switchActiveLanHost(null)')
  })
})

