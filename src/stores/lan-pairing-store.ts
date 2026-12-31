import { create } from 'zustand'
import { getActiveLanHost, setActiveLanHost } from '@/lib/lan-host-context'
import {
  approveIncomingLanPairingApi,
  cancelOutgoingLanPairingApi,
  fetchLanPairingState,
  initiateLanPairingApi,
  rejectIncomingLanPairingApi,
  removeConnectedHostApi,
  renameAuthorizedClientApi,
  renameConnectedHostApi,
  revokeAuthorizedClientApi,
  scanLanPeersApi,
  subscribeLanPairingEvents,
  unmuteLanPeerApi,
  updateLanPairingConfigApi,
  type LanAuthorizedClient,
  type LanConnectedHost,
  type LanDiscoveredPeer,
  type LanIncomingPairRequest,
  type LanMutedPeer,
  type LanOutgoingPairRequest,
  type LanPairingConfig,
  type LanPairingStateSnapshot,
} from '@/lib/lan-pairing-api'

export type LanOutgoingFeedback = {
  kind: 'success' | 'error'
  message: string
  targetName: string
  timestamp: number
}

type LanPairingStoreState = {
  config: LanPairingConfig | null
  discoveredPeers: LanDiscoveredPeer[]
  connectedHosts: LanConnectedHost[]
  authorizedClients: LanAuthorizedClient[]
  incomingRequests: LanIncomingPairRequest[]
  outgoingRequests: LanOutgoingPairRequest[]
  mutedPeers: LanMutedPeer[]
  minimizedRequestIds: string[]
  loading: boolean
  loaded: boolean
  error: string | null
  outgoingFeedback: LanOutgoingFeedback | null

  applySnapshot: (snapshot: LanPairingStateSnapshot) => void
  loadState: () => Promise<void>
  updateConfig: (input: { deviceName?: string; discoverable?: boolean; allowRequests?: boolean }) => Promise<void>
  scanNow: () => Promise<void>
  initiatePairing: (input: {
    targetBaseUrl: string
    targetInstanceId?: string
    targetName?: string
    targetPlatform?: string
  }) => Promise<LanOutgoingPairRequest>
  cancelOutgoing: (id: string) => Promise<void>
  approveIncoming: (id: string, options: { deviceName?: string; ttlHours?: number | null }) => Promise<void>
  rejectIncoming: (id: string, options?: { muteMinutes?: number }) => Promise<void>
  unmutePeer: (key: string) => Promise<void>
  revokeClient: (id: string) => Promise<void>
  renameClient: (id: string, deviceName: string) => Promise<void>
  removeHost: (id: string) => Promise<void>
  renameHost: (id: string, name: string) => Promise<void>
  minimizeIncoming: (id: string) => void
  restoreIncoming: (id: string) => void
  clearOutgoingFeedback: () => void
  startEventStream: () => () => void
  reset: () => void
}

let fetchGeneration = 0
let latestLoadGeneration = 0
let activeStreamCleanup: (() => void) | null = null
let streamRefCount = 0

function pruneMinimizedIds(minimizedIds: string[], incoming: LanIncomingPairRequest[]): string[] {
  const activeIds = new Set(incoming.map((item) => item.id))
  return minimizedIds.filter((id) => activeIds.has(id))
}

