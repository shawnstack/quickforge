import {
  MAX_INSPECTOR_STATE_BYTES,
  deleteSessionInspectorState,
  readSessionInspectorState,
  writeSessionInspectorState,
} from '../sqlite/side-panel-store.mjs'
import { readJsonBody, sendJson } from '../utils/response.mjs'

function requestError(message, statusCode = 400, code) {
  const error = new Error(message)
  error.statusCode = statusCode
  if (code) error.errorCode = code
  return error
}

/** 处理右侧工作区面板（Workspace Inspector）展开态与全部标签页的落盘读写。 */
export async function handleInspectorStateApi(req, res, url, context = {}) {
  if (url.pathname !== '/api/inspector-state') {
    throw requestError('Not found', 404)
  }

  const storageOpts = context.storage ? { storage: context.storage } : undefined

  if (req.method === 'GET') {
    const sessionId = typeof url.searchParams.get('sessionId') === 'string'
      ? url.searchParams.get('sessionId').trim()
      : ''
    if (!sessionId) throw requestError('sessionId is required.', 400, 'INSPECTOR_STATE_SESSION_REQUIRED')
    const stored = readSessionInspectorState(sessionId, storageOpts)
    sendJson(res, 200, {
      sessionId,
      state: stored?.state ?? null,
      updatedAt: stored?.updatedAt ?? null,
    })
    return
  }

  if (req.method === 'PUT' || req.method === 'POST') {
    const body = await readJsonBody(req, MAX_INSPECTOR_STATE_BYTES + 64 * 1024)
    const sessionId = typeof body?.sessionId === 'string' && body.sessionId.trim()
      ? body.sessionId.trim()
      : ''
    if (!sessionId) throw requestError('sessionId is required.', 400, 'INSPECTOR_STATE_SESSION_REQUIRED')
    const saved = writeSessionInspectorState(sessionId, {
      open: body?.open === true,
      tabs: Array.isArray(body?.tabs) ? body.tabs : [],
      activePanelTabId: typeof body?.activePanelTabId === 'string' ? body.activePanelTabId : undefined,
      readerNavigationVisible: body?.readerNavigationVisible !== false,
    }, storageOpts)
    sendJson(res, 200, {
      ok: true,
      sessionId,
      persisted: Boolean(saved),
      updatedAt: saved?.updatedAt ?? null,
    })
    return
  }

  if (req.method === 'DELETE') {
    const sessionId = typeof url.searchParams.get('sessionId') === 'string'
      ? url.searchParams.get('sessionId').trim()
      : ''
    if (!sessionId) throw requestError('sessionId is required.', 400, 'INSPECTOR_STATE_SESSION_REQUIRED')
    deleteSessionInspectorState(sessionId, storageOpts)
    sendJson(res, 200, { ok: true, sessionId })
    return
  }

  throw requestError('Method not allowed', 405)
}
