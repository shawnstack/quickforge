import { randomInt } from 'node:crypto'
import { createLanPairingRepository } from './sqlite/lan-pairing-repository.mjs'
import { getSqliteStorage } from './sqlite/database.mjs'
import { createLanDiscoveryManager } from './lan-discovery.mjs'
import { createLanPairingEventHub } from './lan-pairing-events.mjs'
import { createOutgoingPairingController } from './lan-pairing-outgoing.mjs'
import { createRandomToken, safeHashEqual, sha256Base64Url } from './utils/password-auth.mjs'
import { normalizeLanAccessAddress, normalizeLanAccessText } from './sqlite/lan-access-codec.mjs'
import { getLanUrls } from './utils/network.mjs'
import { logger } from './utils/logger.mjs'

const PAIR_REQUEST_TTL_MS = 60_000
const CLAIM_GRACE_MS = 30_000
const REJECT_COOLDOWN_MS = 60_000
const DEFAULT_MUTE_MINUTES = 10
const MAX_PENDING_INCOMING = 5

let repositoryInstance = null
let discoveryManager = null
let runtimePort = 5176
let runtimeVersion = ''
let fetchImpl = (...args) => globalThis.fetch(...args)
let allowLoopbackTargets = false

const incomingRequests = new Map()
const rejectCooldowns = new Map()
const mutedPeers = new Map()
const eventHub = createLanPairingEventHub()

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

function generateSasCode() {
  const value = String(randomInt(0, 10000)).padStart(4, '0')
  return `${value.slice(0, 2)}-${value.slice(2, 4)}`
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

const broadcastEvent = eventHub.broadcast

function publicIncomingRequest(req) {
  return {
    id: req.id,
    peerInstanceId: req.peerInstanceId,
    deviceName: req.deviceName,
    platform: req.platform,
    version: req.version,
    address: req.address,
    sasCode: req.sasCode,
    status: req.status,
    createdAt: new Date(req.createdAtMs).toISOString(),
    expiresAt: new Date(req.expiresAtMs).toISOString(),
  }
}

function listActiveMutedPeers(nowMs = Date.now()) {
  const list = []
  for (const [key, item] of mutedPeers) {
    if (item.untilMs <= nowMs) {
      mutedPeers.delete(key)
      continue
    }
    list.push({
      key,
      peerInstanceId: item.peerInstanceId,
      deviceName: item.deviceName,
      address: item.address,
      until: new Date(item.untilMs).toISOString(),
    })
  }
  return list
}

function sweepExpiredState() {
  const nowMs = Date.now()
  let changed = false

  for (const [id, record] of incomingRequests) {
    if (record.status === 'pending' && record.expiresAtMs <= nowMs) {
      record.status = 'expired'
      record.resolvedAtMs = nowMs
      changed = true
      broadcastEvent('incoming_resolved', { id, status: 'expired' })
    } else if (record.status !== 'pending' && (record.resolvedAtMs || record.expiresAtMs) + CLAIM_GRACE_MS <= nowMs) {
      incomingRequests.delete(id)
    }
  }

  for (const [key, untilMs] of rejectCooldowns) {
    if (untilMs <= nowMs) rejectCooldowns.delete(key)
  }

  for (const [key, item] of mutedPeers) {
    if (item.untilMs <= nowMs) {
      mutedPeers.delete(key)
      changed = true
    }
  }

  if (changed) {
    broadcastEvent('state_changed', readLanPairingState({ port: runtimePort }))
  }
}

const outgoingController = createOutgoingPairingController({
  getRepository: repository,
  getFetchImpl: () => fetchImpl,
  getRuntimeInfo: () => ({ port: runtimePort, version: runtimeVersion }),
  getAllowLoopback: () => allowLoopbackTargets,
  platformLabel,
  broadcastEvent,
  readState: () => readLanPairingState({ port: runtimePort }),
})

export function configureLanPairingService({
  repository: configuredRepository,
  fetch: configuredFetch,
  allowLoopback,
  disableDiscovery = false,
  port,
  version,
} = {}) {
  if (configuredRepository !== undefined) repositoryInstance = configuredRepository
  if (configuredFetch !== undefined) fetchImpl = configuredFetch
  if (allowLoopback !== undefined) allowLoopbackTargets = Boolean(allowLoopback)
  if (port !== undefined) runtimePort = Number(port) || 5176
  if (version !== undefined) runtimeVersion = String(version || '')
  if (disableDiscovery && discoveryManager) {
    discoveryManager.stop()
    discoveryManager = null
  }
}

export function resetLanPairingRuntimeState() {
  outgoingController.clearAll()
  incomingRequests.clear()
  rejectCooldowns.clear()
  mutedPeers.clear()
  eventHub.closeAll()
  if (maintenanceTimer) {
    clearInterval(maintenanceTimer)
    maintenanceTimer = null
  }
}

export function initializeLanPairingService({ port = 5176, version = '', disableDiscovery = false } = {}) {
  runtimePort = Number(port) || 5176
  runtimeVersion = String(version || '')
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
      onPeersChanged: (peers) => {
        for (const peer of peers) {
          try {
            repository().updateConnectedHostBaseUrl(peer.instanceId, peer.baseUrl)
          } catch {
            // 忽略
          }
        }
        broadcastEvent('peers_changed', { discoveredPeers: peers })
      },
    })
  }
  discoveryManager?.sync()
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
  const discoveredPeers = config.discoverable && discoveryManager ? discoveryManager.listPeers() : []
  const onlineByInstance = new Map(discoveredPeers.map((peer) => [peer.instanceId, peer]))
  const connectedHosts = repository().listConnectedHosts().map((host) => {
    const livePeer = onlineByInstance.get(host.peerInstanceId)
    return {
      ...host,
      baseUrl: livePeer?.baseUrl || host.baseUrl,
      online: Boolean(livePeer),
    }
  })
  const pendingIncoming = Array.from(incomingRequests.values())
    .filter((item) => item.status === 'pending' && item.expiresAtMs > Date.now())
    .map(publicIncomingRequest)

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
    incomingRequests: pendingIncoming,
    outgoingRequests: outgoingController.listPending(),
    mutedPeers: listActiveMutedPeers(),
  }
}

