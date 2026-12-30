import { getSqliteStorage } from './database.mjs'

export const MAX_PERSISTED_SIDE_CHAT_MESSAGES = 40
const MAX_PERSISTED_SIDE_CHAT_CONTENT_CHARS = 12_000
const MAX_PERSISTED_ERROR_CHARS = 2_000
export const MAX_INSPECTOR_STATE_BYTES = 2 * 1024 * 1024
const VALID_STOP_REASONS = new Set(['stop', 'error', 'aborted'])

function resolveStorage(explicitStorage) {
  if (explicitStorage) return explicitStorage
  try {
    return getSqliteStorage()
  } catch {
    return null
  }
}

function normalizeSessionId(sessionId) {
  return typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : null
}

function resolveSessionKey(storage, sessionId, explicitRecord) {
  const normalizedId = normalizeSessionId(sessionId)
  if (!normalizedId || !storage) return null
  if (
    explicitRecord
    && (explicitRecord.scope === 'global' || explicitRecord.scope === 'project')
    && typeof explicitRecord.projectId === 'string'
  ) {
    return {
      scope: explicitRecord.scope,
      projectId: explicitRecord.scope === 'global' ? '' : explicitRecord.projectId,
      sessionId: normalizedId,
    }
  }
  const row = storage.prepare(
    'SELECT scope, project_id, session_id FROM sessions WHERE session_id = ? LIMIT 1',
  ).get(normalizedId)
  if (!row) return null
  return {
    scope: row.scope,
    projectId: row.project_id,
    sessionId: row.session_id,
  }
}

/** 规范化落盘的侧边聊天消息，保留纯文本与 assistant 终态信息并按 40 条上限裁剪。 */
export function normalizePersistedSideChatMessages(value) {
  if (!Array.isArray(value)) return []
  const normalized = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    if (item.role !== 'user' && item.role !== 'assistant') continue
    const rawContent = typeof item.content === 'string' ? item.content : ''
    const content = rawContent.slice(0, MAX_PERSISTED_SIDE_CHAT_CONTENT_CHARS)
    const timestamp = typeof item.timestamp === 'number' && Number.isFinite(item.timestamp)
      ? Math.trunc(item.timestamp)
      : Date.now()
    if (item.role === 'user') {
      if (!content.trim()) continue
      normalized.push({ role: 'user', content, timestamp })
      continue
    }
    const stopReason = typeof item.stopReason === 'string' && VALID_STOP_REASONS.has(item.stopReason)
      ? item.stopReason
      : 'stop'
    const errorMessage = typeof item.errorMessage === 'string' && item.errorMessage.trim()
      ? item.errorMessage.slice(0, MAX_PERSISTED_ERROR_CHARS)
      : undefined
    if (!content && stopReason === 'stop' && !errorMessage) continue
    normalized.push({
      role: 'assistant',
      content,
      timestamp,
      stopReason,
      ...(errorMessage ? { errorMessage } : {}),
    })
  }
  return normalized.slice(-MAX_PERSISTED_SIDE_CHAT_MESSAGES)
}

/** 读取指定会话已落盘的侧边聊天记录；不存在时返回 null。 */
export function readSessionSideChat(sessionId, { storage: explicitStorage } = {}) {
  const storage = resolveStorage(explicitStorage)
  const normalizedId = normalizeSessionId(sessionId)
  if (!storage || !normalizedId) return null
  const row = storage.prepare(
    'SELECT messages_json, updated_at FROM session_side_chats WHERE session_id = ? LIMIT 1',
  ).get(normalizedId)
  if (!row) return null
  try {
    const parsed = JSON.parse(row.messages_json)
    return {
      messages: normalizePersistedSideChatMessages(parsed),
      updatedAt: Number(row.updated_at) || 0,
    }
  } catch {
    return null
  }
}

/** 将指定会话的侧边聊天记录原子写入 SQLite；主会话不存在时返回 null。 */
export function writeSessionSideChat(sessionId, messages, { storage: explicitStorage, record, now = Date.now } = {}) {
  const storage = resolveStorage(explicitStorage)
  const key = resolveSessionKey(storage, sessionId, record)
  if (!storage || !key) return null
  const normalized = normalizePersistedSideChatMessages(messages)
  const updatedAt = Math.max(0, Math.trunc(Number(now()) || Date.now()))
  storage.prepare(`
    INSERT INTO session_side_chats (scope, project_id, session_id, messages_json, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(scope, project_id, session_id) DO UPDATE SET
      messages_json = excluded.messages_json,
      updated_at = excluded.updated_at
  `).run(key.scope, key.projectId, key.sessionId, JSON.stringify(normalized), updatedAt)
  return { messages: normalized, updatedAt }
}

/** 删除指定会话已落盘的侧边聊天记录。 */
export function deleteSessionSideChat(sessionId, { storage: explicitStorage } = {}) {
  const storage = resolveStorage(explicitStorage)
  const normalizedId = normalizeSessionId(sessionId)
  if (!storage || !normalizedId) return false
  const result = storage.prepare('DELETE FROM session_side_chats WHERE session_id = ?').run(normalizedId)
  return Number(result?.changes ?? 0) > 0
}

