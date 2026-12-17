import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export function defaultKnownHostsPath() {
  return path.join(os.homedir(), '.ssh', 'known_hosts')
}

/** Format host/port into OpenSSH known_hosts host token (`host` or `[host]:port`). */
export function formatKnownHostPattern(host, port = 22) {
  const cleanHost = String(host || '').trim().toLowerCase()
  const numericPort = Number(port) || 22
  if (numericPort !== 22) return `[${cleanHost}]:${numericPort}`
  return cleanHost
}

/** Compute SHA-256 fingerprint string in OpenSSH format (`SHA256:...`). */
export function computeHostKeyFingerprint(keyBuffer) {
  const buf = Buffer.isBuffer(keyBuffer) ? keyBuffer : Buffer.from(keyBuffer)
  const digest = createHash('sha256').update(buf).digest('base64').replace(/=+$/, '')
  return `SHA256:${digest}`
}

/** Extract SSH key type prefix (e.g. ssh-ed25519, ssh-rsa) from raw OpenSSH key blob. */
export function extractKeyTypeFromBlob(keyBuffer) {
  const buf = Buffer.isBuffer(keyBuffer) ? keyBuffer : Buffer.from(keyBuffer)
  if (buf.length < 4) return 'unknown'
  const len = buf.readUInt32BE(0)
  if (len <= 0 || len > 128 || buf.length < 4 + len) return 'unknown'
  return buf.subarray(4, 4 + len).toString('ascii')
}

