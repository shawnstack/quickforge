import { getSqliteStorage, runSharedSqliteQuickCheck } from './database.mjs'
import { createRandomToken, sha256Base64Url } from '../utils/password-auth.mjs'
import {
  attachTokens,
  conflict,
  DEFAULT_SESSION_TTL_HOURS,
  extractExtraConfigFields,
  invalid,
  isPlainObject,
  LAN_TOKEN_MAX_COUNT,
  lanAccessConfigDigest,
  lanAccessTokenId,
  mapConfigRow,
  normalizeLanAccessAddress,
  normalizeLanAccessConfig,
  normalizeLanAccessText,
  normalizeSessionTtlHours,
  notEnabled,
  notFound,
  verifyLanAccessTokenRecord,
} from './lan-access-codec.mjs'

export {
  DEFAULT_SESSION_TTL_HOURS,
  LAN_TOKEN_MAX_COUNT,
  lanAccessConfigDigest,
  lanAccessTokenId,
  normalizeLanAccessAddress,
  normalizeLanAccessConfig,
  normalizeLanAccessText,
  normalizeSessionTtlHours,
  verifyLanAccessTokenRecord,
}

const CONFIG_COLUMNS = `
  singleton, enabled, password_hash, password_salt, password_version, auth_version,
  session_ttl_hours, updated_at, revision, extra_json
`

const TOKEN_COLUMNS = `
  token_id, seq, token_hash, issued_at, expires_at, auth_version, remote_address, user_agent
`

function tokenRowsFor(database) {
  return database.prepare(`SELECT ${TOKEN_COLUMNS} FROM lan_access_tokens ORDER BY seq, token_id`).all()
}

function insertConfigRow(database, record, revision, updatedAt) {
  const extra = extractExtraConfigFields(record)
  database.prepare(`
    INSERT INTO lan_access_state (${CONFIG_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(singleton) DO UPDATE SET
      enabled = excluded.enabled,
      password_hash = excluded.password_hash,
      password_salt = excluded.password_salt,
      password_version = excluded.password_version,
      auth_version = excluded.auth_version,
      session_ttl_hours = excluded.session_ttl_hours,
      updated_at = excluded.updated_at,
      revision = excluded.revision,
      extra_json = excluded.extra_json
  `).run(
    1, record.enabled === true ? 1 : 0,
    record.passwordHash ?? null, record.passwordSalt ?? null, record.passwordVersion ?? null,
    record.authVersion, record.sessionTtlHours, updatedAt,
    revision, JSON.stringify(extra),
  )
}

