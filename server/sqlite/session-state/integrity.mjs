import { createHash } from 'node:crypto'
import { runSharedSqliteQuickCheck } from '../database.mjs'
import {
  SESSION_ROW_COLUMNS,
  jsonAndDigest,
  mapRow,
  messagesDigest,
  nonEmptyString,
  normalizeRecord,
  verificationDigest,
} from './codec.mjs'

// Computes per-session digest rows from stored canonical JSON and ordered message digests.
export function digestRows(database) {
  const rows = database.prepare('SELECT scope, project_id, session_id, body_json, meta_json FROM sessions').all()
  const groups = new Map()
  for (const row of database.prepare('SELECT scope, project_id, session_id, seq, message_digest FROM session_messages ORDER BY scope, project_id, session_id, seq').all()) {
    const key = `${row.scope}\0${row.project_id}\0${row.session_id}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  return rows.map((row) => ({
    scope: row.scope,
    project_id: row.project_id,
    session_id: row.session_id,
    state_digest: createHash('sha256').update(row.body_json).digest('hex'),
    metadata_digest: createHash('sha256').update(row.meta_json).digest('hex'),
    messages_digest: messagesDigest(groups.get(`${row.scope}\0${row.project_id}\0${row.session_id}`) || []),
  }))
}

export function createSessionIntegrityTools(storage) {
  // SQL-only identity projection for key existence/listing and sidecar cleanup without parsing JSON bodies.
  function sessionIdentityRows() {
    return storage.prepare('SELECT scope, project_id, session_id FROM sessions ORDER BY scope, project_id, session_id').all()
  }

  function sessionKeys() {
    return sessionIdentityRows().map((row) => row.session_id)
  }

  function hasSession(sessionId) {
    nonEmptyString(sessionId, 'sessionId')
    return Boolean(storage.prepare('SELECT 1 AS present FROM sessions WHERE session_id = ? LIMIT 1').get(sessionId))
  }

  function exportSnapshot() {
    return storage.transaction((database) => {
      const rows = database.prepare(`SELECT ${SESSION_ROW_COLUMNS} FROM sessions ORDER BY scope, project_id, session_id`).all()
      const messageRows = database.prepare('SELECT scope, project_id, session_id, seq, message_json, message_digest FROM session_messages ORDER BY scope, project_id, session_id, seq').all()
      const groups = new Map()
      for (const row of messageRows) {
        const key = `${row.scope}\0${row.project_id}\0${row.session_id}`
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push(row)
      }
      const records = rows.map((row) => {
        const group = groups.get(`${row.scope}\0${row.project_id}\0${row.session_id}`) || []
        const record = mapRow(row)
        record.state = { ...record.state, messages: group.map((messageRow) => JSON.parse(messageRow.message_json)) }
        record.messages = group.map((messageRow) => JSON.parse(messageRow.message_json))
        record.messagesDigest = messagesDigest(group)
        return record
      })
      return { records, count: records.length, digest: verificationDigest(digestRows(database)) }
    }, { mode: 'deferred' })
  }

  function count() {
    return Number(storage.prepare('SELECT COUNT(*) AS count FROM sessions').get().count)
  }

  function digest() {
    return verificationDigest(digestRows(storage))
  }

  // SQL-only structural integrity counts shared by lightweight and full verification modes.
  function sqlIntegrityCounts() {
    return {
      duplicateIds: Number(storage.prepare('SELECT COUNT(*) AS count FROM (SELECT session_id FROM sessions GROUP BY session_id HAVING COUNT(*) > 1)').get().count),
      activeTombstones: Number(storage.prepare(`SELECT COUNT(*) AS count FROM session_tombstones t
        JOIN sessions s ON s.scope = t.scope AND s.project_id = t.project_id AND s.session_id = t.session_id`).get().count),
      staleTombstones: Number(storage.prepare(`SELECT COUNT(*) AS count FROM session_tombstones t
        JOIN sessions s ON s.session_id = t.session_id AND NOT (s.scope = t.scope AND s.project_id = t.project_id)`).get().count),
      orphanMessages: Number(storage.prepare(`
        SELECT COUNT(*) AS count FROM session_messages m
        LEFT JOIN sessions s ON s.scope = m.scope AND s.project_id = m.project_id AND s.session_id = m.session_id
        WHERE s.session_id IS NULL
      `).get().count),
      messageCountMismatches: Number(storage.prepare(`
        SELECT COUNT(*) AS count FROM sessions s
        WHERE s.message_count <> (
          SELECT COUNT(*) FROM session_messages m
          WHERE m.scope = s.scope AND m.project_id = s.project_id AND m.session_id = s.session_id
        )
      `).get().count),
    }
  }

  function verifyIntegrity({ quickCheck = false, forceQuickCheck = false } = {}) {
    const counts = sqlIntegrityCounts()
    const structuralOk = counts.duplicateIds === 0 && counts.activeTombstones === 0 && counts.staleTombstones === 0
      && counts.orphanMessages === 0 && counts.messageCountMismatches === 0
    if (quickCheck) {
      runSharedSqliteQuickCheck(storage, { force: forceQuickCheck === true })
      return {
        ok: structuralOk,
        count: Number(storage.prepare('SELECT COUNT(*) AS count FROM sessions').get().count),
        digest: null,
        ...counts,
        invalidRecords: 0,
        invalidMessageDigests: 0,
        invalidMessageRepresentations: 0,
        lightweight: true,
      }
    }
    const rows = storage.prepare(`SELECT ${SESSION_ROW_COLUMNS} FROM sessions`).all()
    let invalidRecords = 0
    let invalidMessageRepresentations = 0
    for (const row of rows) {
      try {
        const parsedState = JSON.parse(row.body_json)
        JSON.parse(row.meta_json)
        if (Array.isArray(parsedState.messages)) invalidMessageRepresentations += 1
        const record = normalizeRecord(mapRow(row), row.updated_at)
        if (record.stateJson !== row.body_json || record.metadataJson !== row.meta_json) invalidRecords += 1
      } catch {
        invalidRecords += 1
      }
    }
    const messageRows = storage.prepare('SELECT message_json, message_digest FROM session_messages').all()
    let invalidMessageDigests = 0
    for (const row of messageRows) {
      try {
        if (jsonAndDigest(JSON.parse(row.message_json), 'message').digest !== row.message_digest) invalidMessageDigests += 1
      } catch {
        invalidMessageDigests += 1
      }
    }
    return {
      ok: structuralOk && invalidRecords === 0 && invalidMessageDigests === 0 && invalidMessageRepresentations === 0,
      count: rows.length,
      digest: verificationDigest(digestRows(storage)),
      ...counts,
      invalidRecords,
      invalidMessageDigests,
      invalidMessageRepresentations,
    }
  }

  // Truncates the WAL back into the main database file after bulk writes or failed imports.
  function checkpointWal() {
    return storage.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()
  }

  return {
    sessionIdentityRows,
    sessionKeys,
    hasSession,
    exportSnapshot,
    count,
    digest,
    verifyIntegrity,
    checkpointWal,
  }
}
