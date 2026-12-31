import { createRandomToken } from './utils/password-auth.mjs'
import { normalizeLanAccessText } from './sqlite/lan-access-codec.mjs'
import { getLanIpv4Addresses, isLanPeerHostname, isLoopbackAddress } from './utils/network.mjs'
import { logger } from './utils/logger.mjs'

const PAIR_REQUEST_TTL_MS = 60_000
const OUTGOING_POLL_INTERVAL_MS = 1200

function httpError(statusCode, message, errorCode) {
  const error = new Error(message)
  error.statusCode = statusCode
  if (errorCode) error.errorCode = errorCode
  return error
}

export function publicOutgoingRequest(req) {
  return {
    id: req.id,
    remoteRequestId: req.remoteRequestId,
    targetInstanceId: req.targetInstanceId,
    targetName: req.targetName,
    targetPlatform: req.targetPlatform,
    targetBaseUrl: req.targetBaseUrl,
    sasCode: req.sasCode,
    status: req.status,
    error: req.error || null,
    createdAt: new Date(req.createdAtMs).toISOString(),
    expiresAt: new Date(req.expiresAtMs).toISOString(),
  }
}

/** 局域网出站配对控制器：负责跨机发起配对、后台轮询审批状态、一次性换票入库与取消联动。 */
export function createOutgoingPairingController({
  getRepository,
  getFetchImpl,
  getRuntimeInfo,
  getAllowLoopback,
  platformLabel,
  broadcastEvent,
  readState,
  onHostConnected,
}) {
  const outgoingRequests = new Map()

  function normalizeTargetBaseUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim()
    if (!trimmed) throw httpError(400, 'Target address is required.', 'LAN_PAIR_INVALID_URL')
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
    let parsed
    try {
      parsed = new URL(withScheme)
    } catch {
      throw httpError(400, 'Invalid target address.', 'LAN_PAIR_INVALID_URL')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw httpError(400, 'Only http/https LAN addresses are supported.', 'LAN_PAIR_INVALID_URL')
    }
    if (parsed.username || parsed.password) {
      throw httpError(400, 'Credentials are not allowed in LAN target URL.', 'LAN_PAIR_INVALID_URL')
    }
    if (!isLanPeerHostname(parsed.hostname, { allowLoopback: getAllowLoopback() })) {
      throw httpError(400, 'Target address must be a LAN or Tailscale address.', 'LAN_PAIR_UNSUPPORTED_HOST')
    }
    if (!parsed.port) parsed.port = '5176'
    return parsed.origin
  }

  function isSelfTarget(targetOrigin) {
    try {
      const parsed = new URL(targetOrigin)
      const targetPort = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80))
      if (targetPort !== Number(getRuntimeInfo().port)) return false
      const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
      if (isLoopbackAddress(hostname)) return true
      return getLanIpv4Addresses().includes(hostname)
    } catch {
      return false
    }
  }

  function stopPolling(localId) {
    const record = outgoingRequests.get(localId)
    if (record?.pollTimer) {
      clearInterval(record.pollTimer)
      record.pollTimer = null
    }
  }

  function finishOutgoing(localId, record, status, error = null) {
    stopPolling(localId)
    record.status = status
    record.error = error
    outgoingRequests.delete(localId)
    broadcastEvent('outgoing_update', { request: publicOutgoingRequest(record) })
    broadcastEvent('state_changed', readState())
  }

  async function pollStatus(localId) {
    const record = outgoingRequests.get(localId)
    if (!record || record.status !== 'pending') {
      stopPolling(localId)
      return
    }
    if (Date.now() > record.expiresAtMs + 3_000) {
      finishOutgoing(localId, record, 'expired', 'Pairing request timed out.')
      return
    }

    const fetchImpl = getFetchImpl()
    try {
      const statusUrl = `${record.targetBaseUrl}/api/lan-access/pair-requests/${encodeURIComponent(record.remoteRequestId)}/status`
      const response = await fetchImpl(statusUrl, {
        method: 'GET',
        headers: { 'x-quickforge-pair-secret': record.claimSecret },
        signal: AbortSignal.timeout(4000),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        if (response.status === 404 || response.status === 403) {
          finishOutgoing(localId, record, 'expired', data?.error || 'Pairing request closed.')
        }
        return
      }

      if (data.status === 'approved') {
        stopPolling(localId)
        const claimUrl = `${record.targetBaseUrl}/api/lan-access/pair-requests/${encodeURIComponent(record.remoteRequestId)}/claim`
        const claimRes = await fetchImpl(claimUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ claimSecret: record.claimSecret }),
          signal: AbortSignal.timeout(5000),
        })
        const claimPayload = await claimRes.json().catch(() => ({}))
        if (!claimRes.ok || !claimPayload?.token) {
          finishOutgoing(localId, record, 'failed', claimPayload?.error || 'Failed to claim pairing token.')
          return
        }
        const savedHost = getRepository().upsertConnectedHost({
          peerInstanceId: claimPayload.host?.instanceId || record.targetInstanceId,
          name: claimPayload.host?.name || record.targetName,
          platform: claimPayload.host?.platform || record.targetPlatform,
          baseUrl: record.targetBaseUrl,
          token: claimPayload.token,
          expiresAt: claimPayload.expiresAt ?? null,
        })
        onHostConnected?.(savedHost)
        finishOutgoing(localId, record, 'approved', null)
        logger.info('LAN pairing completed (outgoing approved)', {
          targetName: record.targetName,
          targetBaseUrl: record.targetBaseUrl,
        })
        return
      }

      if (data.status === 'rejected' || data.status === 'expired' || data.status === 'cancelled') {
        const message = data.reason === 'muted'
          ? 'Target host rejected and muted pairing requests for 10 minutes.'
          : data.status === 'rejected'
            ? 'Target host rejected the pairing request.'
            : data.status === 'expired'
              ? 'Pairing request timed out.'
              : 'Pairing request cancelled.'
        finishOutgoing(localId, record, data.status, message)
      }
    } catch {
      // 偶发网络抖动，等待下一轮轮询。
    }
  }

  async function initiate({ targetBaseUrl, targetInstanceId, targetName, targetPlatform } = {}) {
    const config = getRepository().ensureConfig()
    const normalizedBaseUrl = normalizeTargetBaseUrl(targetBaseUrl)
    if (!getAllowLoopback() && isSelfTarget(normalizedBaseUrl)) {
      throw httpError(400, 'Cannot pair with this machine itself.', 'LAN_PAIR_SELF')
    }

    for (const existing of outgoingRequests.values()) {
      if (existing.status === 'pending' && existing.targetBaseUrl === normalizedBaseUrl) {
        throw httpError(409, 'A pairing request to this host is already pending.', 'LAN_PAIR_ALREADY_PENDING')
      }
    }

    const fetchImpl = getFetchImpl()
    let resolvedInstanceId = normalizeLanAccessText(targetInstanceId, 128) || ''
    let resolvedName = normalizeLanAccessText(targetName, 64) || ''
    let resolvedPlatform = normalizeLanAccessText(targetPlatform, 32) || ''

    if (!resolvedInstanceId || !resolvedName) {
      let identityRes
      try {
        identityRes = await fetchImpl(`${normalizedBaseUrl}/api/lan-access/identity`, {
          method: 'GET',
          signal: AbortSignal.timeout(4000),
        })
      } catch {
        throw httpError(502, `Unable to reach QuickForge at ${normalizedBaseUrl}.`, 'LAN_PAIR_UNREACHABLE')
      }
      const identityPayload = await identityRes.json().catch(() => ({}))
      if (!identityRes.ok) {
        throw httpError(identityRes.status, identityPayload?.error || 'Target host refused identity check.', 'LAN_PAIR_TARGET_REFUSED')
      }
      resolvedInstanceId = identityPayload.instanceId || resolvedInstanceId
      resolvedName = identityPayload.name || resolvedName || normalizedBaseUrl
      resolvedPlatform = identityPayload.platform || resolvedPlatform || 'unknown'
      if (resolvedInstanceId === config.instanceId) {
        throw httpError(400, 'Cannot pair with this machine itself.', 'LAN_PAIR_SELF')
      }
    }

    let createRes
    try {
      createRes = await fetchImpl(`${normalizedBaseUrl}/api/lan-access/pair-requests`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          instanceId: config.instanceId,
          name: config.deviceName,
          platform: platformLabel(),
          version: getRuntimeInfo().version,
        }),
        signal: AbortSignal.timeout(5000),
      })
    } catch {
      throw httpError(502, `Unable to connect to ${normalizedBaseUrl}.`, 'LAN_PAIR_UNREACHABLE')
    }

    const createPayload = await createRes.json().catch(() => ({}))
    if (!createRes.ok) {
      throw httpError(createRes.status, createPayload?.error || 'Pairing request was rejected by target host.', 'LAN_PAIR_REMOTE_ERROR')
    }

    const localId = createRandomToken(14)
    const nowMs = Date.now()
    const expiresAtMs = Date.parse(createPayload.expiresAt) || (nowMs + PAIR_REQUEST_TTL_MS)
    const record = {
      id: localId,
      remoteRequestId: createPayload.requestId,
      claimSecret: createPayload.claimSecret,
      targetInstanceId: createPayload.host?.instanceId || resolvedInstanceId,
      targetName: createPayload.host?.name || resolvedName || normalizedBaseUrl,
      targetPlatform: createPayload.host?.platform || resolvedPlatform || 'unknown',
      targetBaseUrl: normalizedBaseUrl,
      sasCode: createPayload.sasCode,
      status: 'pending',
      error: null,
      createdAtMs: nowMs,
      expiresAtMs,
      pollTimer: null,
    }
    outgoingRequests.set(localId, record)
    record.pollTimer = setInterval(() => {
      void pollStatus(localId)
    }, OUTGOING_POLL_INTERVAL_MS)
    record.pollTimer.unref?.()

    broadcastEvent('outgoing_update', { request: publicOutgoingRequest(record) })
    broadcastEvent('state_changed', readState())
    return publicOutgoingRequest(record)
  }

  async function cancel(localId) {
    const record = outgoingRequests.get(String(localId || ''))
    if (!record) return readState()
    stopPolling(record.id)
    record.status = 'cancelled'
    outgoingRequests.delete(record.id)

    try {
      await getFetchImpl()(
        `${record.targetBaseUrl}/api/lan-access/pair-requests/${encodeURIComponent(record.remoteRequestId)}/cancel`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ claimSecret: record.claimSecret }),
          signal: AbortSignal.timeout(3000),
        },
      )
    } catch {
      // 远端不可达时仍清理本地等待状态。
    }

    broadcastEvent('outgoing_update', { request: publicOutgoingRequest(record) })
    const state = readState()
    broadcastEvent('state_changed', state)
    return state
  }

  function listPending() {
    return Array.from(outgoingRequests.values())
      .filter((item) => item.status === 'pending')
      .map(publicOutgoingRequest)
  }

  function clearAll() {
    for (const record of outgoingRequests.values()) {
      if (record.pollTimer) clearInterval(record.pollTimer)
    }
    outgoingRequests.clear()
  }

  return { initiate, cancel, listPending, clearAll }
}
