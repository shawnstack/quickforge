import { sendJson, readJsonBody } from '../../utils/response.mjs'
import {
  acquireSessionLease,
  takeOverSessionLease,
  releaseSessionLease,
  getSessionLease,
  canWriteSession,
} from '../../agent-session-lease.mjs'

const CLIENT_ID_HEADER = 'x-quickforge-client-id'
const SELF_SESSION_HEADER = 'x-quickforge-agent-session'

export function clientIdFromRequest(req) {
  const raw = req?.headers?.[CLIENT_ID_HEADER]
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function isSelfSessionRequest(req, sessionId) {
  const raw = req?.headers?.[SELF_SESSION_HEADER]
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' && value.trim() === sessionId
}

function leaseError(sessionId, holder) {
  const error = new Error('This session is open for writing in another window')
  error.statusCode = 409
  error.errorCode = 'SESSION_LEASE_HELD'
  error.sessionId = sessionId
  error.holder = holder
  return error
}

/**
 * clientId 想用但用不了（超长 / 只有空白）。POST 与 takeover 都会走到这里，
 * 若不单独区分就会并进通用的 409「另一个窗口在写」——一个畸形标识会让这个
 * 窗口永远拿不到租约，提示还指向一个并不存在的抢占者，点「接管」照样 409。
 */
function unusableClientIdError() {
  const error = new Error('Session lease client id is unusable')
  error.statusCode = 400
  error.errorCode = 'SESSION_LEASE_INVALID_CLIENT_ID'
  return error
}

/**
 * Reject a write from a client that does not own the session lease. Called at
 * the top of every mutating route so the "check then act" gap that used to sit
 * between `state.isStreaming` and `prompt()` cannot be exploited by a second
 * window.
 */
export function assertSessionWriteAccess(req, sessionId) {
  const access = canWriteSession(sessionId, clientIdFromRequest(req))
  if (access.ok) return
  throw leaseError(sessionId, access.holder)
}

/** Handle GET/POST/DELETE `/api/agents/:sessionId/lease` routes. */
export async function handleSessionLeaseRoute(req, res, sessionId) {
  if (req.method === 'GET') {
    sendJson(res, 200, { sessionId, lease: getSessionLease(sessionId) })
    return true
  }
  if (req.method === 'POST') {
    const body = await readJsonBody(req)
    const clientId = clientIdFromRequest(req) ?? (typeof body?.clientId === 'string' ? body.clientId : null)
    if (!clientId) {
      const error = new Error('Missing client id for session lease')
      error.statusCode = 400
      error.errorCode = 'SESSION_LEASE_CLIENT_ID_REQUIRED'
      throw error
    }
    const result = body?.takeover === true
      ? takeOverSessionLease(sessionId, clientId)
      : acquireSessionLease(sessionId, clientId)
    if (!result.ok && result.reason === 'invalid') throw unusableClientIdError()
    if (!result.ok) {
      sendJson(res, 409, {
        error: 'This session is open for writing in another window',
        code: 'SESSION_LEASE_HELD',
        sessionId,
        lease: result.lease ?? getSessionLease(sessionId),
      })
      return true
    }
    sendJson(res, 200, { sessionId, lease: result.lease, acquired: result.acquired === true })
    return true
  }
  if (req.method === 'DELETE') {
    const clientId = clientIdFromRequest(req)
    if (!clientId) {
      const error = new Error('Missing client id for session lease')
      error.statusCode = 400
      error.errorCode = 'SESSION_LEASE_CLIENT_ID_REQUIRED'
      throw error
    }
    const result = releaseSessionLease(sessionId, clientId)
    if (!result.ok) {
      sendJson(res, 409, {
        error: 'This session is open for writing in another window',
        code: 'SESSION_LEASE_HELD',
        sessionId,
        lease: getSessionLease(sessionId),
      })
      return true
    }
    sendJson(res, 200, { sessionId, released: result.released === true })
    return true
  }
  return false
}