function insertTokenRow(database, token, seq) {
  database.prepare(`
    INSERT INTO lan_access_tokens (${TOKEN_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    token.id, seq, token.tokenHash, token.issuedAt, token.expiresAt ?? null,
    token.authVersion, token.remoteAddress ?? null, token.userAgent ?? null,
  )
}

function replaceTokens(database, tokens) {
  database.prepare('DELETE FROM lan_access_tokens').run()
  const insert = database.prepare(`INSERT INTO lan_access_tokens (${TOKEN_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
  ;(Array.isArray(tokens) ? tokens : []).slice(-LAN_TOKEN_MAX_COUNT).forEach((token, index) => {
    insert.run(token.id, index, token.tokenHash, token.issuedAt, token.expiresAt ?? null, token.authVersion, token.remoteAddress ?? null, token.userAgent ?? null)
  })
}

function currentConfigRow(database) {
  return database.prepare(`SELECT ${CONFIG_COLUMNS} FROM lan_access_state WHERE singleton = 1`).get()
}

function actualRevision(database) {
  const row = currentConfigRow(database)
  return row ? { revision: Number(row.revision), exists: true, row } : { revision: 0, exists: false, row: null }
}

function assertCas(database, expectedRevision) {
  if (expectedRevision === undefined || expectedRevision === null) return
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) throw invalid('expectedRevision must be a non-negative integer')
  const current = actualRevision(database)
  if (current.revision !== expectedRevision) throw conflict(expectedRevision, current.revision)
}

function tokenNotExpiredWhere(cutoffIso) {
  return `(expires_at IS NULL OR expires_at > '${String(cutoffIso).replace(/'/g, "''")}')`
}

export function createLanAccessRepository(storageHandle, { now = () => new Date().toISOString() } = {}) {
  const storage = storageHandle ?? getSqliteStorage()
  if (!storage || typeof storage.prepare !== 'function' || typeof storage.transaction !== 'function') {
    throw new TypeError('LAN access repository requires a SQLite storage handle')
  }

  function getConfig() {
    const row = currentConfigRow(storage)
    if (!row) return null
    const config = mapConfigRow(row)
    return attachTokens(config, tokenRowsFor(storage))
  }

  function updateSettings(changes, { expectedRevision = null } = {}) {
    if (!isPlainObject(changes)) throw invalid('LAN access settings must be an object')
    const timestamp = now()
    const passwordProvided = Object.prototype.hasOwnProperty.call(changes, 'passwordHash')
      || Object.prototype.hasOwnProperty.call(changes, 'passwordSalt')
      || Object.prototype.hasOwnProperty.call(changes, 'passwordVersion')
    const enabledProvided = Object.prototype.hasOwnProperty.call(changes, 'enabled')
    return storage.transaction((database) => {
      const current = actualRevision(database)
      assertCas(database, expectedRevision)
      const existing = current.exists ? attachTokens(mapConfigRow(current.row), tokenRowsFor(database)) : null
      const nextEnabled = enabledProvided ? Boolean(changes.enabled) : (existing ? existing.enabled : false)
      if (nextEnabled && !passwordProvided && !(existing && existing.passwordHash)) {
        const error = new Error('LAN access password is required before enabling full LAN access.')
        error.statusCode = 400
        throw error
      }
      const authChanged = passwordProvided || Boolean(existing && existing.enabled) !== nextEnabled
      const passwordInfo = passwordProvided
        ? {
            passwordHash: typeof changes.passwordHash === 'string' && changes.passwordHash.trim() ? changes.passwordHash : undefined,
            passwordSalt: typeof changes.passwordSalt === 'string' && changes.passwordSalt.trim() ? changes.passwordSalt : undefined,
            passwordVersion: changes.passwordVersion,
          }
        : {}
      const merged = {
        ...(existing || {}),
        ...passwordInfo,
        enabled: nextEnabled,
        authVersion: authChanged ? (existing?.authVersion || 1) + 1 : (existing?.authVersion || 1),
        sessionTtlHours: changes.sessionTtlHours === undefined
          ? (existing?.sessionTtlHours ?? DEFAULT_SESSION_TTL_HOURS)
          : normalizeSessionTtlHours(changes.sessionTtlHours),
        updatedAt: timestamp,
        tokens: authChanged ? [] : (existing ? existing.tokens : []),
      }
      const normalized = normalizeLanAccessConfig(merged, { now })
      const nextRevision = (current.revision || 0) + 1
      insertConfigRow(database, normalized, nextRevision, timestamp)
      replaceTokens(database, normalized.tokens)
      return { config: { ...normalized, revision: nextRevision }, revision: nextRevision }
    }, { mode: 'immediate' })
  }

  function issueToken({ remoteAddress, userAgent, expectedRevision = null } = {}) {
    const timestamp = now()
    const secret = createRandomToken(32)
    const tokenHash = sha256Base64Url(secret)
    return storage.transaction((database) => {
      const row = currentConfigRow(database)
      if (!row) throw notEnabled()
      assertCas(database, expectedRevision)
      const existing = mapConfigRow(row)
      if (!existing.enabled || !existing.passwordHash) throw notEnabled()
      const ttlMs = existing.sessionTtlHours * 60 * 60 * 1000
      const expiresAt = new Date(Date.parse(timestamp) + ttlMs).toISOString()
      const tokenRecord = {
        id: createRandomToken(18),
        tokenHash,
        issuedAt: timestamp,
        expiresAt,
        authVersion: existing.authVersion,
        remoteAddress: normalizeLanAccessAddress(remoteAddress),
        userAgent: normalizeLanAccessText(userAgent, 300),
      }
      database.prepare(`DELETE FROM lan_access_tokens WHERE expires_at IS NOT NULL AND expires_at <= ?`)
        .run(new Date(Date.now()).toISOString())
      const nextSeq = Number(database.prepare('SELECT COALESCE(MAX(seq), -1) AS seq FROM lan_access_tokens').get().seq) + 1
      insertTokenRow(database, tokenRecord, nextSeq)
      database.prepare(`DELETE FROM lan_access_tokens WHERE token_id NOT IN (
        SELECT token_id FROM lan_access_tokens ORDER BY seq DESC, token_id DESC LIMIT ?)`).run(LAN_TOKEN_MAX_COUNT)
      const merged = { ...existing, updatedAt: timestamp, tokens: attachTokens(existing, tokenRowsFor(database)).tokens }
      const nextRevision = Number(row.revision) + 1
      insertConfigRow(database, { ...merged, revision: undefined }, nextRevision, timestamp)
      return {
        token: `${existing.authVersion}.${secret}`,
        expiresAt,
        maxAge: Math.floor(ttlMs / 1000),
        config: { ...merged, revision: nextRevision },
        revision: nextRevision,
      }
    }, { mode: 'immediate' })
  }

  function revokeTokenById(tokenId) {
    const normalizedId = normalizeLanAccessText(tokenId, 128)
    if (!normalizedId) {
      const error = new Error('LAN access session id is required.')
      error.statusCode = 400
      throw error
    }
    const timestamp = now()
    return storage.transaction((database) => {
      const row = currentConfigRow(database)
      if (!row) throw notFound()
      const existing = mapConfigRow(row)
      const removed = Number(database.prepare('DELETE FROM lan_access_tokens WHERE token_id = ?').run(normalizedId).changes)
      if (removed === 0) throw notFound()
      const merged = { ...existing, updatedAt: timestamp, tokens: attachTokens(existing, tokenRowsFor(database)).tokens }
      const nextRevision = Number(row.revision) + 1
      insertConfigRow(database, { ...merged, revision: undefined }, nextRevision, timestamp)
      return { config: { ...merged, revision: nextRevision }, revision: nextRevision }
    }, { mode: 'immediate' })
  }

  function revokeToken(token) {
    if (!token || typeof token !== 'string') return false
    const [versionText, secret] = token.split('.')
    if (!secret) return false
    const actualHash = sha256Base64Url(secret)
    const timestamp = now()
    return storage.transaction((database) => {
      const row = currentConfigRow(database)
      if (!row) return false
      const existing = mapConfigRow(row)
      if (Number(versionText) !== (existing.authVersion || 1)) return false
      const removed = Number(database.prepare('DELETE FROM lan_access_tokens WHERE token_hash = ?').run(actualHash).changes)
      if (removed === 0) return false
      const merged = { ...existing, updatedAt: timestamp, tokens: attachTokens(existing, tokenRowsFor(database)).tokens }
      const nextRevision = Number(row.revision) + 1
      insertConfigRow(database, { ...merged, revision: undefined }, nextRevision, timestamp)
      return true
    }, { mode: 'immediate' })
  }

  function revokeAll({ expectedRevision = null } = {}) {
    const timestamp = now()
    return storage.transaction((database) => {
      const row = currentConfigRow(database)
      if (!row) throw notFound()
      assertCas(database, expectedRevision)
      const existing = mapConfigRow(row)
      const merged = {
        ...existing,
        authVersion: existing.authVersion + 1,
        tokens: [],
        updatedAt: timestamp,
      }
      database.prepare('DELETE FROM lan_access_tokens').run()
      const nextRevision = Number(row.revision) + 1
      insertConfigRow(database, { ...merged, revision: undefined }, nextRevision, timestamp)
      return { config: { ...merged, revision: nextRevision }, revision: nextRevision }
    }, { mode: 'immediate' })
  }

  function replaceAll(inputConfig, { expectedCount, expectedDigest, beforeCommit } = {}) {
    const record = normalizeLanAccessConfig(inputConfig, { now })
    const count = record.tokens.length
    const digest = lanAccessConfigDigest(record)
    if (expectedCount !== undefined && count !== expectedCount) throw new Error('LAN access replace token count verification failed')
    if (expectedDigest !== undefined && digest !== expectedDigest) throw new Error('LAN access replace digest verification failed')
    const timestamp = record.updatedAt || now()
    return storage.transaction((database) => {
      database.exec('DELETE FROM lan_access_state; DELETE FROM lan_access_tokens;')
      insertConfigRow(database, record, 1, timestamp)
      replaceTokens(database, record.tokens)
      beforeCommit?.(database)
      return count
    }, { mode: 'immediate' })
  }

  function exportSnapshot() {
    return storage.transaction((database) => {
      const row = currentConfigRow(database)
      if (!row) return { config: null, tokenCount: 0, digest: '' }
      const config = attachTokens(mapConfigRow(row), tokenRowsFor(database))
      return { config, tokenCount: config.tokens.length, digest: lanAccessConfigDigest(config) }
    }, { mode: 'deferred' })
  }

  function count() {
    const cutoff = new Date(Date.now()).toISOString()
    return Number(storage.prepare(`SELECT COUNT(*) AS count FROM lan_access_tokens WHERE ${tokenNotExpiredWhere(cutoff)}`).get().count)
  }

  function digest() {
    return exportSnapshot().digest
  }

  function verifyIntegrity({ quickCheck = false, forceQuickCheck = false } = {}) {
    if (quickCheck) {
      runSharedSqliteQuickCheck(storage, { force: forceQuickCheck === true })
    }
    const row = currentConfigRow(storage)
    let invalidRecords = 0
    let invalidPasswordPairs = 0
    let missingConfig = 0
    if (!row) {
      missingConfig = 1
    } else {
      try {
        const config = attachTokens(mapConfigRow(row), tokenRowsFor(storage))
        normalizeLanAccessConfig({ ...config, revision: undefined }, { now })
        if (Boolean(config.passwordHash) !== Boolean(config.passwordSalt)) invalidPasswordPairs += 1
        if (config.enabled === true && !config.passwordHash) invalidPasswordPairs += 1
      } catch {
        invalidRecords += 1
      }
    }
    const totalTokens = Number(storage.prepare('SELECT COUNT(*) AS count FROM lan_access_tokens').get().count)
    const overLimitTokens = totalTokens > LAN_TOKEN_MAX_COUNT ? 1 : 0
    const orphanTokens = !row ? totalTokens : 0
    const tokenAuthVersionMismatch = row
      ? Number(storage.prepare('SELECT COUNT(*) AS count FROM lan_access_tokens WHERE auth_version != ?').get(Number(row.auth_version)).count)
      : 0
    return {
      ok: invalidRecords === 0 && invalidPasswordPairs === 0 && missingConfig === 0
        && overLimitTokens === 0 && orphanTokens === 0 && tokenAuthVersionMismatch === 0,
      count: count(),
      digest: row ? digest() : '',
      invalidRecords,
      invalidPasswordPairs,
      missingConfig,
      overLimitTokens,
      orphanTokens,
      tokenAuthVersionMismatch,
    }
  }

  return Object.freeze({
    getConfig,
    updateSettings,
    issueToken,
    verifyToken(token) {
      return verifyLanAccessTokenRecord(getConfig(), token)
    },
    revokeTokenById,
    revokeToken,
    revokeAll,
    replaceAll,
    exportSnapshot,
    verifyIntegrity,
    count,
    digest,
  })
}
