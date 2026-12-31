import { createLanPairingRepository } from './sqlite/lan-pairing-repository.mjs'
import { getSqliteStorage } from './sqlite/database.mjs'
import { createLanDiscoveryManager } from './lan-discovery.mjs'
import { createLanHostReachabilityTracker } from './lan-host-probe.mjs'
import { createLanPairingEventHub } from './lan-pairing-events.mjs'
import {
  createIncomingPairingController,
  DEFAULT_MUTE_MINUTES,
  PAIR_REQUEST_TTL_MS,
} from './lan-pairing-incoming.mjs'
import { createOutgoingPairingController } from './lan-pairing-outgoing.mjs'
import { getLanUrls, isPrivateIpv4, isTailscaleIpv4 } from './utils/network.mjs'

let repositoryInstance = null
let discoveryManager = null
let runtimePort = 5176
let runtimeVersion = ''
let fetchImpl = (...args) => globalThis.fetch(...args)
let customFetchConfigured = false
let allowLoopbackTargets = false
let hostProbingDisabled = false

const eventHub = createLanPairingEventHub()
const broadcastEvent = eventHub.broadcast

let maintenanceTimer = null

function repository() {
  if (!repositoryInstance) repositoryInstance = createLanPairingRepository(getSqliteStorage())
  return repositoryInstance
}

function platformLabel(raw = process.platform) {
  if (raw === 'win32') return 'Windows'
  if (raw === 'darwin') return 'macOS'
  if (raw === 'linux') return 'Linux'
  return String(raw || 'unknown')
}

function httpError(statusCode, message, errorCode) {
  const error = new Error(message)
  error.statusCode = statusCode
  if (errorCode) error.errorCode = errorCode
  return error
}

function ensureMaintenanceTimer() {
  if (maintenanceTimer) return
  maintenanceTimer = setInterval(sweepExpiredState, 1000)
  maintenanceTimer.unref?.()
}

function listDiscoveredPeersForState(config = repository().ensureConfig()) {
  return config.discoverable && discoveryManager ? discoveryManager.listPeers() : []
}

function buildConnectedHostsSnapshot(discoveredPeers, nowMs = Date.now()) {
  const onlineByInstance = new Map(discoveredPeers.map((peer) => [peer.instanceId, peer]))
  return repository().listConnectedHosts().map((host) => {
    const livePeer = onlineByInstance.get(host.peerInstanceId)
    const effectiveBaseUrl = livePeer?.baseUrl || host.baseUrl
    const online = host.status === 'active'
      && (Boolean(livePeer) || reachabilityTracker.isRecordOnline(host.id, effectiveBaseUrl, nowMs))
    return {
      ...host,
      baseUrl: effectiveBaseUrl,
      online,
    }
  })
}

function collectKnownPeerIpv4s() {
  const ips = new Set()
  const addIp = (value) => {
    const text = String(value || '').trim().replace(/^::ffff:/, '')
    if (!text) return
    if (isPrivateIpv4(text) || isTailscaleIpv4(text)) ips.add(text)
  }
  try {
    for (const host of repository().listConnectedHosts()) {
      if (host.status !== 'active') continue
      try {
        addIp(new URL(host.baseUrl).hostname)
      } catch {
        // 忽略格式异常的地址
      }
    }
    for (const client of repository().listPairedClients()) {
      if (client.address) addIp(client.address)
    }
  } catch {
    // 读取仓储失败时静默降级
  }
  return Array.from(ips)
}

const reachabilityTracker = createLanHostReachabilityTracker({
  getHosts: () => {
    try {
      return repository().listConnectedHosts()
    } catch {
      return []
    }
  },
  getDiscoveredPeers: () => {
    try {
      return listDiscoveredPeersForState()
    } catch {
      return []
    }
  },
  getFetchImpl: () => fetchImpl,
  isCustomFetchConfigured: () => customFetchConfigured,
  getAllowLoopback: () => allowLoopbackTargets,
  onChanged: () => {
    broadcastEvent('state_changed', readLanPairingState({ port: runtimePort }))
  },
})

const incomingController = createIncomingPairingController({
  getRepository: repository,
  getRuntimeInfo: () => ({ port: runtimePort, version: runtimeVersion }),
  platformLabel,
  broadcastEvent,
  readState: ({ port = runtimePort } = {}) => readLanPairingState({ port }),
  ensureMaintenanceTimer,
  sweepAll: () => sweepExpiredState(),
})

