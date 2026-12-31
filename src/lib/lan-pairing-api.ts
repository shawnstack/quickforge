export type LanPairingConfig = {
  instanceId: string
  deviceName: string
  discoverable: boolean
  allowRequests: boolean
  updatedAt: string
  platform: string
  version: string
  port: number
  lanUrls: string[]
}

export type LanDiscoveredPeer = {
  instanceId: string
  name: string
  platform: string
  version: string
  address: string
  port: number
  baseUrl: string
  allowRequests: boolean
  lastSeenAt: string
}

export type LanConnectedHost = {
  id: string
  peerInstanceId: string
  name: string
  platform?: string
  baseUrl: string
  grantedAt: string
  expiresAt: string | null
  status: 'active' | 'revoked' | 'expired'
  online: boolean
}

export type LanAuthorizedClient = {
  id: string
  peerInstanceId: string
  deviceName: string
  platform?: string
  address?: string
  issuedAt: string
  expiresAt: string | null
  lastSeenAt: string | null
}

export type LanIncomingPairRequest = {
  id: string
  peerInstanceId: string
  deviceName: string
  platform: string
  version: string
  address: string
  sasCode: string
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled'
  createdAt: string
  expiresAt: string
}

export type LanOutgoingPairRequest = {
  id: string
  remoteRequestId: string
  targetInstanceId: string
  targetName: string
  targetPlatform: string
  targetBaseUrl: string
  sasCode: string
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled' | 'failed'
  error: string | null
  createdAt: string
  expiresAt: string
}

export type LanMutedPeer = {
  key: string
  peerInstanceId: string
  deviceName: string
  address: string
  until: string
}

export type LanPairingStateSnapshot = {
  config: LanPairingConfig
  discoveredPeers: LanDiscoveredPeer[]
  connectedHosts: LanConnectedHost[]
  authorizedClients: LanAuthorizedClient[]
  incomingRequests: LanIncomingPairRequest[]
  outgoingRequests: LanOutgoingPairRequest[]
  mutedPeers: LanMutedPeer[]
}

async function parseJson<T>(res: Response): Promise<T> {
  const payload = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(typeof payload?.error === 'string' ? payload.error : `HTTP ${res.status}`) as Error & {
      status?: number
      code?: string
    }
    err.status = res.status
    if (typeof payload?.code === 'string') err.code = payload.code
    throw err
  }
  return payload as T
}

export async function fetchLanPairingState(): Promise<LanPairingStateSnapshot> {
  const res = await fetch('/api/lan-access/pairing/state', { cache: 'no-store' })
  return parseJson(res)
}

export async function updateLanPairingConfigApi(input: {
  deviceName?: string
  discoverable?: boolean
  allowRequests?: boolean
}): Promise<LanPairingStateSnapshot & { ok: boolean }> {
  const res = await fetch('/api/lan-access/pairing/config', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  return parseJson(res)
}

export async function scanLanPeersApi(): Promise<LanPairingStateSnapshot & { ok: boolean }> {
  const res = await fetch('/api/lan-access/pairing/scan', { method: 'POST' })
  return parseJson(res)
}

export async function initiateLanPairingApi(input: {
  targetBaseUrl: string
  targetInstanceId?: string
  targetName?: string
  targetPlatform?: string
}): Promise<{ ok: boolean; request: LanOutgoingPairRequest }> {
  const res = await fetch('/api/lan-access/pairing/initiate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  return parseJson(res)
}

export async function cancelOutgoingLanPairingApi(id: string): Promise<LanPairingStateSnapshot & { ok: boolean }> {
  const res = await fetch(`/api/lan-access/pairing/outgoing/${encodeURIComponent(id)}/cancel`, { method: 'POST' })
  return parseJson(res)
}

export async function approveIncomingLanPairingApi(
  id: string,
  options: { deviceName?: string; ttlHours?: number | null },
): Promise<LanPairingStateSnapshot & { ok: boolean }> {
  const res = await fetch(`/api/lan-access/pairing/incoming/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(options),
  })
  return parseJson(res)
}

export async function rejectIncomingLanPairingApi(
  id: string,
  options?: { muteMinutes?: number },
): Promise<LanPairingStateSnapshot & { ok: boolean }> {
  const res = await fetch(`/api/lan-access/pairing/incoming/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(options ?? {}),
  })
  return parseJson(res)
}

export async function unmuteLanPeerApi(key: string): Promise<LanPairingStateSnapshot & { ok: boolean }> {
  const res = await fetch('/api/lan-access/pairing/unmute', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key }),
  })
  return parseJson(res)
}

