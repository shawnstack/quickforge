import { createHash } from 'node:crypto'
import { canonicalJsonStringify } from '../canonical-json.mjs'

export const SESSION_ROW_COLUMNS = `
  scope, project_id, session_id, revision, state_version, created_at, updated_at,
  message_count, title, title_source, task_status, archived_at, pinned_at,
  body_json, meta_json, updated_at_ms
`

export const MESSAGES_SPLIT_VALUE = 'split'
export const MESSAGES_PAGE_LIMIT_MAX = 5000
export const MESSAGE_COUNT_SQL = 'SELECT COUNT(*) AS count FROM session_messages WHERE scope = ? AND project_id = ? AND session_id = ?'

const ENCODE_YIELD_BATCH_SIZE = 50
const statementCache = new WeakMap()

export function cachedStatement(database, sql) {
  let statements = statementCache.get(database)
  if (!statements) {
    statements = new Map()
    statementCache.set(database, statements)
  }
  let statement = statements.get(sql)
  if (!statement) {
    statement = database.prepare(sql)
    statements.set(sql, statement)
  }
  return statement
}

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}

export function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (!isPlainObject(value)) return value
  return Object.fromEntries(Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => [key, canonicalize(value[key])]))
}

export function jsonAndDigest(value, field) {
  if (!isPlainObject(value)) throw new TypeError(`${field} must be a plain object`)
  let parsed
  try {
    parsed = JSON.parse(JSON.stringify(value))
  } catch {
    throw new TypeError(`${field} must be JSON-serializable`)
  }
  if (!isPlainObject(parsed)) throw new TypeError(`${field} must be a JSON object`)
  const json = JSON.stringify(canonicalize(parsed))
  return { value: parsed, json, digest: createHash('sha256').update(json).digest('hex') }
}

// Single-pass canonical serialization for message rows, byte-identical to the
// legacy round-trip + canonicalize + stringify pipeline without stalling the event loop.
export function encodeMessage(message) {
  if (!isPlainObject(message)) throw new TypeError('message must be a plain object')
  let json
  try {
    json = canonicalJsonStringify(message)
  } catch {
    throw new TypeError('message must be JSON-serializable')
  }
  if (typeof json !== 'string') throw new TypeError('message must be JSON-serializable')
  const messageId = typeof message.id === 'string' && message.id.trim() ? message.id : null
  return {
    messageId,
    messageJson: json,
    messageDigest: createHash('sha256').update(json).digest('hex'),
  }
}

export function encodeMessages(messages) {
  if (!Array.isArray(messages)) throw new TypeError('messages must be an array')
  return messages.map((message) => encodeMessage(message))
}

export async function encodeMessagesChunked(messages, { batchSize = ENCODE_YIELD_BATCH_SIZE } = {}) {
  if (!Array.isArray(messages)) throw new TypeError('messages must be an array')
  if (!Number.isInteger(batchSize) || batchSize < 1) throw new TypeError('batchSize must be a positive integer')
  const encoded = []
  for (let start = 0; start < messages.length; start += batchSize) {
    const end = Math.min(start + batchSize, messages.length)
    for (let index = start; index < end; index += 1) encoded.push(encodeMessage(messages[index]))
    if (end < messages.length) await new Promise((resolve) => setImmediate(resolve))
  }
  return encoded
}

// Canonical SHA-256 digest of a single message object, matching row-level `message_digest`.
export function messageDigest(message) {
  return encodeMessage(message).messageDigest
}

// SHA-256 over `${seq}\0${message_digest}` lines for rows ordered by `seq`.
export function messagesDigest(rows) {
  if (!rows || rows.length === 0) return ''
  return createHash('sha256').update(rows.map((row) => `${row.seq}\0${row.message_digest}`).join('\n')).digest('hex')
}

// Aggregate digest over an ordered message array so assembled values hash identically to stored rows.
export function messagesDigestFromValues(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return ''
  const rows = messages.map((message, seq) => ({ seq, message_digest: messageDigest(message) }))
  return messagesDigest(rows)
}

// Canonical digest line shared by repository snapshots, cutover snapshots, restore plans and offline tools.
export function snapshotDigestLine(scope, projectId, sessionId, stateDigest, metadataDigest, messagesDigestValue = '') {
  return `${scope}\0${projectId || ''}\0${sessionId}\0${stateDigest}\0${metadataDigest}\0${messagesDigestValue || ''}`
}

// Splits a state into its stored body and message array without mutating the input.
export function splitStateForStorage(state) {
  const copy = structuredClone(state)
  if (!isPlainObject(copy)) throw new TypeError('state must be a plain object')
  if (Array.isArray(copy.messages)) {
    const messages = copy.messages
    delete copy.messages
    copy.messageStorage = MESSAGES_SPLIT_VALUE
    return { storedState: copy, messages }
  }
  return { storedState: copy, messages: undefined }
}

// Canonical digest over digest lines sorted in UTF-16 code unit order so verification stays collation-independent.
export function digestFromLines(lines) {
  return createHash('sha256').update([...lines].sort().join('\n')).digest('hex')
}

export function verificationDigest(rows) {
  return digestFromLines(rows.map((row) => snapshotDigestLine(row.scope, row.project_id, row.session_id, row.state_digest, row.metadata_digest, row.messages_digest)))
}

