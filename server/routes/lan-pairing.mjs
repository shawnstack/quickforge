import { sendJson, readJsonBody } from '../utils/response.mjs'
import {
  approveIncomingPairRequest,
  cancelIncomingPairRequest,
  cancelOutgoingPairRequest,
  claimApprovedPairRequest,
  createIncomingPairRequest,
  getLocalPairingIdentity,
  initiateOutgoingPairRequest,
  readIncomingPairRequestStatus,
  readLanPairingState,
  rejectIncomingPairRequest,
  removeConnectedHost,
  renameAuthorizedClient,
  renameConnectedHost,
  revokeAuthorizedClient,
  subscribeLanPairingEvents,
  triggerLanPairingScan,
  unmuteLanPeer,
  updateLanPairingConfig,
} from '../lan-pairing-service.mjs'

function requireLocal(context) {
  if (!context.isLocalRequest) {
    const error = new Error('LAN pairing settings can only be changed from this machine.')
    error.statusCode = 403
    throw error
  }
}

/** 处理局域网互发现与严格单向配对的全部 HTTP / SSE 路由；未命中返回 false。 */
export async function handleLanPairingRoutes(req, res, url, context = {}) {
  const pathname = url.pathname

  if (req.method === 'GET' && pathname === '/api/lan-access/identity') {
    sendJson(res, 200, getLocalPairingIdentity({ port: context.port }))
    return true
  }

  if (req.method === 'POST' && pathname === '/api/lan-access/pair-requests') {
    const body = await readJsonBody(req, 4096)
    const result = createIncomingPairRequest(body, { remoteAddress: req.socket?.remoteAddress })
    sendJson(res, 201, result)
    return true
  }

  const statusMatch = /^\/api\/lan-access\/pair-requests\/([^/]+)\/status$/.exec(pathname)
  if (req.method === 'GET' && statusMatch) {
    const requestId = decodeURIComponent(statusMatch[1])
    const claimSecret = String(req.headers?.['x-quickforge-pair-secret'] || url.searchParams.get('secret') || '')
    sendJson(res, 200, readIncomingPairRequestStatus(requestId, claimSecret))
    return true
  }

  const claimMatch = /^\/api\/lan-access\/pair-requests\/([^/]+)\/claim$/.exec(pathname)
  if (req.method === 'POST' && claimMatch) {
    const requestId = decodeURIComponent(claimMatch[1])
    const body = await readJsonBody(req, 2048)
    const claimSecret = typeof body?.claimSecret === 'string'
      ? body.claimSecret
      : String(req.headers?.['x-quickforge-pair-secret'] || '')
    sendJson(res, 200, claimApprovedPairRequest(requestId, claimSecret))
    return true
  }

  const cancelMatch = /^\/api\/lan-access\/pair-requests\/([^/]+)\/cancel$/.exec(pathname)
  if (req.method === 'POST' && cancelMatch) {
    const requestId = decodeURIComponent(cancelMatch[1])
    const body = await readJsonBody(req, 2048)
    const claimSecret = typeof body?.claimSecret === 'string'
      ? body.claimSecret
      : String(req.headers?.['x-quickforge-pair-secret'] || '')
    sendJson(res, 200, cancelIncomingPairRequest(requestId, claimSecret))
    return true
  }

  if (req.method === 'GET' && pathname === '/api/lan-access/pairing/state') {
    requireLocal(context)
    sendJson(res, 200, readLanPairingState({ port: context.port }))
    return true
  }

  if (req.method === 'GET' && pathname === '/api/lan-access/pairing/events') {
    requireLocal(context)
    subscribeLanPairingEvents(req, res, { port: context.port })
    return true
  }

  if (req.method === 'PUT' && pathname === '/api/lan-access/pairing/config') {
    requireLocal(context)
    const body = await readJsonBody(req, 2048)
    const state = updateLanPairingConfig({
      deviceName: typeof body?.deviceName === 'string' ? body.deviceName : undefined,
      discoverable: typeof body?.discoverable === 'boolean' ? body.discoverable : undefined,
      allowRequests: typeof body?.allowRequests === 'boolean' ? body.allowRequests : undefined,
    }, { port: context.port })
    sendJson(res, 200, { ok: true, ...state })
    return true
  }

  if (req.method === 'POST' && pathname === '/api/lan-access/pairing/scan') {
    requireLocal(context)
    const state = await triggerLanPairingScan({ port: context.port })
    sendJson(res, 200, { ok: true, ...state })
    return true
  }

  if (req.method === 'POST' && pathname === '/api/lan-access/pairing/initiate') {
    requireLocal(context)
    const body = await readJsonBody(req, 2048)
    const request = await initiateOutgoingPairRequest({
      targetBaseUrl: body?.targetBaseUrl,
      targetInstanceId: body?.targetInstanceId,
      targetName: body?.targetName,
      targetPlatform: body?.targetPlatform,
    })
    sendJson(res, 201, { ok: true, request })
    return true
  }

  const outgoingCancelMatch = /^\/api\/lan-access\/pairing\/outgoing\/([^/]+)\/cancel$/.exec(pathname)
  if (req.method === 'POST' && outgoingCancelMatch) {
    requireLocal(context)
    const state = await cancelOutgoingPairRequest(decodeURIComponent(outgoingCancelMatch[1]))
    sendJson(res, 200, { ok: true, ...state })
    return true
  }

  const incomingApproveMatch = /^\/api\/lan-access\/pairing\/incoming\/([^/]+)\/approve$/.exec(pathname)
  if (req.method === 'POST' && incomingApproveMatch) {
    requireLocal(context)
    const body = await readJsonBody(req, 2048)
    const state = approveIncomingPairRequest(
      decodeURIComponent(incomingApproveMatch[1]),
      {
        deviceName: typeof body?.deviceName === 'string' ? body.deviceName : undefined,
        ttlHours: body?.ttlHours === null ? null : body?.ttlHours,
      },
      { port: context.port },
    )
    sendJson(res, 200, { ok: true, ...state })
    return true
  }

  const incomingRejectMatch = /^\/api\/lan-access\/pairing\/incoming\/([^/]+)\/reject$/.exec(pathname)
  if (req.method === 'POST' && incomingRejectMatch) {
    requireLocal(context)
    const body = await readJsonBody(req, 2048)
    const state = rejectIncomingPairRequest(
      decodeURIComponent(incomingRejectMatch[1]),
      { muteMinutes: body?.muteMinutes },
      { port: context.port },
    )
    sendJson(res, 200, { ok: true, ...state })
    return true
  }

  if (req.method === 'POST' && pathname === '/api/lan-access/pairing/unmute') {
    requireLocal(context)
    const body = await readJsonBody(req, 1024)
    const state = unmuteLanPeer(body?.key, { port: context.port })
    sendJson(res, 200, { ok: true, ...state })
    return true
  }

  const clientMatch = /^\/api\/lan-access\/pairing\/clients\/([^/]+)$/.exec(pathname)
  if (req.method === 'DELETE' && clientMatch) {
    requireLocal(context)
    const state = revokeAuthorizedClient(decodeURIComponent(clientMatch[1]), { port: context.port })
    sendJson(res, 200, { ok: true, ...state })
    return true
  }
  if (req.method === 'PATCH' && clientMatch) {
    requireLocal(context)
    const body = await readJsonBody(req, 1024)
    const nextName = typeof body?.deviceName === 'string'
      ? body.deviceName
      : typeof body?.name === 'string'
        ? body.name
        : ''
    const state = renameAuthorizedClient(decodeURIComponent(clientMatch[1]), nextName, { port: context.port })
    sendJson(res, 200, { ok: true, ...state })
    return true
  }

  const hostMatch = /^\/api\/lan-access\/pairing\/hosts\/([^/]+)$/.exec(pathname)
  if (req.method === 'DELETE' && hostMatch) {
    requireLocal(context)
    const state = removeConnectedHost(decodeURIComponent(hostMatch[1]), { port: context.port })
    sendJson(res, 200, { ok: true, ...state })
    return true
  }
  if (req.method === 'PATCH' && hostMatch) {
    requireLocal(context)
    const body = await readJsonBody(req, 1024)
    const nextName = typeof body?.name === 'string' ? body.name : ''
    const state = renameConnectedHost(decodeURIComponent(hostMatch[1]), nextName, { port: context.port })
    sendJson(res, 200, { ok: true, ...state })
    return true
  }

  return false
}
