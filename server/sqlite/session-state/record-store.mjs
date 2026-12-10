import { logger } from '../../utils/logger.mjs'
import {
  MESSAGE_COUNT_SQL,
  SESSION_ROW_COLUMNS,
  bucket,
  cachedStatement,
  conflict,
  duplicate,
  epochMillis,
  mapRow,
  nonEmptyString,
  normalizeExpectedStateVersion,
  normalizeRecord,
  normalizeRevision,
  nullableString,
  stateVersionConflict,
  verificationDigest,
} from './codec.mjs'
import { digestRows } from './integrity.mjs'
import { writeMessages } from './message-store.mjs'

const UPSERT_SESSION_SQL = `
  INSERT INTO sessions (
    scope, project_id, session_id, title, title_source, created_at, updated_at,
    message_count, state_version, task_status, archived_at, pinned_at,
    body_json, meta_json, revision, updated_at_ms
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(scope, project_id, session_id) DO UPDATE SET
    title = excluded.title,
    title_source = excluded.title_source,
    updated_at = excluded.updated_at,
    message_count = excluded.message_count,
    state_version = excluded.state_version,
    task_status = excluded.task_status,
    archived_at = excluded.archived_at,
    pinned_at = excluded.pinned_at,
    body_json = excluded.body_json,
    meta_json = excluded.meta_json,
    revision = excluded.revision,
    updated_at_ms = excluded.updated_at_ms
`

const SYNC_MESSAGE_COUNT_SQL = `
  UPDATE sessions SET message_count = (
    SELECT COUNT(*) FROM session_messages
    WHERE scope = sessions.scope AND project_id = sessions.project_id AND session_id = sessions.session_id
  ) WHERE scope = ? AND project_id = ? AND session_id = ?
`

function actualRevision(database, record) {
  const active = cachedStatement(database, 'SELECT revision, state_version, created_at, message_count FROM sessions WHERE scope = ? AND project_id = ? AND session_id = ?')
    .get(record.scope, record.projectId, record.sessionId)
  if (active) {
    return { revision: Number(active.revision), stateVersion: Number(active.state_version), createdAt: active.created_at, messageCount: Number(active.message_count), active: true }
  }
  const tombstone = cachedStatement(database, 'SELECT deleted_at FROM session_tombstones WHERE scope = ? AND project_id = ? AND session_id = ?')
    .get(record.scope, record.projectId, record.sessionId)
  return { revision: 0, stateVersion: null, createdAt: null, messageCount: 0, tombstoneAt: tombstone ? Number(tombstone.deleted_at) : null, active: false }
}

function assertNoCrossBucketDuplicate(database, record) {
  const other = cachedStatement(database, `SELECT scope, project_id FROM sessions
    WHERE session_id = ? AND NOT (scope = ? AND project_id = ?) LIMIT 1`)
    .get(record.sessionId, record.scope, record.projectId)
  if (other) throw duplicate(record.sessionId)
}

// Builds projected `sessions` column values from normalized state/metadata (state wins over metadata).
function sessionRowValues(record, { revision, createdAt, messageCount }) {
  const state = record.state
  const metadata = record.metadata
  return [
    record.scope, record.projectId, record.sessionId,
    nullableString(state.title) ?? nullableString(metadata.title) ?? '',
    nullableString(state.titleSource) ?? nullableString(metadata.titleSource),
    createdAt, record.now,
    messageCount, record.stateVersion,
    nullableString(state.taskStatus) ?? nullableString(metadata.taskStatus),
    nullableString(state.archivedAt) ?? nullableString(metadata.archivedAt),
    nullableString(state.pinnedAt) ?? nullableString(metadata.pinnedAt),
    record.stateJson, record.metadataJson, revision,
    epochMillis(record.now),
  ]
}

function saveInTransaction(database, record, expectedRevision, expectedStateVersion = null, { messagesMode } = {}) {
  assertNoCrossBucketDuplicate(database, record)
  const current = actualRevision(database, record)
  if (expectedRevision !== null && current.revision !== expectedRevision) throw conflict(record.sessionId, expectedRevision, current.revision)
  if (expectedStateVersion !== null && current.stateVersion !== expectedStateVersion) throw stateVersionConflict(record.sessionId, expectedStateVersion, current.stateVersion)
  const revision = current.revision + 1
  cachedStatement(database, 'DELETE FROM session_tombstones WHERE scope = ? AND project_id = ? AND session_id = ?')
    .run(record.scope, record.projectId, record.sessionId)
  const createdAt = current.createdAt || nullableString(record.metadata.createdAt) || record.now
  cachedStatement(database, UPSERT_SESSION_SQL).run(...sessionRowValues(record, {
    revision,
    createdAt,
    messageCount: current.messageCount,
  }))
  if (record.messages !== undefined) {
    writeMessages(database, record, messagesMode ?? 'replace')
    cachedStatement(database, SYNC_MESSAGE_COUNT_SQL).run(record.scope, record.projectId, record.sessionId)
  }
  const messageCount = record.messages !== undefined
    ? Number(cachedStatement(database, MESSAGE_COUNT_SQL).get(record.scope, record.projectId, record.sessionId).count)
    : current.messageCount
  return { ...record, revision, createdAt, updatedAt: record.now, messageCount }
}