export async function revokeAuthorizedClientApi(id: string): Promise<LanPairingStateSnapshot & { ok: boolean }> {
  const res = await fetch(`/api/lan-access/pairing/clients/${encodeURIComponent(id)}`, { method: 'DELETE' })
  return parseJson(res)
}

export async function renameAuthorizedClientApi(
  id: string,
  deviceName: string,
): Promise<LanPairingStateSnapshot & { ok: boolean }> {
  const res = await fetch(`/api/lan-access/pairing/clients/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ deviceName }),
  })
  return parseJson(res)
}

export async function removeConnectedHostApi(id: string): Promise<LanPairingStateSnapshot & { ok: boolean }> {
  const res = await fetch(`/api/lan-access/pairing/hosts/${encodeURIComponent(id)}`, { method: 'DELETE' })
  return parseJson(res)
}

export async function renameConnectedHostApi(
  id: string,
  name: string,
): Promise<LanPairingStateSnapshot & { ok: boolean }> {
  const res = await fetch(`/api/lan-access/pairing/hosts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  return parseJson(res)
}

export type LanPairingEventHandlers = {
  onSnapshot?: (snapshot: LanPairingStateSnapshot) => void
  onStateChanged?: (snapshot: LanPairingStateSnapshot) => void
  onPeersChanged?: (peers: LanDiscoveredPeer[], connectedHosts?: LanConnectedHost[]) => void
  onIncomingRequest?: (request: LanIncomingPairRequest) => void
  onIncomingResolved?: (payload: { id: string; status: string; reason?: string }) => void
  onOutgoingUpdate?: (request: LanOutgoingPairRequest) => void
}

/** 订阅本机局域网配对实时 SSE 事件流（入站弹窗、出站审批结果、附近发现列表）。 */
export function subscribeLanPairingEvents(handlers: LanPairingEventHandlers): () => void {
  if (typeof EventSource === 'undefined') return () => {}

  let closed = false
  let source: EventSource | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null

  const connect = () => {
    if (closed) return
    source = new EventSource('/api/lan-access/pairing/events')

    const bind = (eventName: string, fn: (data: unknown) => void) => {
      source?.addEventListener(eventName, (event) => {
        if (closed) return
        try {
          fn(JSON.parse((event as MessageEvent).data))
        } catch {
          // 忽略格式损坏的单条事件
        }
      })
    }

    bind('snapshot', (data) => handlers.onSnapshot?.(data as LanPairingStateSnapshot))
    bind('state_changed', (data) => handlers.onStateChanged?.(data as LanPairingStateSnapshot))
    bind('peers_changed', (data) => {
      const payload = data as { discoveredPeers?: LanDiscoveredPeer[]; connectedHosts?: LanConnectedHost[] }
      if (Array.isArray(payload?.discoveredPeers)) {
        handlers.onPeersChanged?.(
          payload.discoveredPeers,
          Array.isArray(payload?.connectedHosts) ? payload.connectedHosts : undefined,
        )
      }
    })
    bind('incoming_request', (data) => {
      const payload = data as { request?: LanIncomingPairRequest }
      if (payload?.request) handlers.onIncomingRequest?.(payload.request)
    })
    bind('incoming_resolved', (data) => {
      handlers.onIncomingResolved?.(data as { id: string; status: string; reason?: string })
    })
    bind('outgoing_update', (data) => {
      const payload = data as { request?: LanOutgoingPairRequest }
      if (payload?.request) handlers.onOutgoingUpdate?.(payload.request)
    })

    source.onerror = () => {
      if (closed) return
      source?.close()
      source = null
      if (!reconnectTimer) {
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null
          connect()
        }, 3000)
      }
    }
  }

  connect()

  return () => {
    closed = true
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    source?.close()
    source = null
  }
}
