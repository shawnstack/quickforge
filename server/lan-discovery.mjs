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

/** 收集活跃私网 / Tailscale IPv4 网卡及其子网广播地址（/32 点对点接口 broadcast 为 null）。 */
export function collectInterfaceBroadcastTargets(getNetworkInterfaces = () => os.networkInterfaces()) {
  const seenAddresses = new Set()
  const result = []
  const interfaces = getNetworkInterfaces() || {}
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (!entry || entry.family !== 'IPv4' || entry.internal) continue
      const address = normalizeAddress(entry.address)
      if (!address || seenAddresses.has(address)) continue
      if (!isPrivateIpv4(address) && !isTailscaleIpv4(address)) continue
      seenAddresses.add(address)
      const rawBroadcast = entry.netmask === '255.255.255.255'
        ? null
        : computeBroadcastAddress(address, entry.netmask)
      const broadcast = rawBroadcast && rawBroadcast !== address ? rawBroadcast : null
      result.push({ address, broadcast })
    }
  }
  return result
}

function collectBroadcastTargets(interfaceTargets) {
  const targets = new Set(['255.255.255.255'])
  for (const entry of interfaceTargets) {
    if (entry.broadcast) targets.add(entry.broadcast)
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
 * 在多网卡 / VPN / 虚拟网卡环境下按每张私网网卡分别绑定发送广播，避免 0.0.0.0 广播被虚拟网卡抢占出口；
 * 同时支持向已知主机 IP 发送单播 probe，改善广播被企业交换机过滤时的发现体验。
 */
export function createLanDiscoveryManager({
  discoveryPort = Number(process.env.QUICKFORGE_LAN_DISCOVERY_PORT || DEFAULT_DISCOVERY_PORT),
  disabled = process.env.QUICKFORGE_LAN_DISCOVERY === '0',
  getIdentity = () => null,
  getKnownPeerTargets = () => [],
  getNetworkInterfaces = () => os.networkInterfaces(),
  createSocket = (options) => dgram.createSocket(options),
  onPeersChanged = () => {},
} = {}) {
  let socket = null
  let mainSocketReady = false
  let announceTimer = null
  let pruneTimer = null
  let announceTick = 0
  let running = false
  const peers = new Map()
  const interfaceSenders = new Map()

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

  function closeSocketSafe(targetSocket) {
    if (!targetSocket) return
    try {
      targetSocket.close()
    } catch {
      // already closed
    }
  }

  function sendBufferToTargets(targetSocket, buffer, targets) {
    for (const target of targets) {
      try {
        targetSocket.send(buffer, 0, buffer.length, discoveryPort, target, () => {})
      } catch {
        // 单个网卡不可达时忽略，继续其他网卡。
      }
    }
  }

  function removeInterfaceSender(localAddress) {
    const sender = interfaceSenders.get(localAddress)
    if (!sender) return
    interfaceSenders.delete(localAddress)
    sender.pending.clear()
    closeSocketSafe(sender.socket)
  }

  function closeAllInterfaceSenders() {
    for (const localAddress of Array.from(interfaceSenders.keys())) {
      removeInterfaceSender(localAddress)
    }
  }

  function syncInterfaceSenders(interfaceTargets) {
    const broadcastable = interfaceTargets.filter((item) => Boolean(item.broadcast))
    const activeAddresses = new Set(broadcastable.map((item) => item.address))

    for (const localAddress of Array.from(interfaceSenders.keys())) {
      if (!activeAddresses.has(localAddress)) {
        removeInterfaceSender(localAddress)
      }
    }

    for (const item of broadcastable) {
      if (interfaceSenders.has(item.address)) continue
      try {
        const senderSocket = createSocket({ type: 'udp4', reuseAddr: true })
        const senderState = {
          socket: senderSocket,
          ready: false,
          pending: new Map(),
        }
        interfaceSenders.set(item.address, senderState)
        senderSocket.on('error', () => {
          if (interfaceSenders.get(item.address) === senderState) {
            removeInterfaceSender(item.address)
          }
        })
        senderSocket.bind(0, item.address, () => {
          if (!running || interfaceSenders.get(item.address) !== senderState) {
            closeSocketSafe(senderSocket)
            return
          }
          senderState.ready = true
          try {
            senderSocket.setBroadcast(true)
          } catch {
            // 某些虚拟网卡不支持 broadcast，忽略
          }
          for (const queued of senderState.pending.values()) {
            sendBufferToTargets(senderSocket, queued.buffer, queued.targets)
          }
          senderState.pending.clear()
        })
      } catch {
        removeInterfaceSender(item.address)
      }
    }

    return broadcastable
  }

  function sendPacket(payload, targetAddress = null) {
    if (!socket || !running || !mainSocketReady) return
    const buffer = Buffer.from(JSON.stringify(payload), 'utf8')
    if (targetAddress) {
      sendBufferToTargets(socket, buffer, [targetAddress])
      return
    }

    const interfaceTargets = collectInterfaceBroadcastTargets(getNetworkInterfaces)
    const fallbackTargets = collectBroadcastTargets(interfaceTargets)
    sendBufferToTargets(socket, buffer, fallbackTargets)

    // 按每张活跃私网网卡绑定源 IP 分别发广播，防止 Windows 多网卡/VPN 场景下 0.0.0.0 只走虚拟网卡。
    const broadcastable = syncInterfaceSenders(interfaceTargets)
    for (const item of broadcastable) {
      const sender = interfaceSenders.get(item.address)
      if (!sender) continue
      const ifaceTargets = item.broadcast && item.broadcast !== '255.255.255.255'
        ? [item.broadcast, '255.255.255.255']
        : ['255.255.255.255']
      if (sender.ready) {
        sendBufferToTargets(sender.socket, buffer, ifaceTargets)
      } else {
        sender.pending.set(payload.type, { buffer, targets: ifaceTargets })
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

  function probeKnownPeers() {
    const identity = getIdentity()
    if (!identity || !identity.discoverable) return
    let rawTargets
    try {
      rawTargets = getKnownPeerTargets() || []
    } catch {
      return
    }
    if (!Array.isArray(rawTargets) || rawTargets.length === 0) return

    const localAddresses = new Set(
      collectInterfaceBroadcastTargets(getNetworkInterfaces).map((item) => item.address),
    )
    const seen = new Set()
    for (const raw of rawTargets) {
      const ip = normalizeAddress(raw)
      if (!ip || seen.has(ip) || localAddresses.has(ip)) continue
      if (!isPrivateIpv4(ip) && !isTailscaleIpv4(ip)) continue
      seen.add(ip)
      sendPacket({
        magic: BEACON_MAGIC,
        type: 'probe',
        instanceId: identity.instanceId,
      }, ip)
    }
  }

  function probe() {
    const identity = getIdentity()
    if (!identity || !identity.discoverable) return
    sendPacket({
      magic: BEACON_MAGIC,
      type: 'probe',
      instanceId: identity.instanceId,
    })
    probeKnownPeers()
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
    mainSocketReady = false
    announceTick = 0
    if (announceTimer) {
      clearInterval(announceTimer)
      announceTimer = null
    }
    if (pruneTimer) {
      clearInterval(pruneTimer)
      pruneTimer = null
    }
    closeAllInterfaceSenders()
    if (socket) {
      const current = socket
      socket = null
      closeSocketSafe(current)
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
      const nextSocket = createSocket({ type: 'udp4', reuseAddr: true })
      socket = nextSocket
      mainSocketReady = false
      announceTick = 0
      running = true

      nextSocket.on('error', (error) => {
        logger.warn('LAN discovery socket error', { error: error?.message || String(error) })
        if (socket === nextSocket) stop()
      })
      nextSocket.on('message', handleMessage)
      nextSocket.bind(discoveryPort, () => {
        if (socket !== nextSocket || !running) return
        mainSocketReady = true
        try {
          nextSocket.setBroadcast(true)
        } catch {
          // 某些虚拟网卡不支持 broadcast，忽略
        }
        announce()
        probe()
      })

      announceTimer = setInterval(() => {
        announce()
        announceTick += 1
        // 每 10 秒单播探测一次已知主机，低于 PEER_TTL_MS(18s)，覆盖广播被拦截但单播 UDP 放行的内网。
        if (announceTick % 2 === 0) probeKnownPeers()
      }, ANNOUNCE_INTERVAL_MS)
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