export const useLanPairingStore = create<LanPairingStoreState>((set, get) => ({
  config: null,
  discoveredPeers: [],
  connectedHosts: [],
  authorizedClients: [],
  incomingRequests: [],
  outgoingRequests: [],
  mutedPeers: [],
  minimizedRequestIds: [],
  loading: false,
  loaded: false,
  error: null,
  outgoingFeedback: null,

  applySnapshot(snapshot) {
    set((state) => ({
      config: snapshot.config,
      discoveredPeers: snapshot.discoveredPeers,
      connectedHosts: snapshot.connectedHosts,
      authorizedClients: snapshot.authorizedClients,
      incomingRequests: snapshot.incomingRequests,
      outgoingRequests: snapshot.outgoingRequests,
      mutedPeers: snapshot.mutedPeers,
      minimizedRequestIds: pruneMinimizedIds(state.minimizedRequestIds, snapshot.incomingRequests),
      loading: false,
      loaded: true,
      error: null,
    }))
    // 同步当前激活远端主机的最新别名/地址；仅更新元信息且 id 不变，不触发热切换重连。
    const activeHost = getActiveLanHost()
    if (activeHost) {
      const matched = snapshot.connectedHosts.find((host) => host.id === activeHost.id)
      if (matched) {
        setActiveLanHost({
          id: matched.id,
          peerInstanceId: matched.peerInstanceId,
          name: matched.name,
          platform: matched.platform,
          baseUrl: matched.baseUrl,
        })
      }
    }
  },

  async loadState() {
    const gen = ++fetchGeneration
    latestLoadGeneration = gen
    set({ loading: true, error: null })
    try {
      const snapshot = await fetchLanPairingState()
      if (gen !== fetchGeneration) {
        if (gen === latestLoadGeneration) set({ loading: false })
        return
      }
      get().applySnapshot(snapshot)
    } catch (err) {
      if (gen !== fetchGeneration) {
        if (gen === latestLoadGeneration) set({ loading: false })
        return
      }
      set({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  },

  async updateConfig(input) {
    const snapshot = await updateLanPairingConfigApi(input)
    fetchGeneration += 1
    get().applySnapshot(snapshot)
  },

  async scanNow() {
    const snapshot = await scanLanPeersApi()
    fetchGeneration += 1
    get().applySnapshot(snapshot)
  },

  async initiatePairing(input) {
    set({ outgoingFeedback: null })
    const res = await initiateLanPairingApi(input)
    fetchGeneration += 1
    set((state) => ({
      outgoingRequests: [
        ...state.outgoingRequests.filter((item) => item.id !== res.request.id),
        res.request,
      ],
    }))
    return res.request
  },

  async cancelOutgoing(id) {
    const snapshot = await cancelOutgoingLanPairingApi(id)
    fetchGeneration += 1
    get().applySnapshot(snapshot)
  },

  async approveIncoming(id, options) {
    const snapshot = await approveIncomingLanPairingApi(id, options)
    fetchGeneration += 1
    get().applySnapshot(snapshot)
  },

  async rejectIncoming(id, options) {
    const snapshot = await rejectIncomingLanPairingApi(id, options)
    fetchGeneration += 1
    get().applySnapshot(snapshot)
  },

  async unmutePeer(key) {
    const snapshot = await unmuteLanPeerApi(key)
    fetchGeneration += 1
    get().applySnapshot(snapshot)
  },

  async revokeClient(id) {
    const snapshot = await revokeAuthorizedClientApi(id)
    fetchGeneration += 1
    get().applySnapshot(snapshot)
  },

  async renameClient(id, deviceName) {
    const snapshot = await renameAuthorizedClientApi(id, deviceName)
    fetchGeneration += 1
    get().applySnapshot(snapshot)
  },

  async removeHost(id) {
    const snapshot = await removeConnectedHostApi(id)
    fetchGeneration += 1
    get().applySnapshot(snapshot)
  },

  async renameHost(id, name) {
    const snapshot = await renameConnectedHostApi(id, name)
    fetchGeneration += 1
    get().applySnapshot(snapshot)
  },

  minimizeIncoming(id) {
    set((state) => ({
      minimizedRequestIds: state.minimizedRequestIds.includes(id)
        ? state.minimizedRequestIds
        : [...state.minimizedRequestIds, id],
    }))
  },

  restoreIncoming(id) {
    set((state) => ({
      minimizedRequestIds: state.minimizedRequestIds.filter((item) => item !== id),
    }))
  },

  clearOutgoingFeedback() {
    set({ outgoingFeedback: null })
  },

  startEventStream() {
    streamRefCount += 1
    if (!activeStreamCleanup) {
      activeStreamCleanup = subscribeLanPairingEvents({
        onSnapshot(snapshot) {
          fetchGeneration += 1
          get().applySnapshot(snapshot)
        },
        onStateChanged(snapshot) {
          fetchGeneration += 1
          get().applySnapshot(snapshot)
        },
        onPeersChanged(discoveredPeers, serverConnectedHosts) {
          let nextConnectedHosts: LanConnectedHost[] = []
          set((state) => {
            if (Array.isArray(serverConnectedHosts)) {
              nextConnectedHosts = serverConnectedHosts
              return { discoveredPeers, connectedHosts: serverConnectedHosts }
            }
            const onlineByInstance = new Map(discoveredPeers.map((peer) => [peer.instanceId, peer]))
            nextConnectedHosts = state.connectedHosts.map((host) => {
              const live = onlineByInstance.get(host.peerInstanceId)
              return {
                ...host,
                baseUrl: live?.baseUrl || host.baseUrl,
                // 兼容未携带 connectedHosts 的旧事件：保留通过 HTTP 探活确认的在线态，不盲目洗成离线。
                online: host.status === 'active' && (Boolean(live) || host.online),
              }
            })
            return { discoveredPeers, connectedHosts: nextConnectedHosts }
          })
          const activeHost = getActiveLanHost()
          if (activeHost) {
            const matched = nextConnectedHosts.find((host) => host.id === activeHost.id)
            if (matched && (matched.baseUrl !== activeHost.baseUrl || matched.name !== activeHost.name)) {
              setActiveLanHost({
                id: matched.id,
                peerInstanceId: matched.peerInstanceId,
                name: matched.name,
                platform: matched.platform,
                baseUrl: matched.baseUrl,
              })
            }
          }
        },
        onIncomingRequest(request) {
          set((state) => ({
            incomingRequests: [
              ...state.incomingRequests.filter((item) => item.id !== request.id),
              request,
            ],
            minimizedRequestIds: state.minimizedRequestIds.filter((item) => item !== request.id),
          }))
        },
        onIncomingResolved({ id }) {
          set((state) => ({
            incomingRequests: state.incomingRequests.filter((item) => item.id !== id),
            minimizedRequestIds: state.minimizedRequestIds.filter((item) => item !== id),
          }))
        },
        onOutgoingUpdate(request) {
          set((state) => {
            if (request.status === 'pending') {
              return {
                outgoingRequests: [
                  ...state.outgoingRequests.filter((item) => item.id !== request.id),
                  request,
                ],
              }
            }
            const nextOutgoing = state.outgoingRequests.filter((item) => item.id !== request.id)
            if (request.status === 'approved') {
              return {
                outgoingRequests: nextOutgoing,
                outgoingFeedback: {
                  kind: 'success',
                  targetName: request.targetName,
                  message: request.targetName,
                  timestamp: Date.now(),
                },
              }
            }
            if (request.status === 'cancelled') {
              return { outgoingRequests: nextOutgoing }
            }
            return {
              outgoingRequests: nextOutgoing,
              outgoingFeedback: {
                kind: 'error',
                targetName: request.targetName,
                message: request.error || request.status,
                timestamp: Date.now(),
              },
            }
          })
        },
      })
    }

    let released = false
    return () => {
      if (released) return
      released = true
      streamRefCount = Math.max(0, streamRefCount - 1)
      if (streamRefCount === 0 && activeStreamCleanup) {
        activeStreamCleanup()
        activeStreamCleanup = null
      }
    }
  },

  reset() {
    fetchGeneration = 0
    latestLoadGeneration = 0
    if (activeStreamCleanup) {
      activeStreamCleanup()
      activeStreamCleanup = null
    }
    streamRefCount = 0
    set({
      config: null,
      discoveredPeers: [],
      connectedHosts: [],
      authorizedClients: [],
      incomingRequests: [],
      outgoingRequests: [],
      mutedPeers: [],
      minimizedRequestIds: [],
      loading: false,
      loaded: false,
      error: null,
      outgoingFeedback: null,
    })
  },
}))