const outgoingController = createOutgoingPairingController({
  getRepository: repository,
  getFetchImpl: () => fetchImpl,
  getRuntimeInfo: () => ({ port: runtimePort, version: runtimeVersion }),
  getAllowLoopback: () => allowLoopbackTargets,
  platformLabel,
  broadcastEvent,
  readState: () => readLanPairingState({ port: runtimePort }),
  onHostConnected: (savedHost) => {
    if (savedHost?.id) {
      reachabilityTracker.markReachable(savedHost.id, { baseUrl: savedHost.baseUrl, silent: true })
    }
  },
})

function sweepExpiredState() {
  const nowMs = Date.now()
  const incomingChanged = incomingController.sweepExpired(nowMs)
  const reachabilityChanged = reachabilityTracker.sweepExpired(nowMs)
  if (incomingChanged || reachabilityChanged) {
    broadcastEvent('state_changed', readLanPairingState({ port: runtimePort }))
  }
}

function publishStateChange(port = runtimePort) {
  const state = readLanPairingState({ port })
  broadcastEvent('state_changed', state)
  return state
}

export function configureLanPairingService({
  repository: configuredRepository,
  fetch: configuredFetch,
  allowLoopback,
  disableDiscovery = false,
  disableHostProbing,
  port,
  version,
} = {}) {
  if (configuredRepository !== undefined) repositoryInstance = configuredRepository
  if (configuredFetch !== undefined) {
    if (configuredFetch === null) {
      fetchImpl = (...args) => globalThis.fetch(...args)
      customFetchConfigured = false
    } else {
      fetchImpl = configuredFetch
      customFetchConfigured = true
    }
  }
  if (allowLoopback !== undefined) allowLoopbackTargets = Boolean(allowLoopback)
  if (port !== undefined) runtimePort = Number(port) || 5176
  if (version !== undefined) runtimeVersion = String(version || '')
  if (disableDiscovery && discoveryManager) {
    discoveryManager.stop()
    discoveryManager = null
  }
  if (disableHostProbing !== undefined) {
    hostProbingDisabled = Boolean(disableHostProbing)
    if (hostProbingDisabled) reachabilityTracker.stopTimer()
  }
}

export function resetLanPairingRuntimeState() {
  outgoingController.clearAll()
  incomingController.clearAll()
  reachabilityTracker.reset()
  eventHub.closeAll()
  if (maintenanceTimer) {
    clearInterval(maintenanceTimer)
    maintenanceTimer = null
  }
}

export function initializeLanPairingService({
  port = 5176,
  version = '',
  disableDiscovery = false,
  disableHostProbing = disableDiscovery,
} = {}) {
  runtimePort = Number(port) || 5176
  runtimeVersion = String(version || '')
  hostProbingDisabled = Boolean(disableHostProbing)
  const config = repository().ensureConfig()
  ensureMaintenanceTimer()

  if (!discoveryManager && !disableDiscovery) {
    discoveryManager = createLanDiscoveryManager({
      getIdentity: () => {
        try {
          const current = repository().getConfig()
          if (!current) return null
          return {
            instanceId: current.instanceId,
            name: current.deviceName,
            platform: platformLabel(),
            version: runtimeVersion,
            port: runtimePort,
            discoverable: current.discoverable,
            allowRequests: current.allowRequests,
          }
        } catch {
          return null
        }
      },
      getKnownPeerTargets: collectKnownPeerIpv4s,
      onPeersChanged: (peers) => {
        for (const peer of peers) {
          try {
            repository().updateConnectedHostBaseUrl(peer.instanceId, peer.baseUrl)
          } catch {
            // 忽略
          }
        }
        const connectedHosts = buildConnectedHostsSnapshot(peers)
        broadcastEvent('peers_changed', { discoveredPeers: peers, connectedHosts })
      },
    })
  }
  discoveryManager?.sync()
  if (!hostProbingDisabled) {
    reachabilityTracker.startTimer()
    void reachabilityTracker.probeAll({ force: false })
  } else {
    reachabilityTracker.stopTimer()
  }
  return config
}

export function stopLanPairingService() {
  discoveryManager?.stop()
  discoveryManager = null
  resetLanPairingRuntimeState()
}

export function getLocalPairingIdentity({ port = runtimePort } = {}) {
  const config = repository().ensureConfig()
  if (!config.discoverable) {
    throw httpError(403, 'LAN discovery is disabled on this host.', 'LAN_DISCOVERY_DISABLED')
  }
  return {
    instanceId: config.instanceId,
    name: config.deviceName,
    platform: platformLabel(),
    version: runtimeVersion,
    port: Number(port) || runtimePort,
    allowRequests: config.allowRequests,
  }
}

