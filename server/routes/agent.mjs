import { sendJson, readJsonBody, decodeSegment } from '../utils/response.mjs'
import { createTextAttachment, isTextAttachmentPath } from '../text-attachments.mjs'
import { getSessionTurnRollbackPreview, rollbackSessionTurn } from '../session-file-backups.mjs'
import { openPathInFileManager } from '../utils/platform.mjs'
import { isCommandLogPath, readCommandLog } from '../utils/command-log.mjs'
import { logger } from '../utils/logger.mjs'
import { toSseWireEvent } from '../utils/sse-wire.mjs'
import { projectEventForClient, projectMessagesForClient, projectStateForClient, sessionAttachmentUrlFor } from '../client-attachments.mjs'
import { createConnectionProjector, projectSessionSnapshot } from '../message-log.mjs'
import { globalEventLog } from '../event-log.mjs'
import { resolveModelBinding } from '../model-catalog.mjs'
import {
  createAgent,
  runPrompt,
  abortRun,
  steerAgent,
  followUpAgent,
  getSessionState,
  getSessionStatus,
  getSessionContextBudget,
  getSessionEventBus,
  tryAcquireSse,
  releaseSse,
  isSseConnected,
  destroyAgent,
  restoreAgent,
  touchSession,
  listSessions,
  ensureFullyMaterialized,
  updateSessionAccessMode,
  updateSessionTitle,
  updateSessionYoloMode,
  updateSessionModel,
  updateSessionThinkingLevel,
  approveToolCall,
  rejectToolCall,
  answerAsk,
  abortToolCall,
  rollbackSessionMessages,
  isSessionFileRollbackBusy,
  continueSession,
  requestSessionCompaction,
  stripSplitSessionState,
  agentEvents,
} from '../agent-manager.mjs'
import {
  acquireSessionLease,
  takeOverSessionLease,
  releaseSessionLease,
  getSessionLease,
  canWriteSession,
} from '../agent-session-lease.mjs'
import { agentSessions } from '../agent-session-store.mjs'
import { isGoalAction } from '../agent-goal-state.mjs'
import {
  createSseUpdateThrottle,
  writeSseEvent,
  writeSseKeepAlive,
} from './sse-transport.mjs'

const RESTORE_ONLY_AGENT_CONFIG_FIELDS = [
  'restoredGoal',
  'persistedStateVersion',
  'persistedStorageRevision',
  'persistedStateJson',
  'persistedMessageStorage',
  'persistedMessageCount',
  'persistedTailDigest',
]

function clientAgentConfig(body) {
  const config = { ...(body && typeof body === 'object' ? body : {}) }
  for (const field of RESTORE_ONLY_AGENT_CONFIG_FIELDS) delete config[field]
  return config
}

const CLIENT_ID_HEADER = 'x-quickforge-client-id'

