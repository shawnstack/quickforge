import {
  KNOWN_FIELDS,
  MAX_SHARE_TOKENS,
  conflict,
  invalid,
  isPlainObject,
} from './codec.mjs'

export const SHARE_COLUMNS = `
  share_id, session_id, permission, title_snapshot, scope, project_id,
  password_hash, password_salt, password_version, auth_version, allow_cloud_usage,
  created_at, updated_at, expires_at, revoked_at, superseded_at,
  access_count, last_accessed_at, created_from_host, last_updated_from_host,
  revision, deleted_at, extra_json
`

export const SHARE_SESSION_UPSERT_SQL = `
  INSERT INTO share_sessions (${SHARE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(share_id) DO UPDATE SET
    session_id = excluded.session_id,
    permission = excluded.permission,
    title_snapshot = excluded.title_snapshot,
    scope = excluded.scope,
    project_id = excluded.project_id,
    password_hash = excluded.password_hash,
    password_salt = excluded.password_salt,
    password_version = excluded.password_version,
    auth_version = excluded.auth_version,
    allow_cloud_usage = excluded.allow_cloud_usage,
    created_at = excluded.created_at,
    updated_at = excluded.updated_at,
    expires_at = excluded.expires_at,
    revoked_at = excluded.revoked_at,
    superseded_at = excluded.superseded_at,
    access_count = excluded.access_count,
    last_accessed_at = excluded.last_accessed_at,
    created_from_host = excluded.created_from_host,
    last_updated_from_host = excluded.last_updated_from_host,
    revision = excluded.revision,
    deleted_at = excluded.deleted_at,
    extra_json = excluded.extra_json
`

export function mapShareRow(row) {
  if (!row) return null
  let extra
  try {
    extra = row.extra_json ? JSON.parse(row.extra_json) : {}
  } catch {
    extra = {}
  }
  return {
    ...(isPlainObject(extra) ? extra : {}),
    id: row.share_id,
    sessionId: row.session_id,
    permission: row.permission,
    titleSnapshot: row.title_snapshot ?? undefined,
    scope: row.scope,
    projectId: row.scope === 'project' ? row.project_id : undefined,
    passwordHash: row.password_hash ?? undefined,
    passwordSalt: row.password_salt ?? undefined,
    passwordVersion: row.password_version === null ? undefined : Number(row.password_version),
    authVersion: Number(row.auth_version),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at ?? undefined,
    revokedAt: row.revoked_at ?? undefined,
    supersededAt: row.superseded_at ?? undefined,
    accessCount: Number(row.access_count),
    lastAccessedAt: row.last_accessed_at ?? undefined,
    createdFromHost: row.created_from_host ?? undefined,
    lastUpdatedFromHost: row.last_updated_from_host ?? undefined,
    revision: Number(row.revision),
  }
}

export function tokenRowsFor(database, shareIds) {
  if (!shareIds || shareIds.length === 0) return []
  const placeholders = shareIds.map(() => '?').join(',')
  return database.prepare(`SELECT share_id, token_hash, issued_at, expires_at, auth_version
    FROM share_tokens WHERE share_id IN (${placeholders}) ORDER BY issued_at, token_hash`).all(...shareIds)
}

export function attachTokens(records, tokenRows) {
  const groups = new Map()
  for (const row of tokenRows) {
    if (!groups.has(row.share_id)) groups.set(row.share_id, [])
    groups.get(row.share_id).push(row)
  }
  return records.map((record) => ({
    ...record,
    tokens: (groups.get(record.id) || []).map((row) => ({
      tokenHash: row.token_hash,
      issuedAt: row.issued_at ?? undefined,
      expiresAt: row.expires_at ?? undefined,
      authVersion: Number(row.auth_version),
    })),
  }))
}

// Optional statement lets bulk replaceAll reuse one precompiled upsert.
export function insertShareRow(database, record, revision, createdAt, updatedAt, statement = null) {
  const extra = {}
  for (const [key, value] of Object.entries(record)) {
    if (!KNOWN_FIELDS.has(key) && !['revision', 'deletedAt'].includes(key)) extra[key] = value
  }
  const values = [
    record.id, record.sessionId, record.permission,
    record.titleSnapshot ?? null, record.scope, record.projectId ?? null,
    record.passwordHash ?? null, record.passwordSalt ?? null, record.passwordVersion ?? null,
    record.authVersion, 0,
    createdAt, updatedAt,
    record.expiresAt ?? null, record.revokedAt ?? null, record.supersededAt ?? null,
    record.accessCount || 0, record.lastAccessedAt ?? null,
    record.createdFromHost ?? null, record.lastUpdatedFromHost ?? null,
    revision, record.deletedAt ?? null, JSON.stringify(extra),
  ]
  const insert = statement ?? database.prepare(SHARE_SESSION_UPSERT_SQL)
  insert.run(...values)
}

export function replaceTokens(database, shareId, tokens) {
  database.prepare('DELETE FROM share_tokens WHERE share_id = ?').run(shareId)
  const insert = database.prepare('INSERT INTO share_tokens (share_id, token_hash, issued_at, expires_at, auth_version) VALUES (?, ?, ?, ?, ?)')
  for (const token of (tokens || []).slice(-MAX_SHARE_TOKENS)) {
    insert.run(shareId, token.tokenHash, token.issuedAt || new Date(0).toISOString(), token.expiresAt ?? null, token.authVersion)
  }
}

export function currentRow(database, shareId) {
  return database.prepare(`SELECT ${SHARE_COLUMNS} FROM share_sessions WHERE share_id = ?`).get(shareId)
}

export function actualRevision(database, shareId) {
  const row = currentRow(database, shareId)
  if (row) return { revision: Number(row.revision), active: row.deleted_at === null, row }
  return { revision: 0, active: false, row: null }
}

export function assertCas(database, shareId, expectedRevision) {
  if (expectedRevision === undefined || expectedRevision === null) return
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) throw invalid('expectedRevision must be a non-negative integer')
  const current = actualRevision(database, shareId)
  if (current.revision !== expectedRevision) throw conflict(shareId, expectedRevision, current.revision)
}
