import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { getSqliteStorage } from './database.mjs'
import { createRandomToken, safeHashEqual, sha256Base64Url } from '../utils/password-auth.mjs'
import { normalizeLanAccessAddress, normalizeLanAccessText } from './lan-access-codec.mjs'

export const LAN_PAIR_TOKEN_PREFIX = 'pair.'
const MAX_PAIRED_CLIENTS = 100
const MAX_CONNECTED_HOSTS = 50
const LAST_SEEN_THROTTLE_MS = 60_000

function defaultDeviceName() {
  const host = normalizeLanAccessText(os.hostname(), 64)
  return host || 'QuickForge'
}

function mapConfigRow(row) {
  if (!row) return null
  return {
    instanceId: row.instance_id,
    deviceName: row.device_name,
    discoverable: row.discoverable === 1,
    allowRequests: row.allow_requests === 1,
    updatedAt: row.updated_at,
  }
}

function mapPairedClientRow(row) {
  return {
    id: row.id,
    peerInstanceId: row.peer_instance_id,
    deviceName: row.device_name,
    platform: row.platform ?? undefined,
    address: normalizeLanAccessAddress(row.remote_address),
    issuedAt: row.issued_at,
    expiresAt: row.expires_at ?? null,
    lastSeenAt: row.last_seen_at ?? null,
  }
}

function mapConnectedHostRow(row, { includeToken = false } = {}) {
  const base = {
    id: row.id,
    peerInstanceId: row.peer_instance_id,
    name: row.name,
    platform: row.platform ?? undefined,
    baseUrl: row.base_url,
    grantedAt: row.granted_at,
    expiresAt: row.expires_at ?? null,
    status: row.status,
  }
  if (includeToken) return { ...base, token: row.token }
  return base
}

function isNotExpired(expiresAt, nowMs) {
  if (!expiresAt) return true
  const parsed = Date.parse(expiresAt)
  return Number.isFinite(parsed) && parsed > nowMs
}