function clientIdFromRequest(req) {
  const raw = req?.headers?.[CLIENT_ID_HEADER]
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

const SELF_SESSION_HEADER = 'x-quickforge-agent-session'

function isSelfSessionRequest(req, sessionId) {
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
function assertSessionWriteAccess(req, sessionId) {
  const access = canWriteSession(sessionId, clientIdFromRequest(req))
  if (access.ok) return
  throw leaseError(sessionId, access.holder)
}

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

  if (subPath === 'lease') {
    if (req.method === 'GET') {
      sendJson(res, 200, { sessionId, lease: getSessionLease(sessionId) })
      return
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
        return
      }
      sendJson(res, 200, { sessionId, lease: result.lease, acquired: result.acquired === true })
      return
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
        return
      }
      sendJson(res, 200, { sessionId, released: result.released === true })
      return
    }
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

  if (req.method === 'POST' && subPath === 'text-attachment') {
    const body = await readJsonBody(req)
    const attachment = await createTextAttachment({ sessionId, text: body?.text, fileName: body?.fileName })
    sendJson(res, 200, { attachment })
    return
  }

  if (req.method === 'POST' && subPath === 'open-text-attachment') {
    const body = await readJsonBody(req, 16 * 1024)
    const filePath = typeof body?.path === 'string' ? body.path : ''
    if (!isTextAttachmentPath(filePath)) {
      const error = new Error('Invalid text attachment path')
      error.statusCode = 400
      throw error
    }
    await openPathInFileManager(filePath)
    sendJson(res, 200, { ok: true, opened: 'file' })
    return
  }

  if (req.method === 'GET' && subPath === 'command-log') {
    const filePath = url.searchParams.get('path') || ''
    if (!isCommandLogPath(filePath)) {
      const error = new Error('Invalid command log path')
      error.statusCode = 400
      throw error
    }
    sendJson(res, 200, await readCommandLog(filePath, {
      limit: url.searchParams.get('limit'),
      offset: url.searchParams.get('offset'),
    }))
    return
  }

  if (req.method === 'GET' && subPath === 'rollback-turn/preview') {
    const turnIds = [...new Set((url.searchParams.get('turnIds') || '').split(',').map((id) => id.trim()).filter(Boolean))]
    if (!turnIds.length) {
      const error = new Error('Missing turnIds in query')
      error.statusCode = 400
      throw error
    }
    sendJson(res, 200, await getSessionTurnRollbackPreview(sessionId, {
      turnIds,
      isSessionBusy: () => isSessionFileRollbackBusy(sessionId),
    }))
    return
  }

  if (req.method === 'POST' && subPath === 'rollback-turn') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const turnIds = body?.turnIds
    if (!Array.isArray(turnIds) || !turnIds.length || turnIds.some((id) => typeof id !== 'string' || !id)) {
      const error = new Error('Missing turnIds in request body')
      error.statusCode = 400
      throw error
    }
    const result = await rollbackSessionTurn(sessionId, {
      turnIds,
      revision: body?.revision,
      isSessionBusy: () => isSessionFileRollbackBusy(sessionId),
    })
    sendJson(res, result.status === 'completed' || result.status === 'partial' ? 200 : result.status === 'blocked' ? 409 : 500, result)
    return
  }

  if (req.method === 'POST' && subPath === 'prompt') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const message = body?.message
    if (!message) {
      const error = new Error('Missing message in request body')
      error.statusCode = 400
      throw error
    }
    const result = await runPrompt(sessionId, message, body?.selectedCapabilities, body?.command, null, context, body?.contextReferences)
    sendJson(res, 200, result)
    return
  }

  if (req.method === 'POST' && subPath === 'goal') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const action = body?.action
    if (!isGoalAction(action)) {
      const error = new Error('Invalid goal action. Expected one of: confirm, pause, resume, extend_resume, cancel, revise, accept')
      error.statusCode = 400
      error.errorCode = 'GOAL_ACTION_INVALID'
      throw error
    }
    const session = await restoreAgent(sessionId)
    if (!session) {
      const error = new Error('Session not found')
      error.statusCode = 404
      error.errorCode = 'SESSION_NOT_FOUND'
      throw error
    }
    const { handleGoalAction, isGoalModeAvailable } = await import('../goal/engine.mjs')
    const requestSource = context && typeof context === 'object' ? context.source ?? null : null
    if (!isGoalModeAvailable(session, requestSource)) {
      const error = new Error('Goal mode is not available for this session.')
      error.statusCode = 409
      error.errorCode = 'GOAL_UNAVAILABLE'
      throw error
    }
    const goal = action === 'extend_resume'
      ? await handleGoalAction(session, action, undefined, requestSource, body)
      : await handleGoalAction(session, action, body?.objective, requestSource)
    sendJson(res, 200, { goal })
    return
  }

  if (req.method === 'POST' && subPath === 'abort') {
    assertSessionWriteAccess(req, sessionId)
    const result = await abortRun(sessionId)
    sendJson(res, 200, result)
    return
  }

  if (req.method === 'POST' && subPath === 'restore') {
    const startedAt = performance.now()
    const session = await restoreAgent(sessionId)
    if (!session) {
      const error = new Error('Session not found')
      error.statusCode = 404
      throw error
    }
    const state = getSessionState(sessionId)
    if (!state) {
      const error = new Error('Session not found')
      error.statusCode = 404
      throw error
    }
    logger.debug(`Restored session ${sessionId} for client`, {
      sessionId,
      messageCount: state.messages?.length ?? 0,
      durationMs: Math.round((performance.now() - startedAt) * 10) / 10,
    })
    sendJson(res, 200, projectStateForClient(stripSplitSessionState(state), sessionAttachmentUrlFor(sessionId)))
    return
  }

  if (req.method === 'GET' && subPath === 'state') {
    let state = getSessionState(sessionId)
    if (!state) {
      await restoreAgent(sessionId)
      state = getSessionState(sessionId)
    }
    if (!state) {
      const error = new Error('Session not found')
      error.statusCode = 404
      throw error
    }
    sendJson(res, 200, projectStateForClient(stripSplitSessionState(state), sessionAttachmentUrlFor(sessionId)))
    return
  }

  if (req.method === 'GET' && subPath === 'context-usage') {
    let budget = getSessionContextBudget(sessionId)
    if (!budget) {
      await restoreAgent(sessionId)
      budget = getSessionContextBudget(sessionId)
    }
    if (!budget) {
      const error = new Error('Session not found')
      error.statusCode = 404
      throw error
    }
    sendJson(res, 200, budget)
    return
  }

  if (req.method === 'POST' && subPath === 'compact') {
    const body = await readJsonBody(req)
    const result = await requestSessionCompaction(sessionId, {
      reason: body?.reason,
      selfRequest: isSelfSessionRequest(req, sessionId),
      assertWriteAccess: () => assertSessionWriteAccess(req, sessionId),
    })
    sendJson(res, 200, result)
    return
  }

  if (req.method === 'GET' && subPath === 'messages') {
    let state = getSessionState(sessionId)
    if (!state) {
      await restoreAgent(sessionId)
      state = getSessionState(sessionId)
    }
    if (!state) {
      const error = new Error('Session not found')
      error.statusCode = 404
      throw error
    }
    const resident = agentSessions.get(sessionId)
    if (resident && Number.isInteger(resident.unmaterializedPrefixCount) && resident.unmaterializedPrefixCount > 0) {
      await ensureFullyMaterialized(resident)
      state = getSessionState(sessionId)
    }
    const messages = Array.isArray(state.messages) ? state.messages : []
    const params = new URLSearchParams(url.search)
    const fromParam = Number(params.get('from') ?? params.get('after'))
    const from = Number.isInteger(fromParam) && fromParam >= 0 ? fromParam : 0
    const limitParam = Number(params.get('limit'))
    const limit = Number.isInteger(limitParam) && limitParam >= 1 ? Math.min(limitParam, 5000) : 5000
    const page = messages.slice(from, from + limit)
    sendJson(res, 200, {
      from,
      after: from,
      count: messages.length,
      total: messages.length,
      logVersion: Number.isInteger(state.logVersion) ? state.logVersion : 0,
      hasMore: from + page.length < messages.length,
      messages: projectMessagesForClient(page, sessionAttachmentUrlFor(sessionId), { sessionId, baseSeq: from }),
    })
    return
  }

  if (req.method === 'GET' && subPath === 'status') {
    let status = getSessionStatus(sessionId)
    if (!status) {
      await restoreAgent(sessionId)
      status = getSessionStatus(sessionId)
    }
    if (!status) {
      const error = new Error('Session not found')
      error.statusCode = 404
      throw error
    }
    sendJson(res, 200, status)
    return
  }

  if (req.method === 'POST' && parts.length === 3) {
    const body = await readJsonBody(req)
    const clientConfig = clientAgentConfig(body)
    let config
    if (clientConfig.modelRef || clientConfig.model) {
      const binding = await resolveModelBinding(clientConfig, { context, legacySnapshot: clientConfig.model })
      config = { ...clientConfig, model: binding.model, modelRef: binding.modelRef, modelAccessContext: context, resolvePersistedModel: true }
    } else {
      config = { ...clientConfig, modelAccessContext: context, resolvePersistedModel: true }
    }
    const session = await createAgent(sessionId, config)
    sendJson(res, 200, {
      sessionId: session.sessionId,
      status: session.status,
      scope: session.scope,
      title: session.title,
      source: session.source || undefined,
      accessMode: session.accessMode,
      yoloMode: session.yoloMode,
    })
    return
  }

  if (req.method === 'DELETE' && parts.length === 3) {
    assertSessionWriteAccess(req, sessionId)
    await destroyAgent(sessionId)
    sendJson(res, 200, { ok: true })
    return
  }

  if (req.method === 'POST' && subPath === 'title') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const result = await updateSessionTitle(sessionId, body?.title)
    sendJson(res, 200, result)
    return
  }

  if (req.method === 'POST' && subPath === 'access-mode') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const result = await updateSessionAccessMode(sessionId, body?.accessMode)
    sendJson(res, 200, result)
    return
  }

  if (req.method === 'POST' && subPath === 'yolo-mode') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const result = await updateSessionYoloMode(sessionId, body?.yoloMode === true)
    sendJson(res, 200, result)
    return
  }

  if (req.method === 'POST' && subPath === 'model') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    let state = getSessionState(sessionId)
    if (!state) {
      const session = await restoreAgent(sessionId)
      if (!session) throw Object.assign(new Error('Session not found'), { statusCode: 404 })
      state = getSessionState(sessionId)
    }
    const currentModel = state?.model
    const binding = await resolveModelBinding(body, {
      context,
      currentModel,
      allowCurrentHidden: true,
      legacySnapshot: body?.model,
    })
    const result = await updateSessionModel(sessionId, binding.model, binding.modelRef)
    sendJson(res, 200, result)
    return
  }

  if (req.method === 'POST' && subPath === 'thinking-level') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const thinkingLevel = body?.thinkingLevel
    if (!thinkingLevel) {
      const error = new Error('Missing thinkingLevel in request body')
      error.statusCode = 400
      throw error
    }
    const result = await updateSessionThinkingLevel(sessionId, thinkingLevel)
    sendJson(res, 200, result)
    return
  }

  if (req.method === 'POST' && subPath === 'rollback') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const result = await rollbackSessionMessages(sessionId, body?.messageIndex)
    sendJson(res, 200, {
      ok: true,
      rollbackIndex: result.rollbackIndex,
      session: projectStateForClient(projectSessionSnapshot(result.session), sessionAttachmentUrlFor(sessionId)),
    })
    return
  }

  if (req.method === 'POST' && subPath === 'continue') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const result = await continueSession(sessionId, context, body?.message, { fromSeq: body?.fromSeq })
    sendJson(res, 200, result)
    return
  }

  if (req.method === 'POST' && subPath === 'steer') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const message = body?.message
    if (!message) {
      const error = new Error('Missing message in request body')
      error.statusCode = 400
      throw error
    }
    const result = steerAgent(sessionId, message)
    sendJson(res, 200, result)
    return
  }

  if (req.method === 'POST' && subPath === 'follow-up') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req)
    const message = body?.message
    if (!message) {
      const error = new Error('Missing message in request body')
      error.statusCode = 400
      throw error
    }
    const result = followUpAgent(sessionId, message)
    sendJson(res, 200, result)
    return
  }

  if (req.method === 'POST' && subPath === 'approve-tool') {
    const body = await readJsonBody(req)
    const result = approveToolCall(sessionId, body?.toolCallId)
    sendJson(res, 200, result)
    return
  }

  if (req.method === 'POST' && subPath === 'reject-tool') {
    const body = await readJsonBody(req)
    const result = rejectToolCall(sessionId, body?.toolCallId)
    sendJson(res, 200, result)
    return
  }

  if (req.method === 'POST' && subPath === 'answer-ask') {
    const body = await readJsonBody(req)
    const result = answerAsk(sessionId, body?.askId, { answers: body?.answers, skipped: body?.skipped === true, remark: body?.remark })
    sendJson(res, 200, result)
    return
  }

  if (req.method === 'POST' && subPath === 'abort-tool') {
    const body = await readJsonBody(req)
    const result = abortToolCall(sessionId, body?.toolCallId)
    sendJson(res, 200, result)
    return
  }

  const error = new Error('Not found')
  error.statusCode = 404
  throw error
}

