export const AGENT_BROWSER_PREFIX = 'agent-browser:'
export const MAX_SUMMARY_LENGTH = 800
const MAX_STRING_ARG_LENGTH = 400

/** 仅解析主会话的 `agent-browser:<sessionId>`，排除 subagent 等临时浏览器上下文。 */
export function parseMainAgentBrowserSessionId(browserSessionId) {
  if (typeof browserSessionId !== 'string') return null
  const trimmed = browserSessionId.trim()
  if (!trimmed.startsWith(AGENT_BROWSER_PREFIX)) return null
  const rest = trimmed.slice(AGENT_BROWSER_PREFIX.length)
  if (!rest || rest.includes(':subagent:') || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(rest)) {
    return null
  }
  return rest
}

/** 根据会话 ID 与资产 ID 生成前端可直接请求的会话图片地址。 */
export function buildBrowserAssetUrl(sessionId, assetId) {
  if (!sessionId || !assetId) return null
  return `/api/session-assets/${encodeURIComponent(sessionId)}/${encodeURIComponent(assetId)}`
}

/** 截断超长文本并追加省略号。 */
export function truncateHistoryText(text, maxLength = MAX_SUMMARY_LENGTH) {
  const value = typeof text === 'string' ? text.trim() : ''
  if (!value) return ''
  if (value.length <= maxLength) return value
  return `${value.slice(0, maxLength)}…`
}

/** 对工具参数做限长规整，避免超长脚本文本撑大操作轨迹表。 */
export function sanitizeBrowserToolArgs(toolName, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return {}
  const output = {}
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue
    if (typeof value === 'string') {
      output[key] = toolName === 'type' && key === 'text'
        ? truncateHistoryText(value, 160)
        : truncateHistoryText(value, MAX_STRING_ARG_LENGTH)
    } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      output[key] = value
    } else if (Array.isArray(value)) {
      output[key] = value.slice(0, 12).map((item) => (typeof item === 'string' ? truncateHistoryText(item, 80) : item))
    }
  }
  return output
}

/** 从工具原始返回结构提取适合在时间线展示的简洁结果摘要。 */
export function summarizeBrowserToolResult(toolName, result) {
  if (!result) return ''
  if (toolName === 'snapshot' && typeof result.text === 'string') {
    const parts = [`g${result.generation ?? 0}`, `${result.nodeCount ?? 0} nodes`]
    if (result.truncated) parts.push('truncated')
    return truncateHistoryText(`Snapshot (${parts.join(', ')})`, MAX_SUMMARY_LENGTH)
  }
  if (typeof result.message === 'string' && result.message.trim()) {
    return truncateHistoryText(result.message, MAX_SUMMARY_LENGTH)
  }
  if (typeof result.url === 'string' && result.url.trim()) {
    return truncateHistoryText(result.title ? `${result.title} (${result.url})` : result.url, MAX_SUMMARY_LENGTH)
  }
  return ''
}

/** 校验并规整点击/输入高亮坐标。 */
export function normalizeBrowserHighlight(highlight) {
  if (!highlight || typeof highlight !== 'object') return null
  const x = Number(highlight.x)
  const y = Number(highlight.y)
  const viewportWidth = Number(highlight.viewportWidth)
  const viewportHeight = Number(highlight.viewportHeight)
  const kind = highlight.kind === 'type' ? 'type' : highlight.kind === 'click' ? 'click' : null
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(viewportWidth) || !Number.isFinite(viewportHeight) || viewportWidth <= 0 || viewportHeight <= 0 || !kind) {
    return null
  }
  return { x, y, viewportWidth, viewportHeight, kind }
}

function parseJsonSafe(raw, fallback) {
  if (typeof raw !== 'string' || !raw) return fallback
  try {
    return JSON.parse(raw)
  } catch {
    return fallback
  }
}

