import { createHash } from 'node:crypto'
import { safeHashEqual, sha256Base64Url } from '../utils/password-auth.mjs'

export const LAN_TOKEN_MAX_COUNT = 100
export const DEFAULT_SESSION_TTL_HOURS = 12

const KNOWN_CONFIG_FIELDS = new Set([
  'enabled', 'passwordHash', 'passwordSalt', 'passwordVersion', 'authVersion',
  'sessionTtlHours', 'updatedAt', 'tokens',
])

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (!isPlainObject(value)) return value
  return Object.fromEntries(Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => [key, canonicalize(value[key])]))
}

export function invalid(message) {
  const error = new Error(message)
  error.statusCode = 400
  error.errorCode = 'LAN_ACCESS_INVALID_INPUT'
  return error
}

export function conflict(expectedRevision, actualRevision) {
  const error = new Error('LAN access state conflict')
  error.statusCode = 409
  error.errorCode = 'LAN_ACCESS_STATE_CONFLICT'
  error.expectedRevision = expectedRevision
  error.actualRevision = actualRevision
  return error
}

export function notFound() {
  const error = new Error('LAN access session not found.')
  error.statusCode = 404
  error.errorCode = 'LAN_ACCESS_NOT_FOUND'
  return error
}

export function notEnabled() {
  const error = new Error('LAN access is not enabled.')
  error.statusCode = 403
  error.errorCode = 'LAN_ACCESS_NOT_ENABLED'
  return error
}

function optionalTimestamp(value, field) {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw invalid(`Invalid ${field}`)
  return value
}

export function normalizeSessionTtlHours(value) {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return DEFAULT_SESSION_TTL_HOURS
  return Math.min(24 * 7, Math.max(1, Math.round(numeric)))
}

export function normalizeLanAccessText(value, maxLength) {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text ? text.slice(0, maxLength) : undefined
}

export function normalizeLanAccessAddress(value) {
  const address = normalizeLanAccessText(value, 128)
  return address?.startsWith('::ffff:') ? address.slice(7) : address
}

// Deterministic public id for a token record; legacy tokens without an id get a
// stable derived id from the token hash (same rule as lan-access-store).
export function lanAccessTokenId(token) {
  const id = normalizeLanAccessText(token?.id, 128)
  return id || `legacy_${sha256Base64Url(token?.tokenHash || '').slice(0, 24)}`
}

// Normalize one JSON-shape LAN access config (exactly the format written by
// lan-access-store.mjs) into the canonical repository record. Shared with the
// JSON cutover snapshot builder so both sides validate and hash identically.
// Expired tokens are pruned like `pruneTokens` on the JSON side; the <=100 cap
// keeps the newest entries by array order (`slice(-100)` semantics).
export function normalizeLanAccessConfig(input, { now = () => new Date().toISOString() } = {}) {
  if (!isPlainObject(input)) throw invalid('LAN access config must be an object')
  const enabled = Boolean(input.enabled)
  const passwordHash = typeof input.passwordHash === 'string' && input.passwordHash.trim() ? input.passwordHash : undefined
  const passwordSalt = typeof input.passwordSalt === 'string' && input.passwordSalt.trim() ? input.passwordSalt : undefined
  if (passwordHash && !passwordSalt) throw invalid('LAN access password hash requires a password salt')
  if (!passwordHash && passwordSalt) throw invalid('LAN access password salt requires a password hash')
  const passwordVersion = input.passwordVersion === undefined ? undefined : input.passwordVersion
  if (passwordVersion !== undefined && (!Number.isInteger(passwordVersion) || passwordVersion < 1)) throw invalid('LAN access passwordVersion must be a positive integer')
  const authVersion = input.authVersion === undefined ? 1 : input.authVersion
  if (!Number.isInteger(authVersion) || authVersion < 1) throw invalid('LAN access authVersion must be a positive integer')
  if (enabled && !passwordHash) throw invalid('LAN access enabled requires a password hash')
  const sessionTtlHours = normalizeSessionTtlHours(input.sessionTtlHours)
  const updatedAt = typeof input.updatedAt === 'string' && input.updatedAt.trim() ? input.updatedAt : now()

  const nowMs = Date.now()
  let tokens = []
  if (input.tokens !== undefined) {
    if (!Array.isArray(input.tokens)) throw invalid('LAN access tokens must be an array')
    tokens = input.tokens
      .filter((entry) => !entry?.expiresAt || Date.parse(entry.expiresAt) > nowMs)
      .map((entry) => normalizeLanAccessToken(entry, authVersion))
  }
  const normalizedTokens = tokens.slice(-LAN_TOKEN_MAX_COUNT)

  const extra = {}
  for (const [key, value] of Object.entries(input)) {
    if (!KNOWN_CONFIG_FIELDS.has(key)) extra[key] = value
  }

  return {
    enabled,
    passwordHash,
    passwordSalt,
    passwordVersion,
    authVersion,
    sessionTtlHours,
    updatedAt,
    tokens: normalizedTokens,
    ...extra,
  }
}