export function updateLanPairingConfig({ deviceName, discoverable, allowRequests } = {}, { port = runtimePort } = {}) {
  const updated = repository().updateConfig({ deviceName, discoverable, allowRequests })
  if (!updated.discoverable || !updated.allowRequests) {
    const nowMs = Date.now()
    for (const [id, record] of incomingRequests) {
      if (record.status === 'pending') {
        record.status = 'rejected'
        record.reason = 'pairing_closed'
        record.resolvedAtMs = nowMs
        broadcastEvent('incoming_resolved', { id, status: 'rejected' })
      }
    }
  }
  discoveryManager?.sync()
  const state = readLanPairingState({ port })
  broadcastEvent('state_changed', state)
  return state
}

export function triggerLanPairingScan({ port = runtimePort } = {}) {
  discoveryManager?.scanNow()
  return readLanPairingState({ port })
}

export function createIncomingPairRequest(payload = {}, { remoteAddress } = {}) {
  const config = repository().ensureConfig()
  if (!config.discoverable) throw httpError(403, 'Target host has LAN discovery disabled.', 'LAN_DISCOVERY_DISABLED')
  if (!config.allowRequests) throw httpError(403, 'Target host is not accepting new pairing requests.', 'LAN_PAIRING_CLOSED')

  const peerInstanceId = normalizeLanAccessText(payload.instanceId, 128)
  const deviceName = normalizeLanAccessText(payload.name, 64) || 'QuickForge'
  const platform = normalizeLanAccessText(payload.platform, 32) || 'unknown'
  const version = normalizeLanAccessText(payload.version, 32) || ''
  const address = normalizeLanAccessAddress(remoteAddress) || 'unknown'

  if (!peerInstanceId) throw httpError(400, 'Caller instanceId is required.', 'LAN_PAIR_INVALID_INPUT')
  if (peerInstanceId === config.instanceId) throw httpError(400, 'Cannot pair with the same QuickForge instance.', 'LAN_PAIR_SELF')

  const nowMs = Date.now()
  sweepExpiredState()

  for (const item of mutedPeers.values()) {
    if (item.untilMs > nowMs && (item.peerInstanceId === peerInstanceId || (address !== 'unknown' && item.address === address))) {
      const remainingSec = Math.max(1, Math.ceil((item.untilMs - nowMs) / 1000))
      const err = httpError(429, `This host muted pairing requests from your device (${remainingSec}s remaining).`, 'LAN_PAIR_MUTED')
      err.retryAfterSeconds = remainingSec
      throw err
    }
  }

  const cooldownUntil = Math.max(rejectCooldowns.get(peerInstanceId) || 0, rejectCooldowns.get(address) || 0)
  if (cooldownUntil > nowMs) {
    const remainingSec = Math.max(1, Math.ceil((cooldownUntil - nowMs) / 1000))
    const err = httpError(429, `Previous pairing request was rejected. Please wait ${remainingSec}s.`, 'LAN_PAIR_COOLDOWN')
    err.retryAfterSeconds = remainingSec
    throw err
  }

  let pendingCount = 0
  for (const existing of incomingRequests.values()) {
    if (existing.status !== 'pending' || existing.expiresAtMs <= nowMs) continue
    pendingCount += 1
    if (existing.peerInstanceId === peerInstanceId || (address !== 'unknown' && existing.address === address)) {
      throw httpError(409, 'A pairing request from this device is already pending.', 'LAN_PAIR_ALREADY_PENDING')
    }
  }
  if (pendingCount >= MAX_PENDING_INCOMING) {
    throw httpError(429, 'Too many pending pairing requests on target host.', 'LAN_PAIR_QUEUE_FULL')
  }

  const id = createRandomToken(16)
  const claimSecret = createRandomToken(32)
  const record = {
    id,
    peerInstanceId,
    deviceName,
    platform,
    version,
    address,
    sasCode: generateSasCode(),
    claimSecretHash: sha256Base64Url(claimSecret),
    status: 'pending',
    createdAtMs: nowMs,
    expiresAtMs: nowMs + PAIR_REQUEST_TTL_MS,
    resolvedAtMs: null,
    issuedToken: null,
    issuedExpiresAt: null,
    claimed: false,
  }
  incomingRequests.set(id, record)
  ensureMaintenanceTimer()

  broadcastEvent('incoming_request', { request: publicIncomingRequest(record) })
  logger.info('LAN pairing request received', { requestId: id, peerInstanceId, deviceName, address })

  return {
    requestId: id,
    sasCode: record.sasCode,
    claimSecret,
    expiresAt: new Date(record.expiresAtMs).toISOString(),
    host: {
      instanceId: config.instanceId,
      name: config.deviceName,
      platform: platformLabel(),
      version: runtimeVersion,
    },
  }
}

