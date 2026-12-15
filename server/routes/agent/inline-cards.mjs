import { sendJson, readJsonBody, decodeSegment } from '../../utils/response.mjs'
import { logger } from '../../utils/logger.mjs'
import {
  followUpAgent,
  restoreAgent,
  runPrompt,
} from '../../agent-manager.mjs'
import { agentSessions } from '../../agent-session-store.mjs'
import {
  commitSessionInlineCardAction,
  getSubmittedInlineCardReply,
  isInlineCardsEnabled,
  listAndEnsureSessionInlineCards,
  updateSessionInlineCardValues,
} from '../../inline-cards/service.mjs'
import { assertSessionWriteAccess } from './lease.mjs'

function isPendingSessionId(sessionId) {
  return typeof sessionId === 'string' && sessionId.startsWith('pending-')
}

async function resolveSessionForInlineCards(sessionId) {
  let session = agentSessions.get(sessionId)
  if (!session) {
    session = await restoreAgent(sessionId)
  }
  return session || null
}

async function dispatchSubmittedCardMessage(session, sessionId, cardId, userMessage, context) {
  if (!userMessage) return { dispatched: 'none' }
  try {
    if (session.agent?.state?.isStreaming) {
      await followUpAgent(sessionId, userMessage)
      return { dispatched: 'follow-up' }
    }
    try {
      await runPrompt(sessionId, userMessage, null, null, null, context, null)
      return { dispatched: 'prompt' }
    } catch (error) {
      if (error?.errorCode === 'GENERATION_ALREADY_RUNNING') {
        await followUpAgent(sessionId, userMessage)
        return { dispatched: 'follow-up' }
      }
      throw error
    }
  } catch (error) {
    const message = error?.message || String(error)
    logger.warn(`Inline card ${cardId} submitted but follow-up prompt dispatch failed:`, message, { sessionId, cardId })
    return { dispatched: 'failed', dispatchError: message }
  }
}

function sendCardError(res, result) {
  if (result.code === 'NOT_FOUND') {
    sendJson(res, 404, { ok: false, code: result.code, error: 'Inline card not found' })
    return
  }
  if (result.code === 'INVALID_ACTION') {
    sendJson(res, 400, { ok: false, code: result.code, error: 'Invalid card action', card: result.record })
    return
  }
  if (result.code === 'VALIDATION_FAILED') {
    sendJson(res, 400, {
      ok: false,
      code: result.code,
      error: 'Card form validation failed',
      card: result.record,
      feedback: result.feedback,
    })
    return
  }
  if (result.code === 'VERSION_CONFLICT' || result.code === 'ALREADY_SUBMITTED' || result.code === 'NOT_SUBMITTED') {
    const errorMessage = result.code === 'VERSION_CONFLICT'
      ? 'Card version conflict'
      : (result.code === 'NOT_SUBMITTED' ? 'Card has not been submitted yet' : 'Card has already been submitted')
    sendJson(res, 409, {
      ok: false,
      code: result.code,
      error: errorMessage,
      card: result.record,
    })
    return
  }
  sendJson(res, 400, { ok: false, code: result.code || 'CARD_ERROR', error: 'Failed to update inline card' })
}

/** Handles `/api/agents/:sessionId/inline-cards/*` endpoints. */
export async function handleSessionInlineCardsRoute(req, res, _url, context, sessionId, subPath, parts) {
  if (subPath !== 'inline-cards' && !subPath.startsWith('inline-cards/')) {
    return false
  }

  if (isPendingSessionId(sessionId)) {
    if (req.method === 'GET' && subPath === 'inline-cards') {
      const enabled = await isInlineCardsEnabled(context?.projectContext || null)
      sendJson(res, 200, { enabled, cards: [] })
      return true
    }
    sendJson(res, 404, { error: 'Session not found' })
    return true
  }

  const session = await resolveSessionForInlineCards(sessionId)
  if (!session) {
    sendJson(res, 404, { error: 'Session not found' })
    return true
  }

  const enabled = await isInlineCardsEnabled(session.projectContext)

  if (req.method === 'GET' && subPath === 'inline-cards') {
    if (!enabled) {
      sendJson(res, 200, { enabled: false, cards: [] })
      return true
    }
    const cards = await listAndEnsureSessionInlineCards(session, { force: true })
    sendJson(res, 200, { enabled: true, cards })
    return true
  }

  if (!enabled) {
    sendJson(res, 503, {
      ok: false,
      code: 'PLUGIN_DISABLED',
      error: 'Inline Cards plugin is disabled',
    })
    return true
  }

  const cardId = parts[4] ? decodeSegment(parts[4]) : ''
  const actionKind = parts[5] || ''

  if ((req.method === 'PATCH' || req.method === 'POST') && cardId && actionKind === 'values') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req, 256 * 1024)
    const result = await updateSessionInlineCardValues(session, cardId, body || {})
    if (!result.ok) {
      sendCardError(res, result)
      return true
    }
    sendJson(res, 200, { ok: true, card: result.record })
    return true
  }

  if (req.method === 'POST' && cardId && actionKind === 'action') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req, 256 * 1024)
    const result = await commitSessionInlineCardAction(session, cardId, body || {})
    if (!result.ok) {
      sendCardError(res, result)
      return true
    }

    const dispatch = await dispatchSubmittedCardMessage(
      session,
      sessionId,
      cardId,
      result.userMessage || result.replyText,
      context,
    )

    sendJson(res, 200, {
      ok: true,
      card: result.record,
      dispatched: dispatch.dispatched,
      ...(dispatch.dispatchError ? { dispatchError: dispatch.dispatchError } : {}),
    })
    return true
  }

  if (req.method === 'POST' && cardId && actionKind === 'retry-dispatch') {
    assertSessionWriteAccess(req, sessionId)
    const body = await readJsonBody(req, 64 * 1024)
    const prepared = getSubmittedInlineCardReply(session, cardId, {
      note: typeof body?.note === 'string' ? body.note : undefined,
    })
    if (!prepared.ok) {
      sendCardError(res, prepared)
      return true
    }
    const dispatch = await dispatchSubmittedCardMessage(
      session,
      sessionId,
      cardId,
      prepared.userMessage,
      context,
    )
    if (dispatch.dispatched === 'failed') {
      sendJson(res, 502, {
        ok: false,
        code: 'DISPATCH_FAILED',
        card: prepared.record,
        dispatched: 'failed',
        error: dispatch.dispatchError || 'Failed to dispatch card reply',
      })
      return true
    }
    sendJson(res, 200, {
      ok: true,
      card: prepared.record,
      dispatched: dispatch.dispatched,
    })
    return true
  }

  return false
}
