import { sendJson } from '../../utils/response.mjs'
import { logger } from '../../utils/logger.mjs'
import { toSseWireEvent } from '../../utils/sse-wire.mjs'
import { projectEventForClient, projectStateForClient, sessionAttachmentUrlFor } from '../../client-attachments.mjs'
import { createConnectionProjector } from '../../message-log.mjs'
import { globalEventLog } from '../../event-log.mjs'
import {
  getActiveGlobalSseClientCount,
  registerActiveGlobalSseClient,
} from '../../agent-session-events.mjs'
import {
  getSessionState,
  getSessionEventBus,
  tryAcquireSse,
  releaseSse,
  isSseConnected,
  restoreAgent,
  touchSession,
  stripSplitSessionState,
  agentEvents,
} from '../../agent-manager.mjs'
import {
  createSseUpdateThrottle,
  writeSseEvent,
  writeSseKeepAlive,
} from '../sse-transport.mjs'

export { getActiveGlobalSseClientCount }

/**
 * HEAD request to check whether the SSE stream for a session is available.
 * Returns 200 if available, 409 if already connected, 404 if session not found.
 */
export async function handleStreamHead(req, res, sessionId) {
  if (!getSessionEventBus(sessionId)) {
    const restored = await restoreAgent(sessionId)
    if (!restored) {
      sendJson(res, 404, { error: 'Session not found' })
      return
    }
  }

  if (isSseConnected(sessionId)) {
    sendJson(res, 409, { error: 'Session is already active in another tab' })
    return
  }

  res.writeHead(200, { 'content-length': '0' })
  res.end()
}

/**
 * 解析 SSE 续传游标：标准 `Last-Event-ID` 头优先，其次 `?lastEventId=`。
 *
 * 浏览器 `EventSource` 在自动重连时会把收到的最后一个 `id:` 放进
 * `Last-Event-ID` 请求头，所以服务端只要发过 `id:`，续传就是零客户端改造。
 */
function parseLastEventId(req, url) {
  const header = req?.headers?.['last-event-id']
  const rawHeader = Array.isArray(header) ? header[0] : header
  for (const candidate of [rawHeader, url?.searchParams?.get('lastEventId')]) {
    const value = Number(candidate)
    if (Number.isInteger(value) && value > 0) return value
  }
  return null
}

function isConnectionClosed(req, res) {
  return Boolean(req?.destroyed || res?.destroyed || res?.closed || res?.writableEnded)
}

/** Stream global agent events over SSE with optional Last-Event-ID replay. */
export function handleGlobalStream(req, res, url) {
  if (isConnectionClosed(req, res)) return

  let failureLogged = false
  let cleanedUp = false
  let unregisterGlobalClient = null
  let keepAlive = null
  const projector = createConnectionProjector()
  const logFailure = (failureType, error) => {
    if (failureLogged || cleanedUp) return
    failureLogged = true
    logger.warn('Global agent SSE connection failure', {
      streamScope: 'global',
      failureType,
      errorName: error instanceof Error ? error.name : typeof error,
    })
  }

  const writeEvent = (event) => {
    try {
      const eventSessionId = typeof event.sessionId === 'string' ? event.sessionId : ''
      const projected = projector.project(eventSessionId, event)
      const payload = toSseWireEvent(projectEventForClient(projected, sessionAttachmentUrlFor(eventSessionId)))
      writeSseEvent(res, payload.type || 'agent_event', payload, Number.isInteger(event.logSeq) ? event.logSeq : undefined)
    } catch (error) {
      logFailure('event_write_failed', error)
      cleanup()
    }
  }
  const updateThrottle = createSseUpdateThrottle({ write: writeEvent })
  const onAgentEvent = (event) => updateThrottle.push(event)

  const cleanup = () => {
    if (cleanedUp) return
    cleanedUp = true
    if (keepAlive) {
      clearInterval(keepAlive)
      keepAlive = null
    }
    updateThrottle.dispose()
    projector.clear()
    unregisterGlobalClient?.()
    unregisterGlobalClient = null
    agentEvents.removeListener('agent_event', onAgentEvent)
    if (!res.writableEnded) {
      res.end()
    }
  }

  req.on?.('close', cleanup)
  res.on?.('close', cleanup)
  req.on?.('error', (error) => {
    logFailure('request_socket_error', error)
    cleanup()
  })
  res.on?.('error', (error) => {
    logFailure('response_socket_error', error)
    cleanup()
  })

  try {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      'connection': 'keep-alive',
      'x-accel-buffering': 'no',
    })
    res.flushHeaders()
  } catch (error) {
    logFailure('stream_init_failed', error)
    cleanup()
    return
  }

  if (cleanedUp || isConnectionClosed(req, res)) {
    cleanup()
    return
  }

  const lastEventId = parseLastEventId(req, url)
  if (lastEventId !== null) {
    try {
      const { frames, gap } = globalEventLog.since(lastEventId)
      for (const entry of frames) {
        if (cleanedUp || isConnectionClosed(req, res)) {
          cleanup()
          return
        }
        writeSseEvent(res, entry.frame.type || 'agent_event', entry.frame, entry.seq)
      }
      if (gap) {
        if (cleanedUp || isConnectionClosed(req, res)) {
          cleanup()
          return
        }
        writeSseEvent(res, 'resync', { reason: 'event-log-gap', since: lastEventId })
      }
    } catch (error) {
      logFailure('replay_failed', error)
      cleanup()
      return
    }
  }

  if (cleanedUp || isConnectionClosed(req, res)) {
    cleanup()
    return
  }

  keepAlive = setInterval(() => {
    try {
      writeSseKeepAlive(res)
    } catch (error) {
      logFailure('keepalive_write_failed', error)
      cleanup()
    }
  }, 15000)

  agentEvents.on('agent_event', onAgentEvent)
  unregisterGlobalClient = registerActiveGlobalSseClient()
}