/**
 * HEAD request to check whether the SSE stream for a session is available.
 * Returns 200 if available, 409 if already connected, 404 if session not found.
 */
async function handleStreamHead(req, res, sessionId) {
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

function handleGlobalStream(req, res, url) {
  let failureLogged = false
  let cleanedUp = false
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
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache, no-transform',
    'connection': 'keep-alive',
    'x-accel-buffering': 'no',
  })
  res.flushHeaders()

  const keepAlive = setInterval(() => {
    try {
      writeSseKeepAlive(res)
    } catch (error) {
      logFailure('keepalive_write_failed', error)
      cleanup()
    }
  }, 15000)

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
    clearInterval(keepAlive)
    updateThrottle.dispose()
    projector.clear()
    agentEvents.removeListener('agent_event', onAgentEvent)
    if (!res.writableEnded) {
      res.end()
    }
  }

  const lastEventId = parseLastEventId(req, url)
  if (lastEventId !== null) {
    try {
      const { frames, gap } = globalEventLog.since(lastEventId)
      for (const entry of frames) {
        writeSseEvent(res, entry.frame.type || 'agent_event', entry.frame, entry.seq)
      }
      if (gap) {
        writeSseEvent(res, 'resync', { reason: 'event-log-gap', since: lastEventId })
      }
    } catch (error) {
      logFailure('replay_failed', error)
    }
  }

  agentEvents.on('agent_event', onAgentEvent)

  req.on('close', cleanup)
  req.on('error', (error) => {
    logFailure('request_socket_error', error)
    cleanup()
  })
  res.on('error', (error) => {
    logFailure('response_socket_error', error)
    cleanup()
  })
}