export function readLanPairingState({ port = runtimePort } = {}) {
  const config = repository().ensureConfig()
  const discoveredPeers = listDiscoveredPeersForState(config)
  const connectedHosts = buildConnectedHostsSnapshot(discoveredPeers)

  return {
    config: {
      ...config,
      platform: platformLabel(),
      version: runtimeVersion,
      port: Number(port) || runtimePort,
      lanUrls: getLanUrls(Number(port) || runtimePort),
    },
    discoveredPeers,
    connectedHosts,
    authorizedClients: repository().listPairedClients(),
    incomingRequests: incomingController.listPending(),
    outgoingRequests: outgoingController.listPending(),
    mutedPeers: incomingController.listActiveMutedPeers(),
  }
}

export function updateLanPairingConfig({ deviceName, discoverable, allowRequests } = {}, { port = runtimePort } = {}) {
  const updated = repository().updateConfig({ deviceName, discoverable, allowRequests })
  if (!updated.discoverable || !updated.allowRequests) {
    incomingController.rejectAllPending('pairing_closed')
  }
  discoveryManager?.sync()
  return publishStateChange(port)
}

export async function triggerLanPairingScan({ port = runtimePort } = {}) {
  discoveryManager?.scanNow()
  await reachabilityTracker.probeAll({ force: true })
  return readLanPairingState({ port })
}

export function createIncomingPairRequest(payload = {}, options = {}) {
  return incomingController.createRequest(payload, options)
}

export function readIncomingPairRequestStatus(requestId, claimSecret) {
  return incomingController.readStatus(requestId, claimSecret)
}

export function claimApprovedPairRequest(requestId, claimSecret) {
  return incomingController.claimApproved(requestId, claimSecret)
}

export function cancelIncomingPairRequest(requestId, claimSecret) {
  return incomingController.cancelRequest(requestId, claimSecret)
}

export function approveIncomingPairRequest(requestId, options = {}, { port = runtimePort } = {}) {
  return incomingController.approveRequest(requestId, options, { port })
}

export function rejectIncomingPairRequest(requestId, options = {}, { port = runtimePort } = {}) {
  return incomingController.rejectRequest(requestId, options, { port })
}

export function unmuteLanPeer(key, { port = runtimePort } = {}) {
  incomingController.unmute(key)
  return publishStateChange(port)
}

export function initiateOutgoingPairRequest(input) {
  return outgoingController.initiate(input)
}

export function cancelOutgoingPairRequest(localId) {
  return outgoingController.cancel(localId)
}

export function revokeAuthorizedClient(id, { port = runtimePort } = {}) {
  repository().revokePairedClientById(id)
  return publishStateChange(port)
}

export function renameAuthorizedClient(id, deviceName, { port = runtimePort } = {}) {
  repository().renamePairedClient(id, deviceName)
  return publishStateChange(port)
}

export function removeConnectedHost(id, { port = runtimePort } = {}) {
  repository().removeConnectedHost(id)
  reachabilityTracker.forgetHost(id)
  return publishStateChange(port)
}

export function renameConnectedHost(id, name, { port = runtimePort } = {}) {
  repository().renameConnectedHost(id, name)
  return publishStateChange(port)
}

export function getConnectedHostForProxy(id) {
  return repository().getConnectedHostWithToken(id)
}

export function markConnectedHostReachable(id, { baseUrl } = {}) {
  return reachabilityTracker.markReachable(id, { baseUrl })
}

export function markConnectedHostUnreachable(id, { baseUrl } = {}) {
  return reachabilityTracker.markUnreachable(id, { baseUrl })
}

export function probeConnectedHosts({ force = false, timeoutMs } = {}) {
  return reachabilityTracker.probeAll({ force, timeoutMs })
}

export function markConnectedHostRevoked(id) {
  reachabilityTracker.forgetHost(id)
  const changed = repository().markConnectedHostStatus(id, 'revoked')
  if (changed) {
    broadcastEvent('state_changed', readLanPairingState({ port: runtimePort }))
  }
  return changed
}

export function verifyLanPairedClientToken(token) {
  try {
    return repository().verifyPairedClientToken(token)
  } catch {
    return false
  }
}

export function subscribeLanPairingEvents(req, res, { port = runtimePort } = {}) {
  eventHub.subscribe(req, res, readLanPairingState({ port }))
  if (!hostProbingDisabled) {
    void reachabilityTracker.probeAll({ force: false })
  }
}

export { DEFAULT_MUTE_MINUTES, PAIR_REQUEST_TTL_MS }