/** 将 SQLite 状态行映射为对外契约结构。 */
export function rowToBrowserState(row) {
  if (!row) return null
  const sessionId = String(row.session_id)
  const lastScreenshotAssetId = typeof row.last_screenshot_asset_id === 'string' && row.last_screenshot_asset_id
    ? row.last_screenshot_asset_id
    : null
  return {
    sessionId,
    browserSessionId: String(row.browser_session_id),
    lastUrl: typeof row.last_url === 'string' ? row.last_url : '',
    lastTitle: typeof row.last_title === 'string' ? row.last_title : '',
    lastScreenshotAssetId,
    lastScreenshotUrl: buildBrowserAssetUrl(sessionId, lastScreenshotAssetId),
    lastTool: typeof row.last_tool === 'string' && row.last_tool ? row.last_tool : null,
    lastError: typeof row.last_error === 'string' && row.last_error ? row.last_error : null,
    stepCount: Number(row.step_count) || 0,
    updatedAt: Number(row.updated_at) || 0,
  }
}

/** 将 SQLite 操作轨迹行映射为对外契约结构。 */
export function rowToBrowserAction(row) {
  if (!row) return null
  const sessionId = String(row.session_id)
  const screenshotAssetId = typeof row.screenshot_asset_id === 'string' && row.screenshot_asset_id
    ? row.screenshot_asset_id
    : null
  return {
    id: String(row.id),
    sessionId,
    browserSessionId: String(row.browser_session_id),
    seq: Number(row.seq) || 0,
    toolName: String(row.tool_name),
    status: row.status === 'error' ? 'error' : 'ok',
    args: parseJsonSafe(row.args_json, {}),
    resultSummary: typeof row.result_summary === 'string' ? row.result_summary : '',
    url: typeof row.url === 'string' ? row.url : '',
    title: typeof row.title === 'string' ? row.title : '',
    screenshotAssetId,
    screenshotUrl: buildBrowserAssetUrl(sessionId, screenshotAssetId),
    highlight: normalizeBrowserHighlight(parseJsonSafe(row.highlight_json, null)),
    durationMs: Number(row.duration_ms) || 0,
    createdAt: Number(row.created_at) || 0,
  }
}

/** 将尚未落盘的内存暂存队列投影为与查询接口一致的响应结构。 */
export function buildPendingHistoryPreview(sessionId, pendingEntries, { limit, offset }) {
  const browserSessionId = `${AGENT_BROWSER_PREFIX}${sessionId}`
  let state = null
  const actions = []
  let seq = 0

  for (const entry of pendingEntries) {
    if (entry.kind === 'action') {
      seq += 1
      actions.push({
        id: entry.id,
        sessionId,
        browserSessionId: entry.browserSessionId || browserSessionId,
        seq,
        toolName: entry.toolName,
        status: entry.status === 'error' ? 'error' : 'ok',
        args: entry.args || {},
        resultSummary: entry.resultSummary || '',
        url: entry.url || '',
        title: entry.title || '',
        screenshotAssetId: null,
        screenshotUrl: null,
        highlight: normalizeBrowserHighlight(entry.highlight),
        durationMs: Math.max(0, Math.round(Number(entry.durationMs) || 0)),
        createdAt: Math.max(0, Math.round(Number(entry.createdAt) || 0)),
      })
    }
    state = {
      sessionId,
      browserSessionId: entry.browserSessionId || browserSessionId,
      lastUrl: entry.url || state?.lastUrl || '',
      lastTitle: entry.title || state?.lastTitle || '',
      lastScreenshotAssetId: state?.lastScreenshotAssetId || null,
      lastScreenshotUrl: state?.lastScreenshotUrl || null,
      lastTool: entry.kind === 'action' ? entry.toolName : (state?.lastTool || null),
      lastError: entry.status === 'error' ? (entry.resultSummary || entry.error || null) : null,
      stepCount: seq,
      updatedAt: Math.max(Number(entry.createdAt) || 0, state?.updatedAt || 0),
    }
  }

  const descending = [...actions].reverse()
  const sliced = descending.slice(offset, offset + limit)
  return {
    sessionId,
    browserSessionId,
    state,
    actions: sliced,
    totalActions: descending.length,
    hasMore: offset + sliced.length < descending.length,
  }
}