export function nonEmptyString(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${field} must be a non-empty string`)
  return value
}

export function bucket(scope, projectId) {
  if (scope === 'global') return { scope, projectId: '' }
  if (scope !== 'project') throw new TypeError('scope must be global or project')
  return { scope, projectId: nonEmptyString(projectId, 'projectId') }
}

export function normalizeRevision(value, { optional = false } = {}) {
  if (optional && (value === undefined || value === null)) return null
  if (!Number.isInteger(value) || value < 0) throw new TypeError('expectedRevision must be a non-negative integer or null')
  return value
}

export function normalizeExpectedStateVersion(value) {
  if (value === undefined || value === null) return null
  if (!Number.isInteger(value) || value < 0) throw new TypeError('expectedStateVersion must be a non-negative integer or null')
  return value
}

export function nullableString(value) {
  return typeof value === 'string' ? value : null
}

// Converts an injected ISO clock timestamp into epoch milliseconds for projection columns.
export function epochMillis(timestamp) {
  const parsed = Date.parse(timestamp)
  return Number.isFinite(parsed) ? parsed : Date.now()
}

export function normalizeRecord(input, timestamp) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('session state record must be an object')
  const preEncoded = input.messagesEncoded !== undefined && Array.isArray(input.state?.messages)
  let state
  if (preEncoded) {
    const { messages: stateMessages, ...stateBody } = input.state
    state = { ...structuredClone(stateBody), messages: stateMessages.slice() }
  } else {
    state = structuredClone(input.state)
  }
  const metadata = structuredClone(input.metadata)
  if (!isPlainObject(state) || !isPlainObject(metadata)) throw new TypeError('state and metadata must be plain objects')
  const sessionId = nonEmptyString(input.sessionId ?? state.id ?? metadata.id, 'sessionId')
  const normalizedBucket = bucket(input.scope ?? state.scope ?? metadata.scope, input.projectId ?? state.projectId ?? metadata.projectId)
  const stateVersion = input.stateVersion ?? state.stateVersion ?? metadata.stateVersion ?? 0
  if (!Number.isInteger(stateVersion) || stateVersion < 0) throw new TypeError('stateVersion must be a non-negative integer')

  for (const [value, field] of [[state, 'state'], [metadata, 'metadata']]) {
    if (value.id !== undefined && value.id !== sessionId) throw new TypeError(`${field}.id must match sessionId`)
    if (value.scope !== undefined && value.scope !== normalizedBucket.scope) throw new TypeError(`${field}.scope must match scope`)
    if (normalizedBucket.scope === 'project') {
      if (value.projectId !== undefined && value.projectId !== normalizedBucket.projectId) throw new TypeError(`${field}.projectId must match projectId`)
    } else if (value.projectId !== undefined && value.projectId !== null) {
      throw new TypeError(`${field}.projectId is not allowed for global sessions`)
    }
    if (value.stateVersion !== undefined && value.stateVersion !== stateVersion) throw new TypeError(`${field}.stateVersion must match stateVersion`)
    value.id = sessionId
    value.scope = normalizedBucket.scope
    value.stateVersion = stateVersion
    if (normalizedBucket.scope === 'project') value.projectId = normalizedBucket.projectId
    else delete value.projectId
  }

  let incomingMessages = input.messages
  if (incomingMessages === undefined && Array.isArray(state.messages)) incomingMessages = state.messages
  let messages
  if (incomingMessages !== undefined) {
    if (input.messagesEncoded !== undefined) {
      if (!Array.isArray(input.messagesEncoded) || input.messagesEncoded.length !== incomingMessages.length) {
        throw new TypeError('messagesEncoded must be an array aligned with messages')
      }
      messages = input.messagesEncoded
    } else {
      messages = encodeMessages(incomingMessages)
    }
  }
  if (messages !== undefined) {
    delete state.messages
    state.messageStorage = MESSAGES_SPLIT_VALUE
  }

  const stateEncoded = jsonAndDigest(state, 'state')
  const metadataEncoded = jsonAndDigest(metadata, 'metadata')
  return {
    ...normalizedBucket,
    sessionId,
    stateVersion,
    state: stateEncoded.value,
    metadata: metadataEncoded.value,
    stateJson: stateEncoded.json,
    stateDigest: stateEncoded.digest,
    metadataJson: metadataEncoded.json,
    metadataDigest: metadataEncoded.digest,
    messages,
    now: timestamp,
  }
}

export function conflict(sessionId, expectedRevision, actualRevision) {
  const error = new Error(`Session state conflict for ${sessionId}`)
  error.statusCode = 409
  error.errorCode = 'SESSION_STATE_CONFLICT'
  error.expectedRevision = expectedRevision
  error.actualRevision = actualRevision
  return error
}

export function stateVersionConflict(sessionId, expectedStateVersion, actualStateVersion) {
  const error = new Error(`Session state version conflict for ${sessionId}`)
  error.statusCode = 409
  error.errorCode = 'SESSION_STATE_CONFLICT'
  error.expectedStateVersion = expectedStateVersion
  error.actualStateVersion = actualStateVersion
  return error
}

export function duplicate(sessionId) {
  const error = new Error(`Duplicate authoritative session id: ${sessionId}`)
  error.statusCode = 409
  error.errorCode = 'SESSION_STATE_DUPLICATE_ID'
  return error
}

export function mapRow(row) {
  if (!row) return null
  return {
    scope: row.scope,
    projectId: row.scope === 'project' ? row.project_id : null,
    sessionId: row.session_id,
    revision: Number(row.revision),
    stateVersion: Number(row.state_version),
    state: JSON.parse(row.body_json),
    stateDigest: createHash('sha256').update(row.body_json).digest('hex'),
    metadata: JSON.parse(row.meta_json),
    metadataDigest: createHash('sha256').update(row.meta_json).digest('hex'),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}
