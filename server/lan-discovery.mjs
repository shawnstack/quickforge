import dgram from 'node:dgram'
import os from 'node:os'
import { logger } from './utils/logger.mjs'
import { isPrivateIpv4, isTailscaleIpv4 } from './utils/network.mjs'

const DEFAULT_DISCOVERY_PORT = 45176
const BEACON_MAGIC = 'qf-lan-v1'
const ANNOUNCE_INTERVAL_MS = 5_000
const PRUNE_INTERVAL_MS = 5_000
const PEER_TTL_MS = 18_000
const MAX_DISCOVERED_PEERS = 64

function normalizeAddress(address) {
  const text = String(address || '').trim()
  return text.startsWith('::ffff:') ? text.slice(7) : text
}

function computeBroadcastAddress(ip, netmask) {
  const ipParts = String(ip || '').split('.').map(Number)
  const maskParts = String(netmask || '').split('.').map(Number)
  if (ipParts.length !== 4 || maskParts.length !== 4) return null
  if (ipParts.some((v) => !Number.isInteger(v) || v < 0 || v > 255)) return null
  if (maskParts.some((v) => !Number.isInteger(v) || v < 0 || v > 255)) return null
  return ipParts.map((part, index) => (part | (~maskParts[index] & 255))).join('.')
}

function collectBroadcastTargets() {
  const targets = new Set(['255.255.255.255'])
  const interfaces = os.networkInterfaces() || {}
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (!entry || entry.family !== 'IPv4' || entry.internal) continue
      if (!isPrivateIpv4(entry.address) && !isTailscaleIpv4(entry.address)) continue
      const bcast = computeBroadcastAddress(entry.address, entry.netmask)
      if (bcast) targets.add(bcast)
    }
  }
  return Array.from(targets)
}

