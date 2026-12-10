import { createHash, randomBytes } from 'node:crypto'
import {
  MAX_SHARE_TOKENS,
  SHARE_ID_PREFIX,
  assertSafeShareId,
  invalid,
  isPlainObject,
  nonEmptyString,
  normalizeShareRecord,
  notActive,
  notFound,
  optionalTimestamp,
  verifyShareToken,
} from './codec.mjs'
import {
  SHARE_COLUMNS,
  assertCas,
  attachTokens,
  currentRow,
  insertShareRow,
  mapShareRow,
  replaceTokens,
  tokenRowsFor,
} from './row-store.mjs'

export function createShareRecordStore(storage, { now }) {
  function get(shareId) {
    assertSafeShareId(shareId)
    const row = currentRow(storage, shareId)
    if (!row || row.deleted_at !== null) return null
    const record = mapShareRow(row)
    return attachTokens([record], tokenRowsFor(storage, [shareId]))[0]
  }

  function list({ sessionId, includeRevoked = false } = {}) {
    const conditions = ['deleted_at IS NULL', 'superseded_at IS NULL']
    const params = []
    if (!includeRevoked) conditions.push('revoked_at IS NULL')
    if (sessionId) {
      nonEmptyString(sessionId, 'sessionId')
      conditions.push('session_id = ?')
      params.push(sessionId)
    }
    const rows = storage.prepare(`SELECT ${SHARE_COLUMNS} FROM share_sessions
      WHERE ${conditions.join(' AND ')} ORDER BY updated_at DESC, share_id DESC`).all(...params)
    return attachTokens(rows.map(mapShareRow), tokenRowsFor(storage, rows.map((row) => row.share_id)))
  }

  function create(input, { expectedRevision = null, beforeCommit, passwordChanged } = {}) {
    const record = normalizeShareRecord(input)
    const timestamp = now()
    const hasPasswordFields = Object.prototype.hasOwnProperty.call(input, 'passwordHash')
      || Object.prototype.hasOwnProperty.call(input, 'passwordSalt')
      || Object.prototype.hasOwnProperty.call(input, 'passwordVersion')
    const passwordProvided = passwordChanged ?? hasPasswordFields
    const tokensProvided = Object.prototype.hasOwnProperty.call(input, 'tokens')

    return storage.transaction((database) => {
      const sessionRows = database.prepare(`SELECT ${SHARE_COLUMNS} FROM share_sessions
        WHERE session_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC, share_id DESC`).all(record.sessionId)
      const current = sessionRows.find((row) => row.superseded_at === null) || sessionRows[0]
      const targetId = current ? current.share_id : (input.id ?? null)

      for (const row of sessionRows) {
        if (row.share_id === targetId) continue
        const stale = attachTokens([mapShareRow(row)], tokenRowsFor(database, [row.share_id]))[0]
        const superseded = {
          ...stale,
          supersededAt: stale.supersededAt || timestamp,
          revokedAt: stale.revokedAt || timestamp,
          updatedAt: timestamp,
          tokens: [],
          authVersion: stale.authVersion + 1,
        }
        assertCas(database, row.share_id, null)
        insertShareRow(database, superseded, Number(row.revision) + 1, stale.createdAt, timestamp)
        replaceTokens(database, row.share_id, [])
      }

      if (current) {
        assertCas(database, current.share_id, expectedRevision)
        const existing = attachTokens([mapShareRow(current)], tokenRowsFor(database, [current.share_id]))[0]
        const willHavePassword = passwordProvided ? Boolean(record.passwordHash) : Boolean(existing.passwordHash)
        if (record.permission === 'operate' && !willHavePassword) throw invalid('Editable shares require a non-empty password')
        const nextAuthVersion = passwordProvided ? (existing.authVersion || 1) + 1 : (existing.authVersion || 1)
        const nextTokens = tokensProvided
          ? record.tokens.map((token) => ({ ...token, authVersion: nextAuthVersion }))
          : (passwordProvided ? [] : existing.tokens)
        const merged = {
          ...existing,
          ...record,
          id: current.share_id,
          createdAt: existing.createdAt,
          updatedAt: timestamp,
          createdFromHost: existing.createdFromHost || record.createdFromHost,
          lastUpdatedFromHost: record.lastUpdatedFromHost || timestamp,
          authVersion: nextAuthVersion,
          tokens: nextTokens,
          supersededAt: undefined,
          revokedAt: undefined,
        }
        const nextRevision = Number(current.revision) + 1
        insertShareRow(database, merged, nextRevision, existing.createdAt, timestamp)
        replaceTokens(database, merged.id, merged.tokens)
        return { ...merged, revision: nextRevision }
      }

      let id = targetId
      while (!id || database.prepare('SELECT 1 FROM share_sessions WHERE share_id = ?').get(id)) {
        id = `${SHARE_ID_PREFIX}${randomBytes(18).toString('base64url')}`
      }
      assertCas(database, id, expectedRevision)
      if (record.permission === 'operate' && !record.passwordHash) throw invalid('Editable shares require a non-empty password')
      const created = { ...record, id, updatedAt: timestamp, tokens: record.tokens }
      insertShareRow(database, created, 1, created.createdAt || timestamp, timestamp)
      replaceTokens(database, id, created.tokens)
      beforeCommit?.(database)
      return { ...created, revision: 1 }
    }, { mode: 'immediate' })
  }

  function update(shareId, changes, { expectedRevision = null } = {}) {
    assertSafeShareId(shareId)
    if (!isPlainObject(changes)) throw invalid('Share update changes must be an object')
    const timestamp = now()
    return storage.transaction((database) => {
      const row = currentRow(database, shareId)
      if (!row || row.deleted_at !== null) throw notFound(shareId)
      assertCas(database, shareId, expectedRevision)
      const existing = attachTokens([mapShareRow(row)], tokenRowsFor(database, [shareId]))[0]
      if (existing.supersededAt) {
        const error = new Error('Superseded shares cannot be updated')
        error.statusCode = 409
        error.errorCode = 'SHARE_NOT_ACTIVE'
        throw error
      }
      if (existing.revokedAt) throw notActive(shareId, 'revoked')
      if (existing.expiresAt && Date.parse(existing.expiresAt) <= Date.now()) throw notActive(shareId, 'expired')

      const passwordProvided = Object.prototype.hasOwnProperty.call(changes, 'passwordHash')
        || Object.prototype.hasOwnProperty.call(changes, 'passwordSalt')
        || Object.prototype.hasOwnProperty.call(changes, 'passwordVersion')
      const nextPermission = changes.permission === undefined ? existing.permission : changes.permission
      if (nextPermission !== 'read' && nextPermission !== 'operate') throw invalid('Invalid share permission')
      const willHavePassword = passwordProvided ? Boolean(changes.passwordHash) : Boolean(existing.passwordHash)
      if (nextPermission === 'operate' && !willHavePassword) throw invalid('Editable shares require a non-empty password')
      const nextScope = changes.scope === undefined ? existing.scope : changes.scope
      if (nextScope !== 'global' && nextScope !== 'project') throw invalid('Invalid share scope')
      if (nextScope === 'project' && !(changes.projectId || existing.projectId)) throw invalid('Project shares require a project id')
      if (nextScope === 'global' && changes.projectId) throw invalid('Global shares cannot have a projectId')

      const merged = {
        ...existing,
        permission: nextPermission,
        titleSnapshot: changes.titleSnapshot === undefined ? existing.titleSnapshot : changes.titleSnapshot,
        scope: nextScope,
        projectId: nextScope === 'project' ? (changes.projectId ?? existing.projectId) : undefined,
        expiresAt: changes.expiresAt === undefined ? existing.expiresAt : optionalTimestamp(changes.expiresAt, 'expiresAt'),
        lastUpdatedFromHost: changes.lastUpdatedFromHost === undefined ? existing.lastUpdatedFromHost : changes.lastUpdatedFromHost,
        updatedAt: timestamp,
        authVersion: passwordProvided ? (existing.authVersion || 1) + 1 : existing.authVersion,
        tokens: passwordProvided ? [] : existing.tokens,
      }
      if (passwordProvided) {
        merged.passwordHash = changes.passwordHash === undefined ? undefined : (typeof changes.passwordHash === 'string' && changes.passwordHash.trim() ? changes.passwordHash : undefined)
        merged.passwordSalt = changes.passwordSalt === undefined ? undefined : (typeof changes.passwordSalt === 'string' && changes.passwordSalt.trim() ? changes.passwordSalt : undefined)
        merged.passwordVersion = changes.passwordVersion === undefined ? undefined : changes.passwordVersion
        if (merged.passwordHash && !merged.passwordSalt) throw invalid('Share password hash requires a password salt')
      }
      const nextRevision = Number(row.revision) + 1
      insertShareRow(database, merged, nextRevision, existing.createdAt, timestamp)
      replaceTokens(database, shareId, merged.tokens)
      return { ...merged, revision: nextRevision }
    }, { mode: 'immediate' })
  }

  function revoke(shareId, { expectedRevision = null } = {}) {
    assertSafeShareId(shareId)
    const timestamp = now()
    return storage.transaction((database) => {
      const row = currentRow(database, shareId)
      if (!row || row.deleted_at !== null) throw notFound(shareId)
      assertCas(database, shareId, expectedRevision)
      const existing = mapShareRow(row)
      const merged = {
        ...existing,
        revokedAt: existing.revokedAt || timestamp,
        updatedAt: timestamp,
        authVersion: existing.authVersion + 1,
        tokens: [],
      }
      const nextRevision = Number(row.revision) + 1
      insertShareRow(database, merged, nextRevision, existing.createdAt, timestamp)
      replaceTokens(database, shareId, [])
      return { ...merged, revision: nextRevision }
    }, { mode: 'immediate' })
  }

  function restore(shareId, { expiresAt, expectedRevision = null } = {}) {
    assertSafeShareId(shareId)
    const timestamp = now()
    if (expiresAt !== undefined && expiresAt !== null) optionalTimestamp(expiresAt, 'expiresAt')
    return storage.transaction((database) => {
      const row = currentRow(database, shareId)
      if (!row || row.deleted_at !== null) throw notFound(shareId)
      assertCas(database, shareId, expectedRevision)
      const existing = attachTokens([mapShareRow(row)], tokenRowsFor(database, [shareId]))[0]
      if (existing.supersededAt) {
        const error = new Error('Superseded shares cannot be restored')
        error.statusCode = 409
        error.errorCode = 'SHARE_NOT_ACTIVE'
        throw error
      }
      const merged = {
        ...existing,
        revokedAt: undefined,
        expiresAt: expiresAt === undefined || expiresAt === null ? undefined : expiresAt,
        updatedAt: timestamp,
        authVersion: existing.authVersion + 1,
        tokens: [],
      }
      const nextRevision = Number(row.revision) + 1
      insertShareRow(database, merged, nextRevision, existing.createdAt, timestamp)
      replaceTokens(database, shareId, [])
      return { ...merged, revision: nextRevision }
    }, { mode: 'immediate' })
  }

  function deleteShare(shareId, { expectedRevision = null } = {}) {
    assertSafeShareId(shareId)
    const timestamp = now()
    return storage.transaction((database) => {
      const row = currentRow(database, shareId)
      if (!row || row.deleted_at !== null) throw notFound(shareId)
      assertCas(database, shareId, expectedRevision)
      const nextRevision = Number(row.revision) + 1
      database.prepare('UPDATE share_sessions SET deleted_at = ?, updated_at = ?, revision = ? WHERE share_id = ?')
        .run(timestamp, timestamp, nextRevision, shareId)
      database.prepare('DELETE FROM share_tokens WHERE share_id = ?').run(shareId)
      return true
    }, { mode: 'immediate' })
  }

  function pruneTokens(shareId, { expectedRevision = null } = {}) {
    assertSafeShareId(shareId)
    const timestamp = now()
    return storage.transaction((database) => {
      const row = currentRow(database, shareId)
      if (!row || row.deleted_at !== null) return 0
      assertCas(database, shareId, expectedRevision)
      const removed = Number(database.prepare('DELETE FROM share_tokens WHERE share_id = ? AND expires_at IS NOT NULL AND expires_at <= ?')
        .run(shareId, timestamp).changes)
      if (removed === 0) return 0
      const existing = mapShareRow(row)
      const merged = {
        ...existing,
        updatedAt: timestamp,
        tokens: attachTokens([existing], tokenRowsFor(database, [shareId]))[0].tokens,
      }
      const nextRevision = Number(row.revision) + 1
      insertShareRow(database, merged, nextRevision, existing.createdAt, timestamp)
      return removed
    }, { mode: 'immediate' })
  }

  function issueToken(shareId, { expectedRevision = null } = {}) {
    assertSafeShareId(shareId)
    const timestamp = now()
    const secret = randomBytes(32).toString('base64url')
    const token = `${shareId}.${secret}`
    const tokenHash = createHash('sha256').update(secret).digest('base64url')
    const expiresAt = new Date(Date.parse(timestamp) + 7 * 24 * 60 * 60 * 1000).toISOString()
    return storage.transaction((database) => {
      const row = currentRow(database, shareId)
      if (!row || row.deleted_at !== null) throw notFound(shareId)
      assertCas(database, shareId, expectedRevision)
      const existing = attachTokens([mapShareRow(row)], tokenRowsFor(database, [shareId]))[0]
      if (existing.supersededAt) throw notActive(shareId, 'superseded')
      if (existing.revokedAt) throw notActive(shareId, 'revoked')
      if (existing.expiresAt && Date.parse(existing.expiresAt) <= Date.now()) throw notActive(shareId, 'expired')
      const tokenAuthVersion = existing.authVersion || 1
      const activeTokens = attachTokens([existing], tokenRowsFor(database, [shareId]))[0].tokens
        .filter((entry) => !entry.expiresAt || Date.parse(entry.expiresAt) > Date.now())
      activeTokens.push({ tokenHash, issuedAt: timestamp, expiresAt, authVersion: tokenAuthVersion })
      const kept = activeTokens.slice(-MAX_SHARE_TOKENS)
      const merged = {
        ...existing,
        updatedAt: timestamp,
        accessCount: existing.accessCount + 1,
        lastAccessedAt: timestamp,
        tokens: kept,
      }
      const nextRevision = Number(row.revision) + 1
      insertShareRow(database, merged, nextRevision, existing.createdAt, timestamp)
      replaceTokens(database, shareId, kept)
      return { token, share: { ...merged, revision: nextRevision } }
    }, { mode: 'immediate' })
  }

  return {
    get,
    list,
    create,
    update,
    revoke,
    restore,
    deleteShare,
    pruneTokens,
    issueToken,
    verifyToken: verifyShareToken,
  }
}
