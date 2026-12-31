import http from 'node:http'
import https from 'node:https'
import { isLanPeerHostname } from './utils/network.mjs'

export const HOST_PROBE_INTERVAL_MS = 15_000
export const HOST_REACHABILITY_TTL_MS = 45_000
export const HOST_PROBE_FRESH_MS = 12_000
export const HOST_PROBE_TIMEOUT_MS = 2_500
const HOST_PROBE_CONCURRENCY = 4
const MAX_PROBE_BODY_BYTES = 16 * 1024

/**
 * 原生 node:http / node:https 直连 GET JSON 探活：
 * 刻意不走被 network-proxy 劫持的 globalThis.fetch，避免企业 HTTP/系统代理干扰私网 IP 探测，
 * 行为与 server/lan-proxy.mjs 代理转发保持一致。
 */
export function directHttpGetJson(urlString, { timeoutMs = HOST_PROBE_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let targetUrl
    try {
      targetUrl = new URL(urlString)
    } catch {
      resolve({ ok: false, status: 0, data: null })
      return
    }
    if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
      resolve({ ok: false, status: 0, data: null })
      return
    }

    const transport = targetUrl.protocol === 'https:' ? https : http
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      resolve(result)
    }

    const req = transport.request(
      {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname,
        port: targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80),
        method: 'GET',
        path: `${targetUrl.pathname}${targetUrl.search}`,
        headers: {
          accept: 'application/json',
          connection: 'close',
        },
        agent: false,
      },
      (res) => {
        const statusCode = res.statusCode || 0
        const chunks = []
        let totalBytes = 0
        res.on('data', (chunk) => {
          if (totalBytes >= MAX_PROBE_BODY_BYTES) return
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
          const remaining = MAX_PROBE_BODY_BYTES - totalBytes
          chunks.push(buf.length > remaining ? buf.subarray(0, remaining) : buf)
          totalBytes += Math.min(buf.length, remaining)
        })
        res.on('end', () => {
          let data = null
          if (chunks.length > 0) {
            try {
              data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
            } catch {
              data = null
            }
          }
          finish({ ok: statusCode >= 200 && statusCode < 300, status: statusCode, data })
        })
        res.on('error', () => finish({ ok: false, status: 0, data: null }))
      },
    )

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('LAN host probe timed out'))
    })
    req.on('error', () => finish({ ok: false, status: 0, data: null }))
    req.end()
  })
}

async function fetchIdentityWithCustomFetch(fetchImpl, urlString, timeoutMs) {
  try {
    const response = await fetchImpl(urlString, {
      method: 'GET',
      signal: AbortSignal.timeout(timeoutMs),
    })
    const data = await response.json().catch(() => null)
    return { ok: Boolean(response?.ok), status: Number(response?.status || 0), data }
  } catch {
    return { ok: false, status: 0, data: null }
  }
}

/**
 * 已配对局域网主机 HTTP 单播可达性跟踪器：
 * 在公司内网跨 VLAN / 屏蔽 UDP 广播的环境下，结合定时直连探活与代理活跃态，
 * 为 connectedHosts 提供准确的在线判定，并通过代次与序号守卫避免先发后到覆盖。
 */
