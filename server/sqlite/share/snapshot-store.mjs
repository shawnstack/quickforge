import { runSharedSqliteQuickCheck } from '../database.mjs'
import {
  MAX_SHARE_TOKENS,
  invalid,
  normalizeShareRecord,
  shareSnapshotDigest,
} from './codec.mjs'
import {
  SHARE_COLUMNS,
  SHARE_SESSION_UPSERT_SQL,
  attachTokens,
  insertShareRow,
  mapShareRow,
  replaceTokens,
  tokenRowsFor,
} from './row-store.mjs'

export function createShareSnapshotStore(storage, { now }) {
  function replaceAll(inputs, { expectedCount, expectedDigest, beforeCommit } = {}) {
    if (!Array.isArray(inputs)) throw invalid('Share records must be an array')
    const records = inputs.map(normalizeShareRecord)
    const ids = new Set()
    for (const record of records) {
      if (ids.has(record.id)) throw invalid(`Duplicate share id: ${record.id}`)
      ids.add(record.id)
    }
    const timestamp = now()
    return storage.transaction((database) => {
      database.exec('DELETE FROM share_sessions; DELETE FROM share_tokens;')
      const insertSession = database.prepare(SHARE_SESSION_UPSERT_SQL)
      for (const record of records) {
        insertShareRow(database, { ...record, updatedAt: record.updatedAt || timestamp }, 1, record.createdAt || timestamp, record.updatedAt || timestamp, insertSession)
        replaceTokens(database, record.id, record.tokens)
      }
      const digestValue = shareSnapshotDigest(records)
      if (expectedCount !== undefined && records.length !== expectedCount) throw new Error('Share replace count verification failed')
      if (expectedDigest !== undefined && digestValue !== expectedDigest) throw new Error('Share replace digest verification failed')
      beforeCommit?.(database)
      return records.length
    }, { mode: 'immediate' })
  }

  function exportSnapshot() {
    return storage.transaction((database) => {
      const rows = database.prepare(`SELECT ${SHARE_COLUMNS} FROM share_sessions WHERE deleted_at IS NULL ORDER BY share_id`).all()
      const records = attachTokens(rows.map(mapShareRow), tokenRowsFor(database, rows.map((row) => row.share_id)))
      const digestValue = shareSnapshotDigest(records)
      return { records, count: records.length, digest: digestValue }
    }, { mode: 'deferred' })
  }

  function count() {
    return Number(storage.prepare('SELECT COUNT(*) AS count FROM share_sessions WHERE deleted_at IS NULL').get().count)
  }

  function digest() {
    return shareSnapshotDigest(attachTokens(
      storage.prepare(`SELECT ${SHARE_COLUMNS} FROM share_sessions WHERE deleted_at IS NULL ORDER BY share_id`).all().map(mapShareRow),
      storage.prepare('SELECT share_id, token_hash, issued_at, expires_at, auth_version FROM share_tokens ORDER BY issued_at, token_hash').all(),
    ))
  }

  function verifyIntegrity({ quickCheck = false, forceQuickCheck = false } = {}) {
    if (quickCheck) {
      runSharedSqliteQuickCheck(storage, { force: forceQuickCheck === true })
    }
    const rows = storage.prepare(`SELECT ${SHARE_COLUMNS} FROM share_sessions`).all()
    let invalidRecords = 0
    let invalidPermissions = 0
    let invalidScopes = 0
    for (const row of rows) {
      if (row.deleted_at !== null) continue
      try {
        const record = attachTokens([mapShareRow(row)], tokenRowsFor(storage, [row.share_id]))[0]
        normalizeShareRecord({ ...record, revision: undefined, deletedAt: undefined })
        if (row.permission !== 'read' && row.permission !== 'operate') invalidPermissions += 1
        if (row.scope !== 'global' && row.scope !== 'project') invalidScopes += 1
      } catch {
        invalidRecords += 1
      }
    }
    const tokenCounts = storage.prepare('SELECT share_id, COUNT(*) AS count FROM share_tokens GROUP BY share_id').all()
    const overLimitTokens = tokenCounts.filter((row) => Number(row.count) > MAX_SHARE_TOKENS).length
    const orphanTokens = Number(storage.prepare(`
      SELECT COUNT(*) AS count FROM share_tokens t
      LEFT JOIN share_sessions s ON s.share_id = t.share_id
      WHERE s.share_id IS NULL
    `).get().count)
    const tokenAuthVersionMismatch = Number(storage.prepare(`
      SELECT COUNT(*) AS count FROM share_tokens t
      JOIN share_sessions s ON s.share_id = t.share_id
      WHERE t.auth_version != s.auth_version AND s.deleted_at IS NULL
    `).get().count)
    return {
      ok: invalidRecords === 0 && invalidPermissions === 0 && invalidScopes === 0
        && overLimitTokens === 0 && orphanTokens === 0 && tokenAuthVersionMismatch === 0,
      count: Number(storage.prepare('SELECT COUNT(*) AS count FROM share_sessions WHERE deleted_at IS NULL').get().count),
      digest: digest(),
      invalidRecords,
      invalidPermissions,
      invalidScopes,
      overLimitTokens,
      orphanTokens,
      tokenAuthVersionMismatch,
    }
  }

  return {
    replaceAll,
    exportSnapshot,
    count,
    digest,
    verifyIntegrity,
  }
}