/** Stream events for a single session over SSE with exclusive tab acquisition. */
export async function handleStream(req, res, sessionId) {
  if (isConnectionClosed(req, res)) return

  let failureLogged = false
  let cleanedUp = false
  let sseAcquired = false
  let disconnectedBeforeAttach = false
  let keepAlive = null
  let eventBus = null
  const projector = createConnectionProjector()
  const logFailure = (failureType, error) => {
    if (failureLogged || cleanedUp) return
    failureLogged = true
    logger.warn('Session agent SSE connection failure', {
      streamScope: 'session',
      sessionId,
      failureType,
      errorName: error instanceof Error ? error.name : typeof error,
    })
  }
  const releaseConnection = () => {
    if (!sseAcquired) return
    sseAcquired = false
    releaseSse(sessionId)
  }
  const onEarlyClose = () => {
    disconnectedBeforeAttach = true
  }
  const detachEarlyClose = () => {
    req.removeListener?.('close', onEarlyClose)
    res.removeListener?.('close', onEarlyClose)
  }

  req.on?.('close', onEarlyClose)
  res.on?.('close', onEarlyClose)
  try {
    eventBus = getSessionEventBus(sessionId)
    if (!eventBus) {
      const restored = await restoreAgent(sessionId)
      if (disconnectedBeforeAttach || isConnectionClosed(req, res)) {
        return
      }
      if (restored) {
        eventBus = restored.eventBus
      } else {
        sendJson(res, 404, { error: 'Session not found' })
        return
      }
    }

    if (disconnectedBeforeAttach || isConnectionClosed(req, res)) {
      return
    }

    if (!tryAcquireSse(sessionId)) {
      sendJson(res, 409, { error: 'Session is already active in another tab' })
      return
    }
    sseAcquired = true
  } finally {
    detachEarlyClose()
  }

  const writeEvent = (event) => {
    try {
      const projected = projector.project(sessionId, event)
      const payload = toSseWireEvent(projectEventForClient(projected, sessionAttachmentUrlFor(sessionId)))
      writeSseEvent(res, payload.type, payload, Number.isInteger(event.logSeq) ? event.logSeq : undefined)
    } catch (error) {
      logFailure('event_write_failed', error)
      cleanup()
    }
  }
  const updateThrottle = createSseUpdateThrottle({ write: writeEvent })
  const onAgentEvent = (event) => updateThrottle.push(event)

  const cleanup = () => {
    if (cleanedUp) return
    cleanedUp = true
    if (keepAlive) {
      clearInterval(keepAlive)
      keepAlive = null
    }
    updateThrottle.dispose()
    projector.clear()
    eventBus?.removeListener('agent_event', onAgentEvent)
    releaseConnection()
    if (!res.writableEnded) {
      res.end()
    }
  }

  req.on?.('close', cleanup)
  res.on?.('close', cleanup)
  req.on?.('error', (error) => {
    logFailure('request_socket_error', error)
    cleanup()
  })
  res.on?.('error', (error) => {
    logFailure('response_socket_error', error)
    cleanup()
  })

  if (isConnectionClosed(req, res)) {
    cleanup()
    return
  }

  try {
    touchSession(sessionId)
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      'connection': 'keep-alive',
      'x-accel-buffering': 'no',
    })
  } catch (error) {
    logFailure('stream_init_failed', error)
    cleanup()
    return
  }

  if (cleanedUp || isConnectionClosed(req, res)) {
    cleanup()
    return
  }

  const state = getSessionState(sessionId)
  if (state) {
    try {
      const snapshot = projectStateForClient(stripSplitSessionState(state), sessionAttachmentUrlFor(sessionId))
      writeSseEvent(res, 'state', snapshot)
      const total = Number.isInteger(snapshot.messagesSummary?.count)
        ? snapshot.messagesSummary.count
        : (Array.isArray(state.messages) ? state.messages.length : 0)
      projector.seed(sessionId, total, Number.isInteger(snapshot.logVersion) ? snapshot.logVersion : 0)
    } catch (error) {
      logFailure('initial_state_write_failed', error)
      cleanup()
      return
    }
  }

  if (cleanedUp || isConnectionClosed(req, res)) {
    cleanup()
    return
  }

  keepAlive = setInterval(() => {
    try {
      writeSseKeepAlive(res)
    } catch (error) {
      logFailure('keepalive_write_failed', error)
      cleanup()
    }
  }, 15000)

  eventBus.on('agent_event', onAgentEvent)
}
