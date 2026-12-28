import { randomUUID } from 'node:crypto'
import { getSqliteStorage } from '../sqlite/database.mjs'
import { deleteSessionAsset, writeSessionAsset } from '../session-assets.mjs'
import {
  AGENT_BROWSER_PREFIX,
  MAX_SUMMARY_LENGTH,
  buildBrowserAssetUrl,
  buildPendingHistoryPreview,
  normalizeBrowserHighlight,
  parseMainAgentBrowserSessionId,
  rowToBrowserAction,
  rowToBrowserState,
  sanitizeBrowserToolArgs,
  summarizeBrowserToolResult,
  truncateHistoryText,
} from './history-format.mjs'

export {
  buildBrowserAssetUrl,
  parseMainAgentBrowserSessionId,
  sanitizeBrowserToolArgs,
  summarizeBrowserToolResult,
}

export const MAX_BROWSER_ACTIONS_PER_SESSION = 500
const DEFAULT_HISTORY_LIMIT = 100
const MAX_HISTORY_LIMIT = 500

const pendingBySession = new Map()

function resolveDb(database) {
  if (database) return database
  try {
    return getSqliteStorage()
  } catch {
    return null
  }
}

function lookupSessionTarget(db, sessionId) {
  if (!db || !sessionId) return null
  const row = db.prepare(
    'SELECT scope, project_id FROM sessions WHERE session_id = ? LIMIT 1',
  ).get(String(sessionId))
  if (!row) return null
  return {
    scope: row.scope === 'project' ? 'project' : 'global',
    projectId: row.scope === 'project' ? String(row.project_id || '') : '',
    sessionId: String(sessionId),
  }
}

function targetToBucket(target) {
  return target.scope === 'project'
    ? { scope: 'project', projectId: target.projectId }
    : { scope: 'global' }
}

function runImmediateTransaction(db, callback) {
  if (typeof db.transaction === 'function') {
    return db.transaction(callback, { mode: 'immediate' })
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = callback(db)
    db.exec('COMMIT')
    return result
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      return undefined
    }
    throw error
  }
}