async function handleStream(req, res, sessionId) {
  let failureLogged = false
  let cleanedUp = false
  let sseAcquired = false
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
  let eventBus = getSessionEventBus(sessionId)
  if (!eventBus) {
    const restored = await restoreAgent(sessionId)
    if (restored) {
      eventBus = restored.eventBus
    } else {
      sendJson(res, 404, { error: 'Session not found' })
      return
    }
  }

  if (!tryAcquireSse(sessionId)) {
    sendJson(res, 409, { error: 'Session is already active in another tab' })
    return
  }
  sseAcquired = true

  touchSession(sessionId)

  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache, no-transform',
    'connection': 'keep-alive',
    'x-accel-buffering': 'no',
  })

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
      releaseConnection()
      if (!res.writableEnded) res.end()
      return
    }
  }

  const keepAlive = setInterval(() => {
    try {
      writeSseKeepAlive(res)
    } catch (error) {
      logFailure('keepalive_write_failed', error)
      cleanup()
    }
  }, 15000)

  // Handle agent events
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
    clearInterval(keepAlive)
    updateThrottle.dispose()
    projector.clear()
    eventBus.removeListener('agent_event', onAgentEvent)
    releaseConnection()
    if (!res.writableEnded) {
      res.end()
    }
  }

  eventBus.on('agent_event', onAgentEvent)

  req.on('close', cleanup)
  req.on('error', (error) => {
    logFailure('request_socket_error', error)
    cleanup()
  })
  res.on('error', (error) => {
    logFailure('response_socket_error', error)
    cleanup()
  })
}

export { SSE_MESSAGE_UPDATE_THROTTLE_MS, SSE_COALESCED_EVENTS, SSE_BACKPRESSURE_BYTES, createSseUpdateThrottle } from './sse-transport.mjs'
