import { MESSAGES_SPLIT_VALUE } from '../sqlite/session-state-repository.mjs'

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}

export function previewFromMessages(messages) {
  if (!Array.isArray(messages)) return undefined
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'assistant') continue
    const content = message.content
    if (Array.isArray(content)) {
      return content.filter((block) => block?.type === 'text').map((block) => block.text ?? '').join(' ').slice(0, 200)
    }
    if (typeof content === 'string') return content.slice(0, 200)
    return ''
  }
  return ''
}

export function normalizeBucket(value, fallback = null) {
  const scope = value?.scope ?? fallback?.scope ?? 'global'
  if (scope === 'project') {
    const projectId = value?.projectId ?? fallback?.projectId
    if (typeof projectId !== 'string' || !projectId.trim()) throw new TypeError('projectId is required for project sessions')
    return { scope, projectId }
  }
  if (scope !== 'global') throw new TypeError('scope must be global or project')
  return { scope: 'global', projectId: null }
}

export function stateVersion(state, metadata, fallback = 0) {
  const value = state?.stateVersion ?? metadata?.stateVersion ?? fallback
  if (!Number.isInteger(value) || value < 0) throw new TypeError('stateVersion must be a non-negative integer')
  return value
}

export function deriveMetadata(state, existing = {}) {
  const version = stateVersion(state, existing)
  const bucket = normalizeBucket(state, existing)
  const id = state.id
  const next = {
    ...existing,
    id,
    title: state.title ?? existing.title ?? 'New chat',
    titleSource: state.titleSource ?? existing.titleSource,
    createdAt: state.createdAt ?? existing.createdAt ?? new Date().toISOString(),
    lastModified: state.lastModified ?? existing.lastModified ?? state.createdAt ?? new Date().toISOString(),
    messageCount: Array.isArray(state.messages) ? state.messages.length : (existing.messageCount ?? 0),
    preview: Array.isArray(state.messages) ? previewFromMessages(state.messages) : existing.preview,
    stateVersion: version,
    thinkingLevel: state.thinkingLevel ?? existing.thinkingLevel ?? 'off',
    accessMode: state.accessMode ?? existing.accessMode,
    yoloMode: state.yoloMode ?? existing.yoloMode,
    scope: bucket.scope,
    taskStatus: state.taskStatus ?? existing.taskStatus ?? 'idle',
    taskStartedAt: state.taskStartedAt ?? existing.taskStartedAt ?? null,
    taskFinishedAt: state.taskFinishedAt ?? existing.taskFinishedAt ?? null,
    contextCompaction: state.contextCompaction ?? existing.contextCompaction,
    idleRetention: state.idleRetention ?? existing.idleRetention,
    archivedAt: existing.archivedAt ?? state.archivedAt,
    pinnedAt: existing.pinnedAt ?? state.pinnedAt,
  }
  if (bucket.scope === 'project') next.projectId = bucket.projectId
  else delete next.projectId
  return Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined))
}

export function synchronize(stateValue, metadataValue, sessionId, fallback = null) {
  if (!isPlainObject(stateValue) || !isPlainObject(metadataValue)) throw new TypeError('Session state and metadata must be plain objects')
  const { messages: incomingMessages, ...stateBody } = stateValue
  const state = structuredClone(stateBody)
  if (incomingMessages !== undefined) state.messages = Array.isArray(incomingMessages) ? incomingMessages.slice() : incomingMessages
  const metadata = structuredClone(metadataValue)
  state.id = sessionId
  metadata.id = sessionId
  const bucket = normalizeBucket(state, normalizeBucket(metadata, fallback))
  const version = stateVersion(state, metadata, fallback?.stateVersion ?? 0)
  state.scope = bucket.scope
  metadata.scope = bucket.scope
  state.stateVersion = version
  metadata.stateVersion = version
  if (bucket.scope === 'project') {
    state.projectId = bucket.projectId
    metadata.projectId = bucket.projectId
  } else {
    delete state.projectId
    delete metadata.projectId
  }
  for (const field of ['pinnedAt', 'archivedAt']) {
    if (metadata[field] !== undefined && metadata[field] !== null) state[field] = metadata[field]
    else delete state[field]
  }
  return { state, metadata, ...bucket, stateVersion: version, sessionId }
}

// body-only 的写入不能再携带 messages 数组，否则会在主线程重新编码并触发整表重写
export function withoutMessages(record) {
  if (!Array.isArray(record.state?.messages)) return record
  const state = { ...record.state }
  delete state.messages
  state.messageStorage = MESSAGES_SPLIT_VALUE
  return { ...record, state }
}

// 尾部态会话若需要整表重写但手里只有尾部数组，抛稳定错误码交由守卫先物化再重试
export function assertPlanWritable(plan, sessionId) {
  if (plan?.mode !== 'needs-materialize') return
  const error = new Error(`Session ${sessionId}: tail-only transcript cannot express a full rewrite; materialize first`)
  error.errorCode = 'SESSION_TAIL_NEEDS_MATERIALIZE'
  throw error
}

export function mergeMetadata(existing, update, sessionId) {
  const metadata = { ...existing, ...structuredClone(update), id: sessionId }
  for (const field of ['pinnedAt', 'archivedAt']) {
    if (Object.prototype.hasOwnProperty.call(update, field) && (update[field] === null || update[field] === undefined)) delete metadata[field]
  }
  return metadata
}

// 元数据投影不携带 summaryMessage 与 history，合并回正文时保留正文侧已有字段避免降级覆盖
export function mergeContextCompactionMetadata(current, incoming) {
  if (!isPlainObject(incoming)) return incoming
  if (!isPlainObject(current)) return incoming
  const merged = { ...incoming }
  for (const field of ['summaryMessage', 'history']) {
    if (!Object.prototype.hasOwnProperty.call(merged, field) && current[field] !== undefined) {
      merged[field] = current[field]
    }
  }
  return merged
}

export function applyMetadataToState(existing, metadata) {
  const state = { ...existing.state }
  for (const field of [
    'title', 'titleSource', 'lastModified', 'stateVersion', 'thinkingLevel',
    'accessMode', 'yoloMode', 'source', 'taskStatus', 'taskStartedAt',
    'taskFinishedAt', 'contextCompaction', 'idleRetention', 'pinnedAt', 'archivedAt',
  ]) {
    if (!Object.prototype.hasOwnProperty.call(metadata, field)) continue
    if ((field === 'pinnedAt' || field === 'archivedAt') && (metadata[field] === undefined || metadata[field] === null)) delete state[field]
    else if (field === 'contextCompaction') state[field] = mergeContextCompactionMetadata(state[field], metadata[field])
    else state[field] = metadata[field]
  }
  return synchronize(state, metadata, existing.sessionId, existing)
}

export function normalizeSessionSnapshotValues({ sessions, sessionsMetadata }) {
  if (!isPlainObject(sessions) || !isPlainObject(sessionsMetadata)) throw new TypeError('sessions and sessionsMetadata must be objects')
  const records = []
  for (const [sessionId, state] of Object.entries(sessions)) {
    if (!isPlainObject(state)) throw new TypeError(`Invalid session body: ${sessionId}`)
    const metadata = sessionsMetadata[sessionId]
    records.push(synchronize(state, isPlainObject(metadata) ? metadata : deriveMetadata({ ...state, id: sessionId }), sessionId))
  }
  for (const sessionId of Object.keys(sessionsMetadata)) {
    if (!Object.prototype.hasOwnProperty.call(sessions, sessionId)) throw new TypeError(`Metadata-only orphan is not allowed: ${sessionId}`)
  }
  return records
}
