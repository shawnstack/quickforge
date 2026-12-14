import { sendJson, readJsonBody } from '../../utils/response.mjs'
import { createTextAttachment, isSessionTextAttachmentPath } from '../../text-attachments.mjs'
import { getSessionTurnRollbackPreview, rollbackSessionTurn } from '../../session-file-backups.mjs'
import { openPathInFileManager } from '../../utils/platform.mjs'
import { isCommandLogPath, readCommandLog } from '../../utils/command-log.mjs'
import { projectStateForClient, sessionAttachmentUrlFor } from '../../client-attachments.mjs'
import { projectSessionSnapshot } from '../../message-log.mjs'
import { rollbackSessionMessages, isSessionFileRollbackBusy } from '../../agent-manager.mjs'
import { assertSessionWriteAccess } from './lease.mjs'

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
    await openPathInFileManager(filePath)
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
    sendJson(res, 200, await readCommandLog(filePath, {
      limit: url.searchParams.get('limit'),
      offset: url.searchParams.get('offset'),
    }))
    return true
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
    const result = await rollbackSessionTurn(sessionId, {
      turnIds,
      revision: body?.revision,
      isSessionBusy: () => isSessionFileRollbackBusy(sessionId),
    })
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