/** 局域网配对 SQLite 仓储：管理本机发现配置、单向入站授权令牌与单向出站已连接主机。 */
export function createLanPairingRepository(storageHandle, { now = () => new Date().toISOString() } = {}) {
  const storage = storageHandle ?? getSqliteStorage()
  if (!storage || typeof storage.prepare !== 'function' || typeof storage.transaction !== 'function') {
    throw new TypeError('LAN pairing repository requires a SQLite storage handle')
  }

  function getConfig() {
    const row = storage.prepare(
      'SELECT singleton, instance_id, device_name, discoverable, allow_requests, updated_at FROM lan_pairing_config WHERE singleton = 1',
    ).get()
    return mapConfigRow(row)
  }

  function ensureConfig() {
    const existing = getConfig()
    if (existing) return existing
    const timestamp = now()
    const instanceId = randomUUID()
    const deviceName = defaultDeviceName()
    return storage.transaction((database) => {
      const current = database.prepare(
        'SELECT singleton, instance_id, device_name, discoverable, allow_requests, updated_at FROM lan_pairing_config WHERE singleton = 1',
      ).get()
      if (current) return mapConfigRow(current)
      database.prepare(`
        INSERT INTO lan_pairing_config (singleton, instance_id, device_name, discoverable, allow_requests, updated_at)
        VALUES (1, ?, ?, 0, 1, ?)
      `).run(instanceId, deviceName, timestamp)
      return {
        instanceId,
        deviceName,
        discoverable: false,
        allowRequests: true,
        updatedAt: timestamp,
      }
    }, { mode: 'immediate' })
  }

  function updateConfig({ deviceName, discoverable, allowRequests } = {}) {
    const timestamp = now()
    return storage.transaction((database) => {
      let current = database.prepare(
        'SELECT singleton, instance_id, device_name, discoverable, allow_requests, updated_at FROM lan_pairing_config WHERE singleton = 1',
      ).get()
      if (!current) {
        const freshId = randomUUID()
        const freshName = defaultDeviceName()
        database.prepare(`
          INSERT INTO lan_pairing_config (singleton, instance_id, device_name, discoverable, allow_requests, updated_at)
          VALUES (1, ?, ?, 0, 1, ?)
        `).run(freshId, freshName, timestamp)
        current = {
          instance_id: freshId,
          device_name: freshName,
          discoverable: 0,
          allow_requests: 1,
          updated_at: timestamp,
        }
      }
      const nextName = deviceName !== undefined
        ? (normalizeLanAccessText(deviceName, 64) || current.device_name)
        : current.device_name
      const nextDiscoverable = discoverable !== undefined ? (discoverable ? 1 : 0) : current.discoverable
      const nextAllowRequests = allowRequests !== undefined ? (allowRequests ? 1 : 0) : current.allow_requests
      database.prepare(`
        UPDATE lan_pairing_config
        SET device_name = ?, discoverable = ?, allow_requests = ?, updated_at = ?
        WHERE singleton = 1
      `).run(nextName, nextDiscoverable, nextAllowRequests, timestamp)
      return {
        instanceId: current.instance_id,
        deviceName: nextName,
        discoverable: nextDiscoverable === 1,
        allowRequests: nextAllowRequests === 1,
        updatedAt: timestamp,
      }
    }, { mode: 'immediate' })
  }

  function issuePairedClient({ peerInstanceId, deviceName, platform, remoteAddress, ttlHours } = {}) {
    const normalizedPeerId = normalizeLanAccessText(peerInstanceId, 128)
    const normalizedName = normalizeLanAccessText(deviceName, 64) || 'QuickForge'
    if (!normalizedPeerId) {
      const error = new Error('Peer instance id is required.')
      error.statusCode = 400
      throw error
    }
    const timestamp = now()
    const nowMs = Date.parse(timestamp)
    const numericTtl = ttlHours === null || ttlHours === undefined ? null : Number(ttlHours)
    const expiresAt = numericTtl !== null && Number.isFinite(numericTtl) && numericTtl > 0
      ? new Date(nowMs + Math.round(numericTtl * 60 * 60 * 1000)).toISOString()
      : null
    const secret = createRandomToken(32)
    const tokenHash = sha256Base64Url(secret)
    const id = createRandomToken(18)
    const normalizedAddress = normalizeLanAccessAddress(remoteAddress) ?? null
    const normalizedPlatform = normalizeLanAccessText(platform, 32) ?? null

    return storage.transaction((database) => {
      // 同一对端重新授权时替换旧令牌，避免列表出现重复记录。
      database.prepare('DELETE FROM lan_paired_clients WHERE peer_instance_id = ?').run(normalizedPeerId)
      database.prepare('DELETE FROM lan_paired_clients WHERE expires_at IS NOT NULL AND expires_at <= ?').run(timestamp)
      database.prepare(`
        INSERT INTO lan_paired_clients
          (id, peer_instance_id, device_name, platform, remote_address, token_hash, issued_at, expires_at, last_seen_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, normalizedPeerId, normalizedName, normalizedPlatform, normalizedAddress, tokenHash, timestamp, expiresAt, timestamp)
      database.prepare(`
        DELETE FROM lan_paired_clients
        WHERE id NOT IN (
          SELECT id FROM lan_paired_clients ORDER BY issued_at DESC, id DESC LIMIT ?
        )
      `).run(MAX_PAIRED_CLIENTS)
      return {
        token: `${LAN_PAIR_TOKEN_PREFIX}${secret}`,
        expiresAt,
        client: {
          id,
          peerInstanceId: normalizedPeerId,
          deviceName: normalizedName,
          platform: normalizedPlatform ?? undefined,
          address: normalizedAddress ?? undefined,
          issuedAt: timestamp,
          expiresAt,
          lastSeenAt: timestamp,
        },
      }
    }, { mode: 'immediate' })
  }

  function listPairedClients() {
    const nowMs = Date.now()
    const rows = storage.prepare(`
      SELECT id, peer_instance_id, device_name, platform, remote_address, issued_at, expires_at, last_seen_at
      FROM lan_paired_clients
      ORDER BY issued_at DESC, id DESC
    `).all()
    return rows.filter((row) => isNotExpired(row.expires_at, nowMs)).map(mapPairedClientRow)
  }

  function verifyPairedClientToken(token) {
    if (!token || typeof token !== 'string' || !token.startsWith(LAN_PAIR_TOKEN_PREFIX)) return false
    const secret = token.slice(LAN_PAIR_TOKEN_PREFIX.length)
    if (!secret) return false
    const config = getConfig()
    if (!config?.discoverable) return false
    const actualHash = sha256Base64Url(secret)
    const nowMs = Date.now()
    const rows = storage.prepare(
      'SELECT id, token_hash, expires_at, last_seen_at FROM lan_paired_clients',
    ).all()
    const matched = rows.find((row) =>
      isNotExpired(row.expires_at, nowMs) && safeHashEqual(row.token_hash, actualHash),
    )
    if (!matched) return false

    const lastSeenMs = matched.last_seen_at ? Date.parse(matched.last_seen_at) : 0
    if (!Number.isFinite(lastSeenMs) || nowMs - lastSeenMs >= LAST_SEEN_THROTTLE_MS) {
      try {
        storage.prepare('UPDATE lan_paired_clients SET last_seen_at = ? WHERE id = ?').run(now(), matched.id)
      } catch {
        // 忽略只读或并发尾写错误，不影响鉴权通过。
      }
    }
    return true
  }

  function revokePairedClientById(id) {
    const normalizedId = normalizeLanAccessText(id, 128)
    if (!normalizedId) {
      const error = new Error('Paired client id is required.')
      error.statusCode = 400
      throw error
    }
    const changes = Number(storage.prepare('DELETE FROM lan_paired_clients WHERE id = ?').run(normalizedId).changes)
    if (changes === 0) {
      const error = new Error('Paired client not found.')
      error.statusCode = 404
      throw error
    }
    return listPairedClients()
  }

  function renamePairedClient(id, deviceName) {
    const normalizedId = normalizeLanAccessText(id, 128)
    const normalizedName = normalizeLanAccessText(deviceName, 64)
    if (!normalizedId || !normalizedName) {
      const error = new Error('Paired client id and deviceName are required.')
      error.statusCode = 400
      throw error
    }
    const changes = Number(
      storage.prepare('UPDATE lan_paired_clients SET device_name = ? WHERE id = ?').run(normalizedName, normalizedId).changes,
    )
    if (changes === 0) {
      const error = new Error('Paired client not found.')
      error.statusCode = 404
      throw error
    }
    return listPairedClients()
  }

  function revokeAllPairedClients() {
    storage.prepare('DELETE FROM lan_paired_clients').run()
    return []
  }

  function upsertConnectedHost({ peerInstanceId, name, platform, baseUrl, token, grantedAt, expiresAt } = {}) {
    const normalizedPeerId = normalizeLanAccessText(peerInstanceId, 128)
    const normalizedName = normalizeLanAccessText(name, 64) || 'QuickForge'
    const normalizedBaseUrl = normalizeLanAccessText(baseUrl, 256)?.replace(/\/+$/, '')
    const normalizedToken = normalizeLanAccessText(token, 512)
    if (!normalizedPeerId || !normalizedBaseUrl || !normalizedToken) {
      const error = new Error('Connected host peerInstanceId, baseUrl and token are required.')
      error.statusCode = 400
      throw error
    }
    const timestamp = grantedAt || now()
    const normalizedPlatform = normalizeLanAccessText(platform, 32) ?? null

    return storage.transaction((database) => {
      const existing = database.prepare(
        'SELECT id FROM lan_connected_hosts WHERE peer_instance_id = ?',
      ).get(normalizedPeerId)
      const id = existing?.id || createRandomToken(16)
      database.prepare(`
        INSERT INTO lan_connected_hosts
          (id, peer_instance_id, name, platform, base_url, token, granted_at, expires_at, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')
        ON CONFLICT(peer_instance_id) DO UPDATE SET
          name = excluded.name,
          platform = excluded.platform,
          base_url = excluded.base_url,
          token = excluded.token,
          granted_at = excluded.granted_at,
          expires_at = excluded.expires_at,
          status = 'active'
      `).run(id, normalizedPeerId, normalizedName, normalizedPlatform, normalizedBaseUrl, normalizedToken, timestamp, expiresAt ?? null)
      database.prepare(`
        DELETE FROM lan_connected_hosts
        WHERE id NOT IN (
          SELECT id FROM lan_connected_hosts ORDER BY granted_at DESC, id DESC LIMIT ?
        )
      `).run(MAX_CONNECTED_HOSTS)
      const saved = database.prepare(`
        SELECT id, peer_instance_id, name, platform, base_url, granted_at, expires_at, status
        FROM lan_connected_hosts WHERE id = ?
      `).get(id)
      return mapConnectedHostRow(saved)
    }, { mode: 'immediate' })
  }

  function listConnectedHosts() {
    const nowMs = Date.now()
    const rows = storage.prepare(`
      SELECT id, peer_instance_id, name, platform, base_url, granted_at, expires_at, status
      FROM lan_connected_hosts
      ORDER BY granted_at DESC, id DESC
    `).all()
    return rows.map((row) => {
      const mapped = mapConnectedHostRow(row)
      if (mapped.status === 'active' && !isNotExpired(mapped.expiresAt, nowMs)) {
        return { ...mapped, status: 'expired' }
      }
      return mapped
    })
  }

  function getConnectedHostWithToken(id) {
    const normalizedId = normalizeLanAccessText(id, 128)
    if (!normalizedId) return null
    const row = storage.prepare(`
      SELECT id, peer_instance_id, name, platform, base_url, token, granted_at, expires_at, status
      FROM lan_connected_hosts WHERE id = ?
    `).get(normalizedId)
    if (!row) return null
    return mapConnectedHostRow(row, { includeToken: true })
  }

  function markConnectedHostStatus(id, status) {
    const normalizedId = normalizeLanAccessText(id, 128)
    if (!normalizedId || !['active', 'revoked', 'expired'].includes(status)) return false
    const changes = Number(
      storage.prepare('UPDATE lan_connected_hosts SET status = ? WHERE id = ?').run(status, normalizedId).changes,
    )
    return changes > 0
  }

  function updateConnectedHostBaseUrl(peerInstanceId, baseUrl) {
    const normalizedPeerId = normalizeLanAccessText(peerInstanceId, 128)
    const normalizedBaseUrl = normalizeLanAccessText(baseUrl, 256)?.replace(/\/+$/, '')
    if (!normalizedPeerId || !normalizedBaseUrl) return false
    const changes = Number(
      storage.prepare('UPDATE lan_connected_hosts SET base_url = ? WHERE peer_instance_id = ?').run(normalizedBaseUrl, normalizedPeerId).changes,
    )
    return changes > 0
  }

  function renameConnectedHost(id, name) {
    const normalizedId = normalizeLanAccessText(id, 128)
    const normalizedName = normalizeLanAccessText(name, 64)
    if (!normalizedId || !normalizedName) {
      const error = new Error('Connected host id and name are required.')
      error.statusCode = 400
      throw error
    }
    const changes = Number(
      storage.prepare('UPDATE lan_connected_hosts SET name = ? WHERE id = ?').run(normalizedName, normalizedId).changes,
    )
    if (changes === 0) {
      const error = new Error('Connected host not found.')
      error.statusCode = 404
      throw error
    }
    return listConnectedHosts()
  }

  function removeConnectedHost(id) {
    const normalizedId = normalizeLanAccessText(id, 128)
    if (!normalizedId) {
      const error = new Error('Connected host id is required.')
      error.statusCode = 400
      throw error
    }
    const changes = Number(storage.prepare('DELETE FROM lan_connected_hosts WHERE id = ?').run(normalizedId).changes)
    if (changes === 0) {
      const error = new Error('Connected host not found.')
      error.statusCode = 404
      throw error
    }
    return listConnectedHosts()
  }

  return Object.freeze({
    getConfig,
    ensureConfig,
    updateConfig,
    issuePairedClient,
    listPairedClients,
    verifyPairedClientToken,
    revokePairedClientById,
    renamePairedClient,
    revokeAllPairedClients,
    upsertConnectedHost,
    listConnectedHosts,
    getConnectedHostWithToken,
    markConnectedHostStatus,
    updateConnectedHostBaseUrl,
    renameConnectedHost,
    removeConnectedHost,
  })
}