function deleteInTransaction(database, input, expectedRevision, timestamp) {
  const normalizedBucket = bucket(input.scope, input.projectId)
  const record = { ...normalizedBucket, sessionId: nonEmptyString(input.sessionId, 'sessionId') }
  const current = actualRevision(database, record)
  if (expectedRevision !== null && current.revision !== expectedRevision) throw conflict(record.sessionId, expectedRevision, current.revision)
  if (!current.active) return false
  cachedStatement(database, 'DELETE FROM sessions WHERE scope = ? AND project_id = ? AND session_id = ?')
    .run(record.scope, record.projectId, record.sessionId)
  cachedStatement(database, `INSERT INTO session_tombstones (scope, project_id, session_id, deleted_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(scope, project_id, session_id) DO UPDATE SET deleted_at = excluded.deleted_at`)
    .run(record.scope, record.projectId, record.sessionId, epochMillis(timestamp))
  return true
}

// Best-effort incremental space reclamation outside transactions after rows are deleted.
function vacuumAfterDelete(storageHandle) {
  try {
    storageHandle.prepare('PRAGMA incremental_vacuum(512)').all()
  } catch (error) {
    logger.warn('SQLite incremental_vacuum after session delete failed', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

export function createSessionRecordStore(storage, { now }) {
  function get(scope, projectId, sessionId) {
    const normalizedBucket = bucket(scope, projectId)
    nonEmptyString(sessionId, 'sessionId')
    return mapRow(cachedStatement(storage, `SELECT ${SESSION_ROW_COLUMNS} FROM sessions WHERE scope = ? AND project_id = ? AND session_id = ?`)
      .get(normalizedBucket.scope, normalizedBucket.projectId, sessionId))
  }

  function findBySessionId(sessionId) {
    nonEmptyString(sessionId, 'sessionId')
    const rows = cachedStatement(storage, `SELECT ${SESSION_ROW_COLUMNS} FROM sessions WHERE session_id = ? ORDER BY scope, project_id`).all(sessionId)
    if (rows.length > 1) throw duplicate(sessionId)
    return mapRow(rows[0])
  }

  function save(input, { expectedRevision = null, expectedStateVersion = null, beforeCommit } = {}) {
    const expected = normalizeRevision(expectedRevision, { optional: true })
    const expectedVersion = normalizeExpectedStateVersion(expectedStateVersion)
    const record = normalizeRecord(input, now())
    return storage.transaction((database) => {
      const result = saveInTransaction(database, record, expected, expectedVersion, { messagesMode: record.messages !== undefined ? 'replace' : undefined })
      beforeCommit?.(database)
      return result
    }, { mode: 'immediate' })
  }

  function replaceMessages(input, messages, { expectedRevision = null, expectedStateVersion = null, beforeCommit } = {}) {
    const expected = normalizeRevision(expectedRevision, { optional: true })
    const expectedVersion = normalizeExpectedStateVersion(expectedStateVersion)
    const record = normalizeRecord({ ...input, messages }, now())
    return storage.transaction((database) => {
      const result = saveInTransaction(database, record, expected, expectedVersion, { messagesMode: 'replace' })
      beforeCommit?.(database)
      return result
    }, { mode: 'immediate' })
  }

  function appendMessages(input, messages, { expectedRevision = null, expectedStateVersion = null, beforeCommit } = {}) {
    const expected = normalizeRevision(expectedRevision, { optional: true })
    const expectedVersion = normalizeExpectedStateVersion(expectedStateVersion)
    const record = normalizeRecord({ ...input, messages }, now())
    return storage.transaction((database) => {
      const result = saveInTransaction(database, record, expected, expectedVersion, { messagesMode: 'append' })
      beforeCommit?.(database)
      return result
    }, { mode: 'immediate' })
  }

  function deleteRecord({ scope, projectId, sessionId, expectedRevision = null, beforeCommit } = {}) {
    const expected = normalizeRevision(expectedRevision, { optional: true })
    const timestamp = now()
    const deleted = storage.transaction((database) => {
      const result = deleteInTransaction(database, { scope, projectId, sessionId }, expected, timestamp)
      beforeCommit?.(database)
      return result
    }, { mode: 'immediate' })
    if (deleted) vacuumAfterDelete(storage)
    return deleted
  }

  function deleteBySessionId(sessionId, options = {}) {
    const existing = findBySessionId(sessionId)
    if (!existing) {
      if (options.expectedRevision !== undefined && options.expectedRevision !== null) throw conflict(sessionId, options.expectedRevision, 0)
      return false
    }
    return deleteRecord({ ...existing, ...options })
  }

  function applyBatch({ upserts = [], deletes = [] } = {}, { beforeCommit } = {}) {
    if (!Array.isArray(upserts) || !Array.isArray(deletes) || upserts.length + deletes.length === 0) throw new TypeError('Session batch changes are required')
    const timestamp = now()
    const normalizedUpserts = upserts.map((entry) => {
      const input = entry.record ?? entry
      const record = normalizeRecord(entry.messages !== undefined ? { ...input, messages: entry.messages } : input, timestamp)
      return {
        record,
        expectedRevision: normalizeRevision(entry.expectedRevision, { optional: true }),
        expectedStateVersion: normalizeExpectedStateVersion(entry.expectedStateVersion),
        messagesMode: entry.messagesMode ?? (record.messages !== undefined ? 'replace' : undefined),
      }
    })
    const normalizedDeletes = deletes.map((entry) => ({
      input: entry,
      expectedRevision: normalizeRevision(entry.expectedRevision, { optional: true }),
    }))
    const keys = new Set()
    for (const entry of [...normalizedUpserts.map(({ record }) => record), ...normalizedDeletes.map(({ input }) => ({ ...bucket(input.scope, input.projectId), sessionId: input.sessionId }))]) {
      const key = JSON.stringify([entry.scope, entry.projectId || '', entry.sessionId])
      if (keys.has(key)) throw new TypeError(`Duplicate session batch key: ${entry.sessionId}`)
      keys.add(key)
    }
    const result = storage.transaction((database) => {
      const saved = normalizedUpserts.map(({ record, expectedRevision, expectedStateVersion, messagesMode }) => saveInTransaction(database, record, expectedRevision, expectedStateVersion, { messagesMode }))
      const deleted = normalizedDeletes.map(({ input, expectedRevision }) => deleteInTransaction(database, input, expectedRevision, timestamp))
      beforeCommit?.(database)
      return { saved, deleted }
    }, { mode: 'immediate' })
    if (result.deleted.some(Boolean)) vacuumAfterDelete(storage)
    return result
  }

  function saveMany(inputs, options = {}) {
    if (!Array.isArray(inputs) || inputs.length === 0) throw new TypeError('records must be a non-empty array')
    return applyBatch({
      upserts: inputs.map((input) => ({
        record: input.record ?? input,
        expectedRevision: input.expectedRevision,
        expectedStateVersion: input.expectedStateVersion,
      })),
    }, options).saved
  }

  // Atomically wipes and re-imports every session record in one immediate transaction with pre-commit verification.
  function replaceAll(inputs, { beforeCommit, expectedCount, expectedDigest } = {}) {
    if (!Array.isArray(inputs)) throw new TypeError('records must be an array')
    const timestamp = now()
    const records = inputs.map((input) => normalizeRecord(input, timestamp))
    const ids = new Set()
    for (const record of records) {
      if (ids.has(record.sessionId)) throw new TypeError(`Duplicate session id: ${record.sessionId}`)
      ids.add(record.sessionId)
    }
    const count = storage.transaction((database) => {
      database.exec('DELETE FROM sessions; DELETE FROM session_messages; DELETE FROM session_tombstones;')
      const insert = database.prepare(UPSERT_SESSION_SQL)
      for (const record of records) {
        insert.run(...sessionRowValues(record, {
          revision: 1,
          createdAt: nullableString(record.metadata.createdAt) || timestamp,
          messageCount: record.messages !== undefined ? record.messages.length : 0,
        }))
        if (record.messages !== undefined) writeMessages(database, record, 'replace')
      }
      const digest = verificationDigest(digestRows(database))
      if (expectedCount !== undefined && records.length !== expectedCount) throw new Error('Session state replace count verification failed')
      if (expectedDigest !== undefined && digest !== expectedDigest) throw new Error('Session state replace digest verification failed')
      beforeCommit?.(database)
      return records.length
    }, { mode: 'immediate' })
    vacuumAfterDelete(storage)
    return count
  }

  return {
    get,
    findBySessionId,
    save,
    replaceMessages,
    appendMessages,
    deleteRecord,
    deleteBySessionId,
    applyBatch,
    saveMany,
    replaceAll,
  }
}