async function persistEntryToTarget(db, target, entry, maxActions = MAX_BROWSER_ACTIONS_PER_SESSION) {
  let screenshotAssetId = entry.screenshotAssetId || null
  if (!screenshotAssetId && entry.screenshotBuffer && entry.screenshotBuffer.byteLength > 0) {
    try {
      const saved = await writeSessionAsset(
        targetToBucket(target),
        target.sessionId,
        entry.screenshotBuffer,
        entry.screenshotMimeType || 'image/jpeg',
      )
      screenshotAssetId = saved.assetId
    } catch {
      screenshotAssetId = null
    }
  }

  const outcome = runImmediateTransaction(db, (conn) => {
    const existingState = conn.prepare(
      `SELECT * FROM session_browser_states
       WHERE scope = ? AND project_id = ? AND session_id = ?`,
    ).get(target.scope, target.projectId, target.sessionId)

    const seqRow = conn.prepare(
      `SELECT COALESCE(MAX(seq), 0) AS max_seq FROM session_browser_actions
       WHERE scope = ? AND project_id = ? AND session_id = ?`,
    ).get(target.scope, target.projectId, target.sessionId)

    const nextSeq = Number(seqRow?.max_seq || 0) + 1
    const actionId = entry.id || randomUUID()
    const url = typeof entry.url === 'string' ? entry.url : ''
    const title = typeof entry.title === 'string' ? entry.title : ''
    const status = entry.status === 'error' ? 'error' : 'ok'
    const resultSummary = truncateHistoryText(entry.resultSummary || '', MAX_SUMMARY_LENGTH)
    const argsJson = JSON.stringify(entry.args || {})
    const highlight = normalizeBrowserHighlight(entry.highlight)
    const highlightJson = highlight ? JSON.stringify(highlight) : null
    const durationMs = Math.max(0, Math.round(Number(entry.durationMs) || 0))
    const createdAt = Math.max(0, Math.round(Number(entry.createdAt) || Date.now()))

    if (entry.kind === 'action') {
      conn.prepare(
        `INSERT INTO session_browser_actions (
          id, scope, project_id, session_id, browser_session_id, seq,
          tool_name, status, args_json, result_summary, url, title,
          screenshot_asset_id, highlight_json, duration_ms, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        actionId,
        target.scope,
        target.projectId,
        target.sessionId,
        entry.browserSessionId,
        nextSeq,
        entry.toolName,
        status,
        argsJson,
        resultSummary,
        url,
        title,
        screenshotAssetId,
        highlightJson,
        durationMs,
        createdAt,
      )
    }

    const nextLastUrl = url || (typeof existingState?.last_url === 'string' ? existingState.last_url : '')
    const nextLastTitle = title || (typeof existingState?.last_title === 'string' ? existingState.last_title : '')
    const nextLastScreenshot = screenshotAssetId || (typeof existingState?.last_screenshot_asset_id === 'string' ? existingState.last_screenshot_asset_id : null)
    const nextLastTool = entry.kind === 'action'
      ? entry.toolName
      : (typeof existingState?.last_tool === 'string' ? existingState.last_tool : null)
    const nextLastError = status === 'error'
      ? (resultSummary || entry.error || null)
      : (entry.kind === 'action' ? null : (typeof entry.error === 'string' && entry.error ? entry.error : null))
    const nextStepCount = (Number(existingState?.step_count) || 0) + (entry.kind === 'action' ? 1 : 0)
    const nextUpdatedAt = Math.max(createdAt, Number(existingState?.updated_at) || 0)

    conn.prepare(
      `INSERT INTO session_browser_states (
        scope, project_id, session_id, browser_session_id,
        last_url, last_title, last_screenshot_asset_id, last_tool, last_error,
        step_count, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(scope, project_id, session_id) DO UPDATE SET
        browser_session_id = excluded.browser_session_id,
        last_url = excluded.last_url,
        last_title = excluded.last_title,
        last_screenshot_asset_id = excluded.last_screenshot_asset_id,
        last_tool = excluded.last_tool,
        last_error = excluded.last_error,
        step_count = excluded.step_count,
        updated_at = excluded.updated_at`,
    ).run(
      target.scope,
      target.projectId,
      target.sessionId,
      entry.browserSessionId,
      nextLastUrl,
      nextLastTitle,
      nextLastScreenshot,
      nextLastTool,
      nextLastError,
      nextStepCount,
      nextUpdatedAt,
    )

    const prunedAssets = []
    if (entry.kind === 'action' && maxActions > 0) {
      const overflowRows = conn.prepare(
        `SELECT id, screenshot_asset_id FROM session_browser_actions
         WHERE scope = ? AND project_id = ? AND session_id = ?
         ORDER BY seq DESC
         LIMIT -1 OFFSET ?`,
      ).all(target.scope, target.projectId, target.sessionId, maxActions)

      if (overflowRows.length > 0) {
        const deleteStmt = conn.prepare('DELETE FROM session_browser_actions WHERE id = ?')
        for (const row of overflowRows) {
          deleteStmt.run(row.id)
          if (row.screenshot_asset_id && row.screenshot_asset_id !== nextLastScreenshot) {
            prunedAssets.push(String(row.screenshot_asset_id))
          }
        }
      }
    }

    const savedStateRow = conn.prepare(
      `SELECT * FROM session_browser_states
       WHERE scope = ? AND project_id = ? AND session_id = ?`,
    ).get(target.scope, target.projectId, target.sessionId)

    const savedActionRow = entry.kind === 'action'
      ? conn.prepare('SELECT * FROM session_browser_actions WHERE id = ?').get(actionId)
      : null

    return {
      state: rowToBrowserState(savedStateRow),
      action: rowToBrowserAction(savedActionRow),
      prunedAssets,
    }
  })

  if (outcome.prunedAssets.length > 0) {
    const bucket = targetToBucket(target)
    await Promise.all(
      outcome.prunedAssets.map((assetId) => deleteSessionAsset(bucket, target.sessionId, assetId).catch(() => {})),
    )
  }

  return { state: outcome.state, action: outcome.action }
}

/** 将会话尚未落盘前暂存在内存中的浏览器记录补写到 SQLite。 */
export async function flushPendingBrowserHistory(sessionId, { database = null, maxActions = MAX_BROWSER_ACTIONS_PER_SESSION } = {}) {
  const queue = pendingBySession.get(sessionId)
  if (!queue || queue.length === 0) return false
  const db = resolveDb(database)
  const target = lookupSessionTarget(db, sessionId)
  if (!target) return false
  const entries = queue.splice(0, queue.length)
  pendingBySession.delete(sessionId)
  for (const entry of entries) {
    await persistEntryToTarget(db, target, entry, maxActions)
  }
  return true
}

/** 记录单次 AI 浏览器工具执行并同步更新会话的最后浏览器状态。 */
export async function recordBrowserUseAction({
  sessionId,
  browserSessionId,
  toolName,
  args = {},
  status = 'ok',
  resultSummary = '',
  url = '',
  title = '',
  screenshotBuffer = null,
  screenshotMimeType = 'image/jpeg',
  highlight = null,
  durationMs = 0,
  createdAt = Date.now(),
  database = null,
  maxActions = MAX_BROWSER_ACTIONS_PER_SESSION,
}) {
  const resolvedSessionId = sessionId || parseMainAgentBrowserSessionId(browserSessionId)
  if (!resolvedSessionId) return null
  const normalizedBrowserSessionId = browserSessionId || `${AGENT_BROWSER_PREFIX}${resolvedSessionId}`
  const entry = {
    kind: 'action',
    id: randomUUID(),
    browserSessionId: normalizedBrowserSessionId,
    toolName: String(toolName || 'unknown'),
    status: status === 'error' ? 'error' : 'ok',
    args: sanitizeBrowserToolArgs(toolName, args),
    resultSummary: truncateHistoryText(resultSummary, MAX_SUMMARY_LENGTH),
    url: typeof url === 'string' ? url : '',
    title: typeof title === 'string' ? title : '',
    screenshotBuffer: screenshotBuffer && Buffer.isBuffer(screenshotBuffer) ? screenshotBuffer : null,
    screenshotMimeType,
    highlight: normalizeBrowserHighlight(highlight),
    durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
    createdAt: Math.max(0, Math.round(Number(createdAt) || Date.now())),
  }

  const db = resolveDb(database)
  const target = lookupSessionTarget(db, resolvedSessionId)
  if (!target) {
    const queue = pendingBySession.get(resolvedSessionId) || []
    queue.push(entry)
    if (queue.length > maxActions) queue.splice(0, queue.length - maxActions)
    pendingBySession.set(resolvedSessionId, queue)
    const preview = buildPendingHistoryPreview(resolvedSessionId, queue, { limit: 1, offset: 0 })
    return { state: preview.state, action: preview.actions[0] || null }
  }

  await flushPendingBrowserHistory(resolvedSessionId, { database: db, maxActions })
  return persistEntryToTarget(db, target, entry, maxActions)
}

/** 更新会话的 AI 浏览器最后状态（用于用户在 AI 浏览器标签手动导航或刷新恢复场景）。 */
export async function updateSessionBrowserState({
  sessionId,
  browserSessionId,
  url = '',
  title = '',
  screenshotBuffer = null,
  screenshotMimeType = 'image/jpeg',
  error = null,
  updatedAt = Date.now(),
  database = null,
  maxActions = MAX_BROWSER_ACTIONS_PER_SESSION,
}) {
  const resolvedSessionId = sessionId || parseMainAgentBrowserSessionId(browserSessionId)
  if (!resolvedSessionId) return null
  const normalizedBrowserSessionId = browserSessionId || `${AGENT_BROWSER_PREFIX}${resolvedSessionId}`
  const entry = {
    kind: 'state',
    browserSessionId: normalizedBrowserSessionId,
    url: typeof url === 'string' ? url : '',
    title: typeof title === 'string' ? title : '',
    screenshotBuffer: screenshotBuffer && Buffer.isBuffer(screenshotBuffer) ? screenshotBuffer : null,
    screenshotMimeType,
    error: typeof error === 'string' && error ? error : null,
    status: error ? 'error' : 'ok',
    createdAt: Math.max(0, Math.round(Number(updatedAt) || Date.now())),
  }

  const db = resolveDb(database)
  const target = lookupSessionTarget(db, resolvedSessionId)
  if (!target) {
    const queue = pendingBySession.get(resolvedSessionId) || []
    queue.push(entry)
    pendingBySession.set(resolvedSessionId, queue)
    const preview = buildPendingHistoryPreview(resolvedSessionId, queue, { limit: 1, offset: 0 })
    return { state: preview.state, action: null }
  }

  await flushPendingBrowserHistory(resolvedSessionId, { database: db, maxActions })
  return persistEntryToTarget(db, target, entry, maxActions)
}

/** 读取指定会话的 AI 浏览器持久化最后状态与操作轨迹（按 seq 倒序分页）。 */
export async function getSessionBrowserHistory(
  sessionId,
  { limit = DEFAULT_HISTORY_LIMIT, offset = 0, database = null } = {},
) {
  const normalizedLimit = Math.max(1, Math.min(MAX_HISTORY_LIMIT, Number.isFinite(Number(limit)) ? Math.floor(Number(limit)) : DEFAULT_HISTORY_LIMIT))
  const normalizedOffset = Math.max(0, Number.isFinite(Number(offset)) ? Math.floor(Number(offset)) : 0)
  const browserSessionId = `${AGENT_BROWSER_PREFIX}${sessionId}`
  if (!sessionId) {
    return { sessionId: '', browserSessionId: '', state: null, actions: [], totalActions: 0, hasMore: false }
  }

  const db = resolveDb(database)
  const target = lookupSessionTarget(db, sessionId)
  if (!target) {
    const queue = pendingBySession.get(sessionId)
    if (queue && queue.length > 0) {
      return buildPendingHistoryPreview(sessionId, queue, { limit: normalizedLimit, offset: normalizedOffset })
    }
    return { sessionId, browserSessionId, state: null, actions: [], totalActions: 0, hasMore: false }
  }

  await flushPendingBrowserHistory(sessionId, { database: db })

  const stateRow = db.prepare(
    `SELECT * FROM session_browser_states
     WHERE scope = ? AND project_id = ? AND session_id = ?`,
  ).get(target.scope, target.projectId, target.sessionId)

  const countRow = db.prepare(
    `SELECT COUNT(*) AS total FROM session_browser_actions
     WHERE scope = ? AND project_id = ? AND session_id = ?`,
  ).get(target.scope, target.projectId, target.sessionId)
  const totalActions = Number(countRow?.total) || 0

  const actionRows = db.prepare(
    `SELECT * FROM session_browser_actions
     WHERE scope = ? AND project_id = ? AND session_id = ?
     ORDER BY seq DESC
     LIMIT ? OFFSET ?`,
  ).all(target.scope, target.projectId, target.sessionId, normalizedLimit, normalizedOffset)

  const actions = actionRows.map(rowToBrowserAction)
  return {
    sessionId,
    browserSessionId,
    state: rowToBrowserState(stateRow),
    actions,
    totalActions,
    hasMore: normalizedOffset + actions.length < totalActions,
  }
}

/** 清空指定会话的 AI 浏览器最后状态、操作轨迹以及关联的截图资产。 */
export async function clearSessionBrowserHistory(sessionId, { database = null } = {}) {
  pendingBySession.delete(sessionId)
  if (!sessionId) return { cleared: false }
  const db = resolveDb(database)
  const target = lookupSessionTarget(db, sessionId)
  if (!target) return { cleared: true }

  const assetIds = runImmediateTransaction(db, (conn) => {
    const collected = new Set()
    const stateRow = conn.prepare(
      `SELECT last_screenshot_asset_id FROM session_browser_states
       WHERE scope = ? AND project_id = ? AND session_id = ?`,
    ).get(target.scope, target.projectId, target.sessionId)
    if (stateRow?.last_screenshot_asset_id) collected.add(String(stateRow.last_screenshot_asset_id))

    const actionRows = conn.prepare(
      `SELECT screenshot_asset_id FROM session_browser_actions
       WHERE scope = ? AND project_id = ? AND session_id = ? AND screenshot_asset_id IS NOT NULL`,
    ).all(target.scope, target.projectId, target.sessionId)
    for (const row of actionRows) {
      if (row.screenshot_asset_id) collected.add(String(row.screenshot_asset_id))
    }

    conn.prepare(
      'DELETE FROM session_browser_actions WHERE scope = ? AND project_id = ? AND session_id = ?',
    ).run(target.scope, target.projectId, target.sessionId)
    conn.prepare(
      'DELETE FROM session_browser_states WHERE scope = ? AND project_id = ? AND session_id = ?',
    ).run(target.scope, target.projectId, target.sessionId)

    return [...collected]
  })

  if (assetIds.length > 0) {
    const bucket = targetToBucket(target)
    await Promise.all(
      assetIds.map((assetId) => deleteSessionAsset(bucket, target.sessionId, assetId).catch(() => {})),
    )
  }

  return { cleared: true }
}

/** 仅用于测试重置未落盘暂存队列。 */
export function resetPendingBrowserHistoryForTests() {
  pendingBySession.clear()
}
