import { randomInt } from 'node:crypto'
import { createRandomToken, safeHashEqual, sha256Base64Url } from './utils/password-auth.mjs'
import { normalizeLanAccessAddress, normalizeLanAccessText } from './sqlite/lan-access-codec.mjs'
import { logger } from './utils/logger.mjs'

export const PAIR_REQUEST_TTL_MS = 60_000
const CLAIM_GRACE_MS = 30_000
const REJECT_COOLDOWN_MS = 60_000
export const DEFAULT_MUTE_MINUTES = 10
const MAX_PENDING_INCOMING = 5

function httpError(statusCode, message, errorCode) {
  const error = new Error(message)
  error.statusCode = statusCode
  if (errorCode) error.errorCode = errorCode
  return error
}

function generateSasCode() {
  const value = String(randomInt(0, 10000)).padStart(4, '0')
  return `${value.slice(0, 2)}-${value.slice(2, 4)}`
}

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

function assertClaimSecret(record, claimSecret) {
  if (!record) throw httpError(404, 'Pairing request not found.', 'LAN_PAIR_NOT_FOUND')
  if (typeof claimSecret !== 'string' || !claimSecret || !safeHashEqual(record.claimSecretHash, sha256Base64Url(claimSecret))) {
    throw httpError(403, 'Invalid pairing claim secret.', 'LAN_PAIR_FORBIDDEN')
  }
}

/** 局域网入站配对控制器：管理待审请求队列、SAS 核验、一次性令牌签发、拒绝冷却与静默列表。 */
export function createIncomingPairingController({
  getRepository,
  getRuntimeInfo,
  platformLabel,
  broadcastEvent,
  readState,
  ensureMaintenanceTimer,
  sweepAll,
}) {
  const incomingRequests = new Map()
  const rejectCooldowns = new Map()
  const mutedPeers = new Map()

  function listPending(nowMs = Date.now()) {
    return Array.from(incomingRequests.values())
      .filter((item) => item.status === 'pending' && item.expiresAtMs > nowMs)
      .map(publicIncomingRequest)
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

  function sweepExpired(nowMs = Date.now()) {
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
    return changed
  }

  function rejectAllPending(reason = 'pairing_closed') {
    const nowMs = Date.now()
    for (const [id, record] of incomingRequests) {
      if (record.status === 'pending') {
        record.status = 'rejected'
        record.reason = reason
        record.resolvedAtMs = nowMs
        broadcastEvent('incoming_resolved', { id, status: 'rejected' })
      }
    }
  }

  function createRequest(payload = {}, { remoteAddress } = {}) {
    const config = getRepository().ensureConfig()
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
    sweepAll()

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
        version: getRuntimeInfo().version,
      },
    }
  }

  function readStatus(requestId, claimSecret) {
    sweepAll()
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

  function claimApproved(requestId, claimSecret) {
    sweepAll()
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

    const config = getRepository().ensureConfig()
    return {
      ok: true,
      token,
      expiresAt,
      host: {
        instanceId: config.instanceId,
        name: config.deviceName,
        platform: platformLabel(),
        version: getRuntimeInfo().version,
      },
    }
  }

  function cancelRequest(requestId, claimSecret) {
    sweepAll()
    const record = incomingRequests.get(String(requestId || ''))
    assertClaimSecret(record, claimSecret)
    if (record.status === 'pending') {
      record.status = 'cancelled'
      record.resolvedAtMs = Date.now()
      broadcastEvent('incoming_resolved', { id: record.id, status: 'cancelled' })
      broadcastEvent('state_changed', readState())
    }
    return { ok: true, status: record.status }
  }

  function approveRequest(requestId, { deviceName, ttlHours } = {}, { port } = {}) {
    sweepAll()
    const record = incomingRequests.get(String(requestId || ''))
    if (!record || record.status !== 'pending') {
      throw httpError(404, 'Pairing request is no longer pending.', 'LAN_PAIR_NOT_PENDING')
    }
    const finalName = normalizeLanAccessText(deviceName, 64) || record.deviceName
    const issued = getRepository().issuePairedClient({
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
    const state = readState({ port })
    broadcastEvent('state_changed', state)
    logger.info('LAN pairing request approved', { requestId: record.id, peerInstanceId: record.peerInstanceId, deviceName: finalName })
    return state
  }

  function rejectRequest(requestId, { muteMinutes } = {}, { port } = {}) {
    sweepAll()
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
    const state = readState({ port })
    broadcastEvent('state_changed', state)
    logger.info('LAN pairing request rejected', { requestId: record.id, peerInstanceId: record.peerInstanceId, muteMinutes: numericMute || 0 })
    return state
  }

  function unmute(key) {
    const normalized = normalizeLanAccessText(key, 128)
    if (!normalized) throw httpError(400, 'Mute key is required.')
    mutedPeers.delete(normalized)
    rejectCooldowns.delete(normalized)
  }

  function clearAll() {
    incomingRequests.clear()
    rejectCooldowns.clear()
    mutedPeers.clear()
  }

  return {
    listPending,
    listActiveMutedPeers,
    sweepExpired,
    rejectAllPending,
    createRequest,
    readStatus,
    claimApproved,
    cancelRequest,
    approveRequest,
    rejectRequest,
    unmute,
    clearAll,
  }
}