function matchHashedPattern(hashedToken, candidate) {
  const parts = hashedToken.split('|')
  if (parts.length !== 4 || parts[0] !== '' || parts[1] !== '1') return false
  try {
    const salt = Buffer.from(parts[2], 'base64')
    const expected = Buffer.from(parts[3], 'base64')
    const actual = createHmac('sha1', salt).update(candidate, 'utf8').digest()
    if (actual.length !== expected.length) return false
    return timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

const KNOWN_HOSTS_WRITE_QUEUES = new Map()

function serializeKnownHostsWrite(filePath, task) {
  const queueKey = path.resolve(filePath)
  const prev = KNOWN_HOSTS_WRITE_QUEUES.get(queueKey) || Promise.resolve()
  const next = prev.then(task, task)
  const tail = next.catch(() => {})
  KNOWN_HOSTS_WRITE_QUEUES.set(queueKey, tail)
  tail.finally(() => {
    if (KNOWN_HOSTS_WRITE_QUEUES.get(queueKey) === tail) {
      KNOWN_HOSTS_WRITE_QUEUES.delete(queueKey)
    }
  })
  return next
}

function matchGlob(pattern, candidate) {
  let p = 0
  let c = 0
  let starIdx = -1
  let matchIdx = 0
  while (c < candidate.length) {
    if (p < pattern.length && (pattern[p] === '?' || pattern[p] === candidate[c])) {
      p += 1
      c += 1
    } else if (p < pattern.length && pattern[p] === '*') {
      starIdx = p
      matchIdx = c
      p += 1
    } else if (starIdx !== -1) {
      p = starIdx + 1
      matchIdx += 1
      c = matchIdx
    } else {
      return false
    }
  }
  while (p < pattern.length && pattern[p] === '*') {
    p += 1
  }
  return p === pattern.length
}

function matchSinglePattern(token, expected, altHost) {
  if (token.startsWith('|1|')) {
    return matchHashedPattern(token, expected) || Boolean(altHost && matchHashedPattern(token, altHost))
  }
  const lower = token.toLowerCase()
  if (matchGlob(lower, expected)) return true
  if (altHost && matchGlob(lower, altHost)) return true
  return false
}

function matchHostPatterns(hostField, host, port) {
  const expected = formatKnownHostPattern(host, port)
  const altHost = Number(port) === 22 ? `[${String(host).trim().toLowerCase()}]:22` : null
  const tokens = hostField.split(',').map((t) => t.trim()).filter(Boolean)
  let matched = false
  for (const token of tokens) {
    if (token.startsWith('!')) {
      const neg = token.slice(1)
      if (neg && matchSinglePattern(neg, expected, altHost)) return false
      continue
    }
    if (matchSinglePattern(token, expected, altHost)) {
      matched = true
    }
  }
  return matched
}

/** Parse known_hosts file content into structured entries. */
export function parseKnownHostsContent(text) {
  const entries = []
  const lines = String(text || '').split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim()
    if (!line || line.startsWith('#')) continue
    const parts = line.split(/\s+/)
    let idx = 0
    let marker = null
    if (parts[0]?.startsWith('@')) {
      marker = parts[0]
      idx = 1
    }
    if (parts.length < idx + 3) continue
    const hostField = parts[idx]
    const keyType = parts[idx + 1]
    const keyBase64 = parts[idx + 2]
    entries.push({
      lineNumber: i + 1,
      marker,
      hostField,
      keyType,
      keyBase64,
    })
  }
  return entries
}

/** Verify a server host key against known_hosts: returns match | unknown | mismatch. */
export async function verifyKnownHostKey(host, port, keyBuffer, knownHostsPath = defaultKnownHostsPath()) {
  const buf = Buffer.isBuffer(keyBuffer) ? keyBuffer : Buffer.from(keyBuffer)
  const keyBase64 = buf.toString('base64')
  const keyType = extractKeyTypeFromBlob(buf)
  const fingerprint = computeHostKeyFingerprint(buf)

  let content = ''
  try {
    content = await fs.readFile(knownHostsPath, 'utf8')
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }

  const entries = parseKnownHostsContent(content)
  const matchedHostEntries = entries.filter((entry) => entry.marker === null && matchHostPatterns(entry.hostField, host, port))
  const revokedEntries = entries.filter((entry) => entry.marker === '@revoked' && matchHostPatterns(entry.hostField, host, port))

  if (revokedEntries.some((entry) => entry.keyBase64 === keyBase64)) {
    return {
      status: 'mismatch',
      reason: 'revoked',
      keyType,
      fingerprint,
      expectedFingerprints: [],
    }
  }

  if (matchedHostEntries.length === 0) {
    return {
      status: 'unknown',
      keyType,
      fingerprint,
      keyBase64,
    }
  }

  const sameKey = matchedHostEntries.find((entry) => entry.keyBase64 === keyBase64)
  if (sameKey) {
    return {
      status: 'match',
      keyType,
      fingerprint,
    }
  }

  const sameTypeEntries = matchedHostEntries.filter((entry) => entry.keyType === keyType)
  const mismatchPool = sameTypeEntries.length > 0 ? sameTypeEntries : matchedHostEntries
  const expectedFingerprints = mismatchPool.map((entry) => {
    try {
      return computeHostKeyFingerprint(Buffer.from(entry.keyBase64, 'base64'))
    } catch {
      return 'invalid'
    }
  })

  return {
    status: 'mismatch',
    reason: 'changed',
    keyType,
    fingerprint,
    expectedFingerprints,
  }
}

/** Append an accepted host key entry to known_hosts with restricted file permissions. */
export async function appendKnownHostKey(host, port, keyBuffer, knownHostsPath = defaultKnownHostsPath()) {
  const buf = Buffer.isBuffer(keyBuffer) ? keyBuffer : Buffer.from(keyBuffer)
  const pattern = formatKnownHostPattern(host, port)
  const keyType = extractKeyTypeFromBlob(buf)
  const keyBase64 = buf.toString('base64')
  const line = `${pattern} ${keyType} ${keyBase64}\n`

  return serializeKnownHostsWrite(knownHostsPath, async () => {
    await fs.mkdir(path.dirname(knownHostsPath), { recursive: true, mode: 0o700 })
    let existing = ''
    try {
      existing = await fs.readFile(knownHostsPath, 'utf8')
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : ''
    await fs.appendFile(knownHostsPath, `${prefix}${line}`, { mode: 0o600 })
    await fs.chmod(knownHostsPath, 0o600).catch(() => {})
    return {
      pattern,
      keyType,
      fingerprint: computeHostKeyFingerprint(buf),
    }
  })
}