export function createLanHostReachabilityTracker({
  getHosts,
  getDiscoveredPeers,
  getFetchImpl,
  isCustomFetchConfigured = () => false,
  getAllowLoopback = () => false,
  onChanged = () => {},
  now = () => Date.now(),
  probeIntervalMs = HOST_PROBE_INTERVAL_MS,
  ttlMs = HOST_REACHABILITY_TTL_MS,
  freshMs = HOST_PROBE_FRESH_MS,
  probeTimeoutMs = HOST_PROBE_TIMEOUT_MS,
} = {}) {
  const records = new Map()
  const sequences = new Map()
  const inFlight = new Map()
  let epoch = 0
  let timer = null

  function nextSeq(hostId) {
    const next = (sequences.get(hostId) || 0) + 1
    sequences.set(hostId, next)
    return next
  }

  function hasLiveUdpPeer(peerInstanceId, discoveredPeers) {
    return discoveredPeers.some((peer) => peer.instanceId === peerInstanceId)
  }

  function isRecordOnline(hostId, effectiveBaseUrl, nowMs = now()) {
    const entry = records.get(hostId)
    if (!entry || !entry.online) return false
    if (entry.baseUrl !== effectiveBaseUrl) return false
    return nowMs - entry.checkedAtMs <= ttlMs
  }

  function isHostOnline(host, discoveredPeers = getDiscoveredPeers(), nowMs = now()) {
    if (!host || host.status !== 'active') return false
    const livePeer = discoveredPeers.find((peer) => peer.instanceId === host.peerInstanceId)
    const effectiveBaseUrl = livePeer?.baseUrl || host.baseUrl
    return Boolean(livePeer) || isRecordOnline(host.id, effectiveBaseUrl, nowMs)
  }

  function emitChangedSafe() {
    try {
      onChanged()
    } catch {
      // 通知异常不影响探活状态。
    }
  }

  function markReachable(hostId, { baseUrl, silent = false } = {}) {
    if (!hostId) return false
    nextSeq(hostId)
    const host = getHosts().find((item) => item.id === hostId)
    if (!host || host.status !== 'active') return false
    const discoveredPeers = getDiscoveredPeers()
    const nowMs = now()
    const wasOnline = isHostOnline(host, discoveredPeers, nowMs)
    const effectiveBaseUrl = baseUrl || host.baseUrl
    records.set(hostId, { online: true, checkedAtMs: nowMs, baseUrl: effectiveBaseUrl })
    const nowOnline = isHostOnline(host, discoveredPeers, nowMs)
    if (!silent && wasOnline !== nowOnline) emitChangedSafe()
    return true
  }

  function markUnreachable(hostId, { baseUrl, silent = false } = {}) {
    if (!hostId) return false
    nextSeq(hostId)
    const host = getHosts().find((item) => item.id === hostId)
    if (!host) return false
    const discoveredPeers = getDiscoveredPeers()
    const nowMs = now()
    const wasOnline = isHostOnline(host, discoveredPeers, nowMs)
    const effectiveBaseUrl = baseUrl || host.baseUrl
    records.set(hostId, { online: false, checkedAtMs: nowMs, baseUrl: effectiveBaseUrl })
    const nowOnline = isHostOnline(host, discoveredPeers, nowMs)
    if (!silent && wasOnline !== nowOnline) emitChangedSafe()
    return true
  }

  function forgetHost(hostId) {
    if (!hostId) return
    nextSeq(hostId)
    records.delete(hostId)
    inFlight.delete(hostId)
  }

  function sweepExpired(nowMs = now()) {
    let changed = false
    let hosts = null
    let discoveredPeers = null
    for (const [hostId, entry] of Array.from(records.entries())) {
      if (!entry.online) continue
      if (nowMs - entry.checkedAtMs <= ttlMs) continue
      records.delete(hostId)
      if (!hosts) hosts = getHosts()
      const host = hosts.find((item) => item.id === hostId)
      if (!host || host.status !== 'active') continue
      if (!discoveredPeers) discoveredPeers = getDiscoveredPeers()
      if (!hasLiveUdpPeer(host.peerInstanceId, discoveredPeers)) {
        changed = true
      }
    }
    return changed
  }

  async function probeSingle(host, { force = false, timeoutMs = probeTimeoutMs } = {}) {
    if (!host || host.status !== 'active') return { changed: false, online: false }
    const nowMs = now()
    const existing = records.get(host.id)
    if (!force && existing && existing.baseUrl === host.baseUrl && nowMs - existing.checkedAtMs < freshMs) {
      return { changed: false, online: existing.online }
    }
    if (!force && inFlight.has(host.id)) {
      return inFlight.get(host.id)
    }

    let identityUrl
    try {
      const parsed = new URL('/api/lan-access/identity', host.baseUrl)
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        return { changed: false, online: false }
      }
      if (!isLanPeerHostname(parsed.hostname, { allowLoopback: getAllowLoopback() })) {
        return { changed: false, online: false }
      }
      identityUrl = parsed.toString()
    } catch {
      return { changed: false, online: false }
    }

    const startEpoch = epoch
    const seq = nextSeq(host.id)
    const probedBaseUrl = host.baseUrl

    const task = (async () => {
      const response = isCustomFetchConfigured()
        ? await fetchIdentityWithCustomFetch(getFetchImpl(), identityUrl, timeoutMs)
        : await directHttpGetJson(identityUrl, { timeoutMs })

      if (startEpoch !== epoch || sequences.get(host.id) !== seq) {
        return { changed: false, online: false }
      }

      const latestHost = getHosts().find((item) => item.id === host.id)
      if (!latestHost || latestHost.status !== 'active' || latestHost.baseUrl !== probedBaseUrl) {
        return { changed: false, online: false }
      }

      const reportedInstanceId = typeof response.data?.instanceId === 'string'
        ? response.data.instanceId.trim()
        : ''
      const identityMatches = !reportedInstanceId || reportedInstanceId === latestHost.peerInstanceId
      const reachable = Boolean(response.ok && identityMatches)

      const discoveredPeers = getDiscoveredPeers()
      const checkTime = now()
      const wasOnline = isHostOnline(latestHost, discoveredPeers, checkTime)
      records.set(host.id, { online: reachable, checkedAtMs: checkTime, baseUrl: probedBaseUrl })
      const nowOnline = isHostOnline(latestHost, discoveredPeers, checkTime)
      return { changed: wasOnline !== nowOnline, online: nowOnline }
    })().finally(() => {
      if (inFlight.get(host.id) === task) {
        inFlight.delete(host.id)
      }
    })

    inFlight.set(host.id, task)
    return task
  }

  async function probeAll({ force = false, timeoutMs = probeTimeoutMs } = {}) {
    const startEpoch = epoch
    const activeHosts = getHosts().filter((host) => host.status === 'active')
    if (activeHosts.length === 0) return false

    const discoveredPeers = getDiscoveredPeers()
    const targets = force
      ? activeHosts
      : activeHosts.filter((host) => !hasLiveUdpPeer(host.peerInstanceId, discoveredPeers))
    if (targets.length === 0) return false

    let anyChanged = false
    let cursor = 0
    const workerCount = Math.min(HOST_PROBE_CONCURRENCY, targets.length)
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < targets.length) {
          const host = targets[cursor]
          cursor += 1
          const result = await probeSingle(host, { force, timeoutMs })
          if (result?.changed) anyChanged = true
        }
      }),
    )

    if (anyChanged && startEpoch === epoch) {
      emitChangedSafe()
    }
    return anyChanged
  }

  function startTimer() {
    if (timer) return
    timer = setInterval(() => {
      void probeAll({ force: false })
    }, probeIntervalMs)
    timer.unref?.()
  }

  function stopTimer() {
    if (timer) {
      clearInterval(timer)
      timer = null
    }
  }

  function reset() {
    epoch += 1
    stopTimer()
    records.clear()
    sequences.clear()
    inFlight.clear()
  }

  return {
    isRecordOnline,
    isHostOnline,
    markReachable,
    markUnreachable,
    forgetHost,
    sweepExpired,
    probeAll,
    startTimer,
    stopTimer,
    reset,
  }
}
