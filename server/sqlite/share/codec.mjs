import { createHash } from 'node:crypto'

export const MAX_SHARE_TOKENS = 50
export const SHARE_ID_PREFIX = 'qfs_'
export const SHARE_ID_PATTERN = /^qfs_[A-Za-z0-9_-]{16,80}$/

export const KNOWN_FIELDS = new Set([
  'id', 'sessionId', 'permission', 'titleSnapshot', 'scope', 'projectId',
  'passwordHash', 'passwordSalt', 'passwordVersion', 'authVersion',
  'createdAt', 'updatedAt', 'expiresAt', 'revokedAt',
  'supersededAt', 'accessCount', 'lastAccessedAt', 'createdFromHost',
  'lastUpdatedFromHost', 'tokens', 'tokenHash', 'tokenIssuedAt', 'tokenExpiresAt',
])

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (!isPlainObject(value)) return value
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => [key, canonicalize(value[key])]),
  )
}

export function invalid(message) {
  const error = new Error(message)
  error.statusCode = 400
  error.errorCode = 'SHARE_INVALID_INPUT'
  return error
}

export function notFound(shareId) {
  const error = new Error(`Share not found: ${shareId}`)
  error.statusCode = 404
  error.errorCode = 'SHARE_NOT_FOUND'
  return error
}

export function conflict(shareId, expectedRevision, actualRevision) {
  const error = new Error(`Share state conflict for ${shareId}`)
  error.statusCode = 409
  error.errorCode = 'SHARE_STATE_CONFLICT'
  error.expectedRevision = expectedRevision
  error.actualRevision = actualRevision
  return error
}

export function notActive(shareId, reason) {
  const error = new Error(`Share ${shareId} is ${reason}`)
  error.statusCode = 410
  error.errorCode = 'SHARE_NOT_ACTIVE'
  error.reason = reason
  return error
}

export function optionalTimestamp(value, field) {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw invalid(`Invalid ${field}`)
  return value
}

export function nonEmptyString(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw invalid(`${field} is required`)
  return value
}

export function assertSafeShareId(shareId) {
  return nonEmptyString(shareId, 'shareId')
}

// Normalize one JSON-shape share record into the canonical repository record
// so repository writes and snapshot validation enforce identical constraints.
export function normalizeShareRecord(input) {
  if (!isPlainObject(input)) throw invalid('Share record must be an object')
  const id = input.id
  if (typeof id !== 'string' || !SHARE_ID_PATTERN.test(id)) throw invalid('Invalid share id')
  if (input.sessionId !== undefined && typeof input.sessionId !== 'string') throw invalid('sessionId must be a string')

  const sessionId = nonEmptyString(input.sessionId, 'sessionId')
  const permission = input.permission
  if (permission !== 'read' && permission !== 'operate') throw invalid('Invalid share permission')

  const scope = input.scope === 'project' ? 'project' : 'global'
  let projectId
  if (scope === 'project') {
    projectId = nonEmptyString(input.projectId, 'projectId')
  } else if (input.projectId !== undefined && input.projectId !== null && input.projectId !== '') {
    throw invalid('Global shares cannot have a projectId')
  }

  const passwordHash = typeof input.passwordHash === 'string' && input.passwordHash.trim() ? input.passwordHash : undefined
  const passwordSalt = typeof input.passwordSalt === 'string' && input.passwordSalt.trim() ? input.passwordSalt : undefined
  const passwordVersion = input.passwordVersion === undefined ? undefined : input.passwordVersion
  if (passwordHash && !passwordSalt) throw invalid('Share password hash requires a password salt')
  if (!passwordHash && passwordSalt) throw invalid('Share password salt requires a password hash')
  if (passwordVersion !== undefined && (!Number.isInteger(passwordVersion) || passwordVersion < 1)) throw invalid('Share passwordVersion must be a positive integer')

  const authVersion = input.authVersion === undefined ? 1 : input.authVersion
  if (!Number.isInteger(authVersion) || authVersion < 0) throw invalid('Share authVersion must be a non-negative integer')

  const accessCount = input.accessCount === undefined ? 0 : input.accessCount
  if (!Number.isInteger(accessCount) || accessCount < 0) throw invalid('Share accessCount must be a non-negative integer')

  const createdAt = nonEmptyString(input.createdAt, 'createdAt')
  const updatedAt = nonEmptyString(input.updatedAt, 'updatedAt')

  let tokens
  if (input.tokens !== undefined) {
    if (!Array.isArray(input.tokens)) throw invalid('Share tokens must be an array')
    tokens = input.tokens
  } else if (typeof input.tokenHash === 'string' && input.tokenHash.trim()) {
    tokens = [{
      tokenHash: input.tokenHash,
      issuedAt: input.tokenIssuedAt,
      expiresAt: input.tokenExpiresAt,
      authVersion,
    }]
  } else {
    tokens = []
  }
  const normalizedTokens = tokens.slice(-MAX_SHARE_TOKENS).map((entry) => {
    if (!isPlainObject(entry)) throw invalid('Share token must be an object')
    const tokenHash = entry.tokenHash
    if (typeof tokenHash !== 'string' || !tokenHash.trim()) throw invalid('Share token hash is required')
    const tokenAuthVersion = entry.authVersion === undefined ? authVersion : entry.authVersion
    if (!Number.isInteger(tokenAuthVersion) || tokenAuthVersion < 1) throw invalid('Share token authVersion must be a positive integer')
    return {
      tokenHash,
      issuedAt: optionalTimestamp(entry.issuedAt, 'token issuedAt') ?? '1970-01-01T00:00:00.000Z',
      expiresAt: optionalTimestamp(entry.expiresAt, 'token expiresAt'),
      authVersion: tokenAuthVersion,
    }
  })

  const extra = {}
  for (const [key, value] of Object.entries(input)) {
    if (!KNOWN_FIELDS.has(key)) extra[key] = value
  }

  return {
    id,
    sessionId,
    permission,
    titleSnapshot: typeof input.titleSnapshot === 'string' ? input.titleSnapshot : undefined,
    scope,
    projectId,
    passwordHash,
    passwordSalt,
    passwordVersion,
    authVersion,
    createdAt,
    updatedAt,
    expiresAt: optionalTimestamp(input.expiresAt, 'expiresAt'),
    revokedAt: optionalTimestamp(input.revokedAt, 'revokedAt'),
    supersededAt: optionalTimestamp(input.supersededAt, 'supersededAt'),
    accessCount,
    lastAccessedAt: optionalTimestamp(input.lastAccessedAt, 'lastAccessedAt'),
    createdFromHost: typeof input.createdFromHost === 'string' ? input.createdFromHost : undefined,
    lastUpdatedFromHost: typeof input.lastUpdatedFromHost === 'string' ? input.lastUpdatedFromHost : undefined,
    tokens: normalizedTokens,
    ...extra,
  }
}