function assertClaimSecret(record, claimSecret) {
  if (!record) throw httpError(404, 'Pairing request not found.', 'LAN_PAIR_NOT_FOUND')
  if (typeof claimSecret !== 'string' || !claimSecret || !safeHashEqual(record.claimSecretHash, sha256Base64Url(claimSecret))) {
    throw httpError(403, 'Invalid pairing claim secret.', 'LAN_PAIR_FORBIDDEN')
  }
}

export function readIncomingPairRequestStatus(requestId, claimSecret) {
  sweepExpiredState()
  const record = incomingRequests.get(String(requestId || ''))
  assertClaimSecret(record, claimSecret)
  return {
    id: record.id,
    status: record.status,
    sasCode: record.sasCode,
    expiresAt: new Date(record.expiresAtMs).toISOString(),
    reason: record.reason || null,
  }
}

export function claimApprovedPairRequest(requestId, claimSecret) {
  sweepExpiredState()
  const record = incomingRequests.get(String(requestId || ''))
  assertClaimSecret(record, claimSecret)
  if (record.status !== 'approved' || !record.issuedToken || record.claimed) {
    throw httpError(409, 'Pairing request is not ready to be claimed.', 'LAN_PAIR_NOT_CLAIMABLE')
  }
  const token = record.issuedToken
  const expiresAt = record.issuedExpiresAt
  record.issuedToken = null
  record.claimed = true
  incomingRequests.delete(record.id)

  const config = repository().ensureConfig()
  return {
    ok: true,
    token,
    expiresAt,
    host: {
      instanceId: config.instanceId,
      name: config.deviceName,
      platform: platformLabel(),
      version: runtimeVersion,
    },
  }
}

export function cancelIncomingPairRequest(requestId, claimSecret) {
  sweepExpiredState()
  const record = incomingRequests.get(String(requestId || ''))
  assertClaimSecret(record, claimSecret)
  if (record.status === 'pending') {
    record.status = 'cancelled'
    record.resolvedAtMs = Date.now()
    broadcastEvent('incoming_resolved', { id: record.id, status: 'cancelled' })
    broadcastEvent('state_changed', readLanPairingState({ port: runtimePort }))
  }
  return { ok: true, status: record.status }
}