function isValidBeaconPayload(payload) {
  if (!payload || typeof payload !== 'object') return false
  if (payload.magic !== BEACON_MAGIC) return false
  if (payload.type !== 'announce' && payload.type !== 'probe') return false
  if (typeof payload.instanceId !== 'string' || !payload.instanceId.trim() || payload.instanceId.length > 128) return false
  if (payload.type === 'probe') return true
  if (typeof payload.name !== 'string' || !payload.name.trim() || payload.name.length > 80) return false
  const port = Number(payload.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return false
  return true
}

/**
 * 局域网 UDP 互发现管理器：零外部依赖，广播非敏感身份信标并维护附近在线实例列表。
 */
export function createLanDiscoveryManager({
  discoveryPort = Number(process.env.QUICKFORGE_LAN_DISCOVERY_PORT || DEFAULT_DISCOVERY_PORT),
  disabled = process.env.QUICKFORGE_LAN_DISCOVERY === '0',
  getIdentity = () => null,
  onPeersChanged = () => {},
} = {}) {
  let socket = null
  let announceTimer = null
  let pruneTimer = null
  let running = false
  const peers = new Map()

  function snapshotPeers() {
    const now = Date.now()
    return Array.from(peers.values())
      .filter((peer) => now - peer.lastSeenAt <= PEER_TTL_MS)
      .sort((a, b) => a.name.localeCompare(b.name) || a.address.localeCompare(b.address))
      .map(({ lastSeenAt, ...rest }) => ({ ...rest, lastSeenAt: new Date(lastSeenAt).toISOString() }))
  }

  function emitChange() {
    try {
      onPeersChanged(snapshotPeers())
    } catch {
      // 回调异常不影响发现循环。
    }
  }

  function sendPacket(payload, targetAddress = null) {
    if (!socket || !running) return
    const buffer = Buffer.from(JSON.stringify(payload), 'utf8')
    const targets = targetAddress ? [targetAddress] : collectBroadcastTargets()
    for (const target of targets) {
      try {
        socket.send(buffer, 0, buffer.length, discoveryPort, target, () => {})
      } catch {
        // 单个网卡不可达时忽略，继续其他网卡。
      }
    }
  }

  function announce(targetAddress = null) {
    const identity = getIdentity()
    if (!identity || !identity.discoverable) return
    sendPacket({
      magic: BEACON_MAGIC,
      type: 'announce',
      instanceId: identity.instanceId,
      name: identity.name,
      platform: identity.platform,
      version: identity.version,
      port: identity.port,
      allowRequests: identity.allowRequests === true,
    }, targetAddress)
  }

  function probe() {
    const identity = getIdentity()
    if (!identity || !identity.discoverable) return
    sendPacket({
      magic: BEACON_MAGIC,
      type: 'probe',
      instanceId: identity.instanceId,
    })
  }

  function handleMessage(raw, rinfo) {
    const identity = getIdentity()
    if (!identity || !identity.discoverable) return
    let payload
    try {
      payload = JSON.parse(raw.toString('utf8'))
    } catch {
      return
    }
    if (!isValidBeaconPayload(payload)) return
    if (payload.instanceId === identity.instanceId) return

    const sourceIp = normalizeAddress(rinfo?.address)
    if (!sourceIp) return

    if (payload.type === 'probe') {
      announce(sourceIp)
      return
    }

    const peerPort = Number(payload.port)
    const nextPeer = {
      instanceId: payload.instanceId.trim(),
      name: payload.name.trim().slice(0, 64),
      platform: typeof payload.platform === 'string' ? payload.platform.trim().slice(0, 32) : 'unknown',
      version: typeof payload.version === 'string' ? payload.version.trim().slice(0, 32) : '',
      address: sourceIp,
      port: peerPort,
      baseUrl: `http://${sourceIp}:${peerPort}`,
      allowRequests: payload.allowRequests !== false,
      lastSeenAt: Date.now(),
    }

    const existing = peers.get(nextPeer.instanceId)
    const materialChanged = !existing
      || existing.name !== nextPeer.name
      || existing.baseUrl !== nextPeer.baseUrl
      || existing.allowRequests !== nextPeer.allowRequests
      || existing.version !== nextPeer.version

    if (!existing && peers.size >= MAX_DISCOVERED_PEERS) {
      let oldestKey = null
      let oldestTs = Infinity
      for (const [key, value] of peers) {
        if (value.lastSeenAt < oldestTs) {
          oldestTs = value.lastSeenAt
          oldestKey = key
        }
      }
      if (oldestKey) peers.delete(oldestKey)
    }

    peers.set(nextPeer.instanceId, nextPeer)
    if (materialChanged) emitChange()
  }

  function pruneExpiredPeers() {
    const now = Date.now()
    let removed = false
    for (const [key, peer] of peers) {
      if (now - peer.lastSeenAt > PEER_TTL_MS) {
        peers.delete(key)
        removed = true
      }
    }
    if (removed) emitChange()
  }

  function stop() {
    running = false
    if (announceTimer) {
      clearInterval(announceTimer)
      announceTimer = null
    }
    if (pruneTimer) {
      clearInterval(pruneTimer)
      pruneTimer = null
    }
    if (socket) {
      const current = socket
      socket = null
      try {
        current.close()
      } catch {
        // already closed
      }
    }
    if (peers.size > 0) {
      peers.clear()
      emitChange()
    }
  }

  function start() {
    if (disabled || running) return
    const identity = getIdentity()
    if (!identity || !identity.discoverable) return

    try {
      const nextSocket = dgram.createSocket({ type: 'udp4', reuseAddr: true })
      socket = nextSocket
      running = true

      nextSocket.on('error', (error) => {
        logger.warn('LAN discovery socket error', { error: error?.message || String(error) })
        if (socket === nextSocket) stop()
      })
      nextSocket.on('message', handleMessage)
      nextSocket.bind(discoveryPort, () => {
        if (socket !== nextSocket || !running) return
        try {
          nextSocket.setBroadcast(true)
        } catch {
          // 某些虚拟网卡不支持 broadcast，忽略
        }
        announce()
        probe()
      })

      announceTimer = setInterval(() => announce(), ANNOUNCE_INTERVAL_MS)
      announceTimer.unref?.()
      pruneTimer = setInterval(() => pruneExpiredPeers(), PRUNE_INTERVAL_MS)
      pruneTimer.unref?.()
    } catch (error) {
      logger.warn('LAN discovery startup failed, falling back to manual address pairing', {
        error: error?.message || String(error),
      })
      stop()
    }
  }

  function sync() {
    const identity = getIdentity()
    if (identity?.discoverable) {
      if (!running) start()
      else announce()
    } else if (running) {
      stop()
    }
  }

  function scanNow() {
    const identity = getIdentity()
    if (!identity?.discoverable) return snapshotPeers()
    if (!running) start()
    else {
      announce()
      probe()
    }
    return snapshotPeers()
  }

  // 允许单测或手动探测注入一个已验证的附近节点。
  function recordDiscoveredPeer(peer) {
    if (!peer?.instanceId || !peer?.baseUrl) return
    peers.set(peer.instanceId, {
      instanceId: peer.instanceId,
      name: peer.name || 'QuickForge',
      platform: peer.platform || 'unknown',
      version: peer.version || '',
      address: peer.address || '',
      port: Number(peer.port) || 5176,
      baseUrl: peer.baseUrl,
      allowRequests: peer.allowRequests !== false,
      lastSeenAt: Date.now(),
    })
    emitChange()
  }

  return {
    start,
    stop,
    sync,
    scanNow,
    listPeers: snapshotPeers,
    recordDiscoveredPeer,
    isRunning: () => running,
  }
}
