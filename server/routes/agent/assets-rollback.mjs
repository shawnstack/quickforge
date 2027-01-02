import { sendJson, readJsonBody } from '../../utils/response.mjs'
import { createTextAttachment, isSessionTextAttachmentPath } from '../../text-attachments.mjs'
import { getSessionTurnRollbackPreview, rollbackSessionTurn } from '../../session-file-backups.mjs'
import { openPathInFileManager } from '../../utils/platform.mjs'
import { isCommandLogPath, readCommandLog } from '../../utils/command-log.mjs'
import { projectStateForClient, sessionAttachmentUrlFor } from '../../client-attachments.mjs'
import { projectSessionSnapshot } from '../../message-log.mjs'
import { rollbackSessionMessages, isSessionFileRollbackBusy } from '../../agent-manager.mjs'
import { agentSessions } from '../../agent-session-store.mjs'
import { withSessionOperation } from '../../session-operation-lock.mjs'
import { assertSessionWriteAccess } from './lease.mjs'

/** Map missing or unreadable asset errors to clean HTTP status codes without leaking absolute paths. */
function mapAssetFileError(error, { notFoundMessage, notFoundCode, permissionDeniedCode, invalidPathCode }) {
  const message = String(error?.message || '')
  const isMissingPathMessage = /^Path does not exist(?::|$)/i.test(message)
  if (typeof error?.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 500 && !isMissingPathMessage) {
    return error
  }
  const code = error?.code
  if (code === 'ENOENT' || code === 'ENOTDIR' || isMissingPathMessage) {
    const mapped = new Error(notFoundMessage)
    mapped.statusCode = 404
    mapped.errorCode = notFoundCode
    if (code) mapped.code = code
    return mapped
  }
  if (code === 'EACCES' || code === 'EPERM') {
    const mapped = new Error('Permission denied')
    mapped.statusCode = 403
    mapped.errorCode = permissionDeniedCode
    mapped.code = code
    return mapped
  }
  if (code === 'EISDIR') {
    const mapped = new Error('Path is not a file')
    mapped.statusCode = 400
    if (invalidPathCode) mapped.errorCode = invalidPathCode
    mapped.code = code
    return mapped
  }
  return error
}

/** Handle session attachment, command-log, and rollback routes. */
export async function handleSessionAssetsAndRollbackRoute(req, res, url, sessionId, subPath) {
  if (req.method === 'POST' && subPath === 'text-attachment') {
    const body = await readJsonBody(req)
    const attachment = await createTextAttachment({ sessionId, text: body?.text, fileName: body?.fileName })
    sendJson(res, 200, { attachment })
    return true
  }

  if (req.method === 'POST' && subPath === 'open-text-attachment') {
    const body = await readJsonBody(req, 16 * 1024)
    const filePath = typeof body?.path === 'string' ? body.path : ''
    if (!isSessionTextAttachmentPath(sessionId, filePath)) {
      const error = new Error('Invalid text attachment path')
      error.statusCode = 400
      throw error
    }
    try {
      await openPathInFileManager(filePath)
    } catch (error) {
      throw mapAssetFileError(error, {
        notFoundMessage: 'Text attachment file not found',
        notFoundCode: 'TEXT_ATTACHMENT_NOT_FOUND',
        permissionDeniedCode: 'TEXT_ATTACHMENT_PERMISSION_DENIED',
      })
    }
    sendJson(res, 200, { ok: true, opened: 'file' })
    return true
  }

  if (req.method === 'GET' && subPath === 'command-log') {
    const filePath = url.searchParams.get('path') || ''
    if (!isCommandLogPath(filePath)) {
      const error = new Error('Invalid command log path')
      error.statusCode = 400
      throw error
    }
    try {
      sendJson(res, 200, await readCommandLog(filePath, {
        limit: url.searchParams.get('limit'),
        offset: url.searchParams.get('offset'),
      }))
    } catch (error) {
      throw mapAssetFileError(error, {
        notFoundMessage: 'Command log file not found',
        notFoundCode: 'COMMAND_LOG_NOT_FOUND',
        permissionDeniedCode: 'COMMAND_LOG_PERMISSION_DENIED',
        invalidPathCode: 'COMMAND_LOG_INVALID_PATH',
      })
    }
    return true
  }

  if (req.method === 'GET' && subPath === 'rollback-turn/preview') {
    const turnIds = [...new Set((url.searchParams.get('turnIds') || '').split(',').map((id) => id.trim()).filter(Boolean))]
    if (!turnIds.length) {
      const error = new Error('Missing turnIds in query')
      error.statusCode = 400
      throw error
    }
    const activeBackend = agentSessions.get(sessionId)?.projectContext?.backend || null
    sendJson(res, 200, await getSessionTurnRollbackPreview(sessionId, {
      turnIds,
      ...(activeBackend ? { backend: activeBackend } : {}),
      isSessionBusy: () => isSessionFileRollbackBusy(sessionId),
    }))
    return true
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
    const activeBackend = agentSessions.get(sessionId)?.projectContext?.backend || null
    const result = await withSessionOperation(sessionId, 'rollback-turn', () => rollbackSessionTurn(sessionId, {
      turnIds,
      revision: body?.revision,
      ...(activeBackend ? { backend: activeBackend } : {}),
      isSessionBusy: () => isSessionFileRollbackBusy(sessionId),
    }), 'rollback')
    sendJson(res, result.status === 'completed' || result.status === 'partial' ? 200 : result.status === 'blocked' ? 409 : 500, result)
    return true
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
    return true
  }

  return false
}