export function approveIncomingPairRequest(requestId, { deviceName, ttlHours } = {}, { port = runtimePort } = {}) {
  sweepExpiredState()
  const record = incomingRequests.get(String(requestId || ''))
  if (!record || record.status !== 'pending') {
    throw httpError(404, 'Pairing request is no longer pending.', 'LAN_PAIR_NOT_PENDING')
  }
  const finalName = normalizeLanAccessText(deviceName, 64) || record.deviceName
  const issued = repository().issuePairedClient({
    peerInstanceId: record.peerInstanceId,
    deviceName: finalName,
    platform: record.platform,
    remoteAddress: record.address,
    ttlHours: ttlHours === undefined ? null : ttlHours,
  })
  record.status = 'approved'
  record.resolvedAtMs = Date.now()
  record.issuedToken = issued.token
  record.issuedExpiresAt = issued.expiresAt

  broadcastEvent('incoming_resolved', { id: record.id, status: 'approved' })
  const state = readLanPairingState({ port })
  broadcastEvent('state_changed', state)
  logger.info('LAN pairing request approved', { requestId: record.id, peerInstanceId: record.peerInstanceId, deviceName: finalName })
  return state
}

export function rejectIncomingPairRequest(requestId, { muteMinutes } = {}, { port = runtimePort } = {}) {
  sweepExpiredState()
  const record = incomingRequests.get(String(requestId || ''))
  if (!record || record.status !== 'pending') {
    throw httpError(404, 'Pairing request is no longer pending.', 'LAN_PAIR_NOT_PENDING')
  }
  const nowMs = Date.now()
  record.status = 'rejected'
  record.resolvedAtMs = nowMs

  const numericMute = Number(muteMinutes)
  if (Number.isFinite(numericMute) && numericMute > 0) {
    const clampedMinutes = Math.min(60, Math.max(1, Math.round(numericMute)))
    const muteKey = record.peerInstanceId || record.address
    mutedPeers.set(muteKey, {
      key: muteKey,
      peerInstanceId: record.peerInstanceId,
      deviceName: record.deviceName,
      address: record.address,
      untilMs: nowMs + clampedMinutes * 60_000,
    })
    record.reason = 'muted'
  } else {
    rejectCooldowns.set(record.peerInstanceId, nowMs + REJECT_COOLDOWN_MS)
    if (record.address && record.address !== 'unknown') {
      rejectCooldowns.set(record.address, nowMs + REJECT_COOLDOWN_MS)
    }
    record.reason = 'rejected'
  }

  broadcastEvent('incoming_resolved', { id: record.id, status: 'rejected', reason: record.reason })
  const state = readLanPairingState({ port })
  broadcastEvent('state_changed', state)
  logger.info('LAN pairing request rejected', { requestId: record.id, peerInstanceId: record.peerInstanceId, muteMinutes: numericMute || 0 })
  return state
}

export function unmuteLanPeer(key, { port = runtimePort } = {}) {
  const normalized = normalizeLanAccessText(key, 128)
  if (!normalized) throw httpError(400, 'Mute key is required.')
  mutedPeers.delete(normalized)
  rejectCooldowns.delete(normalized)
  const state = readLanPairingState({ port })
  broadcastEvent('state_changed', state)
  return state
}

export function initiateOutgoingPairRequest(input) {
  return outgoingController.initiate(input)
}

export function cancelOutgoingPairRequest(localId) {
  return outgoingController.cancel(localId)
}

export function revokeAuthorizedClient(id, { port = runtimePort } = {}) {
  repository().revokePairedClientById(id)
  const state = readLanPairingState({ port })
  broadcastEvent('state_changed', state)
  return state
}

export function removeConnectedHost(id, { port = runtimePort } = {}) {
  repository().removeConnectedHost(id)
  const state = readLanPairingState({ port })
  broadcastEvent('state_changed', state)
  return state
}

export function getConnectedHostForProxy(id) {
  return repository().getConnectedHostWithToken(id)
}

export function markConnectedHostRevoked(id) {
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
}

export { DEFAULT_MUTE_MINUTES, PAIR_REQUEST_TTL_MS }
