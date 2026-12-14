import { sendJson, decodeSegment } from '../utils/response.mjs'
import { listSessions } from '../agent-manager.mjs'
import { handleSessionLeaseRoute } from './agent/lease.mjs'
import { handleGlobalStream, handleStream, handleStreamHead } from './agent/stream.mjs'
import { handleSessionAssetsAndRollbackRoute } from './agent/assets-rollback.mjs'
import { handleSessionCoreRoute } from './agent/session-routes.mjs'

/** Dispatch `/api/agents/*` HTTP and SSE requests to their route modules. */
export async function handleAgentApi(req, res, url, context = {}) {
  const pathname = url.pathname
  const parts = pathname.split('/').filter(Boolean)

  if (req.method === 'GET' && pathname === '/api/agents') {
    sendJson(res, 200, { sessions: listSessions() })
    return
  }

  if (req.method === 'GET' && pathname === '/api/agents/events') {
    handleGlobalStream(req, res, url)
    return
  }

  if (parts.length < 3 || parts[1] !== 'agents') {
    const error = new Error('Not found')
    error.statusCode = 404
    throw error
  }

  const sessionId = decodeSegment(parts[2])
  if (!sessionId) {
    const error = new Error('Missing session ID')
    error.statusCode = 400
    throw error
  }

  const subPath = parts.slice(3).join('/')

  if (subPath === 'lease' && await handleSessionLeaseRoute(req, res, sessionId)) {
    return
  }

  if (subPath === 'stream') {
    if (req.method === 'GET') {
      await handleStream(req, res, sessionId)
      return
    }
    if (req.method === 'HEAD') {
      await handleStreamHead(req, res, sessionId)
      return
    }
  }

  if (await handleSessionAssetsAndRollbackRoute(req, res, url, sessionId, subPath)) {
    return
  }

  if (subPath === 'inline-cards' || subPath.startsWith('inline-cards/')) {
    const { handleSessionInlineCardsRoute } = await import('./agent/inline-cards.mjs')
    if (await handleSessionInlineCardsRoute(req, res, url, context, sessionId, subPath, parts)) {
      return
    }
  }

  if (await handleSessionCoreRoute(req, res, url, context, sessionId, subPath, parts)) {
    return
  }

  const error = new Error('Not found')
  error.statusCode = 404
  throw error
}

export { SSE_MESSAGE_UPDATE_THROTTLE_MS, SSE_COALESCED_EVENTS, SSE_BACKPRESSURE_BYTES, createSseUpdateThrottle } from './sse-transport.mjs'