function compactTabForBudget(tab) {
  if (!tab || typeof tab !== 'object' || Array.isArray(tab)) return tab
  if (tab.kind === 'subagent' && tab.subagentRun && typeof tab.subagentRun === 'object') {
    return {
      ...tab,
      subagentRun: {
        ...tab.subagentRun,
        traceMessages: Array.isArray(tab.subagentRun.traceMessages)
          ? tab.subagentRun.traceMessages.slice(-20)
          : [],
        tools: [],
      },
    }
  }
  if (tab.kind === 'workflow' && tab.workflowRun && typeof tab.workflowRun === 'object') {
    const view = tab.workflowRun.view && typeof tab.workflowRun.view === 'object'
      ? {
          ...tab.workflowRun.view,
          logs: Array.isArray(tab.workflowRun.view.logs) ? tab.workflowRun.view.logs.slice(-50) : [],
        }
      : tab.workflowRun.view
    return {
      ...tab,
      workflowRun: {
        ...tab.workflowRun,
        script: typeof tab.workflowRun.script === 'string' ? tab.workflowRun.script.slice(0, 8_000) : '',
        view,
      },
    }
  }
  return tab
}

/** 规范化并限制右侧边栏持久化状态大小，确保 JSON 合法且不会超限。 */
export function normalizePersistedInspectorState(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { open: false, tabs: [], readerNavigationVisible: true }
  }
  const open = input.open === true
  const tabs = Array.isArray(input.tabs)
    ? input.tabs.filter((item) => item && typeof item === 'object' && !Array.isArray(item) && typeof item.id === 'string' && item.id && typeof item.kind === 'string')
    : []
  const activePanelTabId = typeof input.activePanelTabId === 'string' && tabs.some((tab) => tab.id === input.activePanelTabId)
    ? input.activePanelTabId
    : tabs[0]?.id
  const readerNavigationVisible = input.readerNavigationVisible !== false
  const base = {
    open,
    tabs,
    ...(activePanelTabId ? { activePanelTabId } : {}),
    readerNavigationVisible,
  }
  let serialized = JSON.stringify(base)
  if (Buffer.byteLength(serialized, 'utf8') <= MAX_INSPECTOR_STATE_BYTES) {
    return base
  }
  // 超限时先裁剪 subagent/workflow 内部大 trace/日志，再按从旧到新缩减列表
  const compactedTabs = tabs.map(compactTabForBudget)
  while (compactedTabs.length > 0) {
    const nextActive = activePanelTabId && compactedTabs.some((tab) => tab.id === activePanelTabId)
      ? activePanelTabId
      : compactedTabs[0]?.id
    const candidate = {
      open,
      tabs: compactedTabs,
      ...(nextActive ? { activePanelTabId: nextActive } : {}),
      readerNavigationVisible,
    }
    serialized = JSON.stringify(candidate)
    if (Buffer.byteLength(serialized, 'utf8') <= MAX_INSPECTOR_STATE_BYTES) {
      return candidate
    }
    compactedTabs.shift()
  }
  return { open, tabs: [], readerNavigationVisible }
}

/** 读取指定会话已落盘的右侧工作区面板状态（展开态与全部标签页）。 */
export function readSessionInspectorState(sessionId, { storage: explicitStorage } = {}) {
  const storage = resolveStorage(explicitStorage)
  const normalizedId = normalizeSessionId(sessionId)
  if (!storage || !normalizedId) return null
  const row = storage.prepare(
    'SELECT state_json, updated_at FROM session_inspector_states WHERE session_id = ? LIMIT 1',
  ).get(normalizedId)
  if (!row) return null
  try {
    const parsed = JSON.parse(row.state_json)
    return {
      state: normalizePersistedInspectorState(parsed),
      updatedAt: Number(row.updated_at) || 0,
    }
  } catch {
    return null
  }
}

/** 将指定会话的右侧工作区面板状态原子写入 SQLite；主会话不存在时返回 null。 */
export function writeSessionInspectorState(sessionId, state, { storage: explicitStorage, record, now = Date.now } = {}) {
  const storage = resolveStorage(explicitStorage)
  const key = resolveSessionKey(storage, sessionId, record)
  if (!storage || !key) return null
  const normalized = normalizePersistedInspectorState(state)
  const updatedAt = Math.max(0, Math.trunc(Number(now()) || Date.now()))
  storage.prepare(`
    INSERT INTO session_inspector_states (scope, project_id, session_id, state_json, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(scope, project_id, session_id) DO UPDATE SET
      state_json = excluded.state_json,
      updated_at = excluded.updated_at
  `).run(key.scope, key.projectId, key.sessionId, JSON.stringify(normalized), updatedAt)
  return { state: normalized, updatedAt }
}

/** 删除指定会话已落盘的右侧工作区面板状态。 */
export function deleteSessionInspectorState(sessionId, { storage: explicitStorage } = {}) {
  const storage = resolveStorage(explicitStorage)
  const normalizedId = normalizeSessionId(sessionId)
  if (!storage || !normalizedId) return false
  const result = storage.prepare('DELETE FROM session_inspector_states WHERE session_id = ?').run(normalizedId)
  return Number(result?.changes ?? 0) > 0
}