function normalizeLanAccessToken(entry, configAuthVersion) {
  if (!isPlainObject(entry)) throw invalid('LAN access token must be an object')
  const tokenHash = entry.tokenHash
  if (typeof tokenHash !== 'string' || !tokenHash.trim()) throw invalid('LAN access token hash is required')
  const tokenAuthVersion = entry.authVersion === undefined ? configAuthVersion : entry.authVersion
  if (!Number.isInteger(tokenAuthVersion) || tokenAuthVersion < 1) throw invalid('LAN access token authVersion must be a positive integer')
  return {
    id: lanAccessTokenId(entry),
    tokenHash,
    issuedAt: optionalTimestamp(entry.issuedAt, 'token issuedAt') ?? '1970-01-01T00:00:00.000Z',
    expiresAt: optionalTimestamp(entry.expiresAt, 'token expiresAt'),
    authVersion: tokenAuthVersion,
    remoteAddress: normalizeLanAccessAddress(entry.remoteAddress),
    userAgent: normalizeLanAccessText(entry.userAgent, 300),
  }
}

function sortedTokens(tokens) {
  return (Array.isArray(tokens) ? tokens : []).slice().sort((left, right) =>
    String(left.issuedAt || '').localeCompare(String(right.issuedAt || ''))
    || String(left.id || '').localeCompare(String(right.id || '')))
}

// Canonical SHA-256 digest of the full LAN access config (including tokens and
// any opaque config fields). Excludes the repository-internal `revision`.
export function lanAccessConfigDigest(config) {
  if (!config) return ''
  const content = {
    enabled: config.enabled === true,
    passwordHash: config.passwordHash,
    passwordSalt: config.passwordSalt,
    passwordVersion: config.passwordVersion,
    authVersion: config.authVersion,
    sessionTtlHours: config.sessionTtlHours,
    updatedAt: config.updatedAt,
    tokens: sortedTokens(config.tokens).map((token) => ({
      id: token.id,
      tokenHash: token.tokenHash,
      issuedAt: token.issuedAt,
      expiresAt: token.expiresAt,
      authVersion: token.authVersion,
      remoteAddress: token.remoteAddress,
      userAgent: token.userAgent,
    })),
  }
  for (const [key, value] of Object.entries(config)) {
    if (!Object.prototype.hasOwnProperty.call(content, key) && key !== 'revision') content[key] = value
  }
  return createHash('sha256').update(JSON.stringify(canonicalize(content))).digest('hex')
}

export function extractExtraConfigFields(record) {
  const extra = {}
  for (const [key, value] of Object.entries(record)) {
    if (!KNOWN_CONFIG_FIELDS.has(key) && key !== 'revision') extra[key] = value
  }
  return extra
}

export function mapConfigRow(row) {
  if (!row) return null
  let extra
  try {
    extra = row.extra_json ? JSON.parse(row.extra_json) : {}
  } catch {
    extra = {}
  }
  return {
    ...(isPlainObject(extra) ? extra : {}),
    enabled: row.enabled === 1,
    passwordHash: row.password_hash ?? undefined,
    passwordSalt: row.password_salt ?? undefined,
    passwordVersion: row.password_version === null ? undefined : Number(row.password_version),
    authVersion: Number(row.auth_version),
    sessionTtlHours: Number(row.session_ttl_hours),
    updatedAt: row.updated_at,
    revision: Number(row.revision),
  }
}

export function attachTokens(config, tokenRows) {
  if (!config) return config
  return {
    ...config,
    tokens: (Array.isArray(tokenRows) ? tokenRows : []).map((row) => ({
      id: row.token_id,
      tokenHash: row.token_hash,
      issuedAt: row.issued_at ?? undefined,
      expiresAt: row.expires_at ?? undefined,
      authVersion: Number(row.auth_version),
      remoteAddress: row.remote_address ?? undefined,
      userAgent: row.user_agent ?? undefined,
    })),
  }
}

/**
 * Exact LAN access token verification: version number must match the current
 * authVersion, the derived SHA-256 hash must match a stored token (constant
 * time) with the same authVersion that is not expired. Fails closed on any
 * mismatch, including a missing/disabled config.
 */
export function verifyLanAccessTokenRecord(config, token) {
  if (!config || !config.enabled || !config.passwordHash || !token || typeof token !== 'string') return false
  const separator = token.indexOf('.')
  if (separator <= 0) return false
  const versionText = token.slice(0, separator)
  const secret = token.slice(separator + 1)
  if (Number(versionText) !== (config.authVersion || 1) || !secret) return false
  const actualHash = sha256Base64Url(secret)
  const nowMs = Date.now()
  const tokens = (Array.isArray(config.tokens) ? config.tokens : [])
    .filter((entry) => entry && typeof entry.tokenHash === 'string'
      && (!entry.expiresAt || Date.parse(entry.expiresAt) > nowMs))
  return tokens.some((entry) => (entry.authVersion || 1) === (config.authVersion || 1) && safeHashEqual(entry.tokenHash, actualHash))
}