function sortedTokens(tokens) {
  return (Array.isArray(tokens) ? tokens : []).slice().sort((left, right) =>
    String(left.issuedAt || '').localeCompare(String(right.issuedAt || ''))
    || String(left.tokenHash).localeCompare(String(right.tokenHash)))
}

// Compute a canonical SHA-256 digest for one share record excluding repository-internal revision/deletedAt.
export function shareRecordDigest(record) {
  if (!record) return ''
  const content = {
    id: record.id,
    sessionId: record.sessionId,
    permission: record.permission,
    titleSnapshot: record.titleSnapshot,
    scope: record.scope,
    projectId: record.projectId,
    passwordHash: record.passwordHash,
    passwordSalt: record.passwordSalt,
    passwordVersion: record.passwordVersion,
    authVersion: record.authVersion,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    expiresAt: record.expiresAt,
    revokedAt: record.revokedAt,
    supersededAt: record.supersededAt,
    accessCount: record.accessCount || 0,
    lastAccessedAt: record.lastAccessedAt,
    createdFromHost: record.createdFromHost,
    lastUpdatedFromHost: record.lastUpdatedFromHost,
    tokens: sortedTokens(record.tokens).map((token) => ({
      tokenHash: token.tokenHash,
      issuedAt: token.issuedAt,
      expiresAt: token.expiresAt,
      authVersion: token.authVersion,
    })),
  }
  for (const [key, value] of Object.entries(record)) {
    if (!Object.prototype.hasOwnProperty.call(content, key) && !['revision', 'deletedAt'].includes(key)) content[key] = value
  }
  return createHash('sha256').update(JSON.stringify(canonicalize(content))).digest('hex')
}

// Compute a deterministic snapshot digest over sorted `shareId\0recordDigest` lines.
export function shareSnapshotDigest(records) {
  const values = (Array.isArray(records) ? records : [])
    .map((record) => `${record.id}\0${shareRecordDigest(record)}`)
    .sort()
  return createHash('sha256').update(values.join('\n')).digest('hex')
}

// Constant-time comparison of two base64url-encoded SHA-256 hashes.
export function safeHashEqual(expectedHash, actualHash) {
  if (!expectedHash || !actualHash) return false
  const expected = Buffer.from(expectedHash, 'base64url')
  const actual = Buffer.from(actualHash, 'base64url')
  if (expected.length !== actual.length) return false
  let difference = 0
  for (let index = 0; index < expected.length; index += 1) difference |= expected[index] ^ actual[index]
  return difference === 0
}

// Verify a bearer share token against the share record's active, current-authVersion token hashes.
export function verifyShareToken(record, token) {
  if (!record || typeof token !== 'string') return false
  const separator = token.indexOf('.')
  if (separator <= 0) return false
  const tokenShareId = token.slice(0, separator)
  const secret = token.slice(separator + 1)
  if (tokenShareId !== record.id || !secret) return false
  const actualHash = createHash('sha256').update(secret).digest('base64url')
  const authVersion = record.authVersion || 1
  const nowMs = Date.now()
  const tokenRecords = (Array.isArray(record.tokens) ? record.tokens : [])
    .filter((entry) => entry && typeof entry.tokenHash === 'string'
      && (!entry.expiresAt || Date.parse(entry.expiresAt) > nowMs))
  return tokenRecords.some((entry) => (entry.authVersion || 1) === authVersion && safeHashEqual(entry.tokenHash, actualHash))
}
