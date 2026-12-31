import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable, Writable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let tmpDir
let previousDataDir

function mockResponse() {
  const headers = {}
  const chunks = []
  const res = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
      callback()
    },
  })
  res.status = undefined
  res.headers = headers
  res.headersSent = false
  Object.defineProperty(res, 'body', {
    get() {
      return Buffer.concat(chunks).toString('utf8')
    },
  })
  res.setHeader = (name, value) => { headers[String(name).toLowerCase()] = value }
  res.writeHead = (status, extra = {}) => {
    res.status = status
    res.headersSent = true
    for (const [k, v] of Object.entries(extra)) res.setHeader(k, v)
  }
  return res
}

function mockRequest(method, body, headers = {}, remoteAddress = '127.0.0.1') {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = method
  req.headers = headers
  req.socket = { remoteAddress }
  return req
}

beforeEach(async () => {
  previousDataDir = process.env.QUICKFORGE_DATA_DIR
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'quickforge-lan-probe-'))
  process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
  vi.resetModules()
  const db = await import('../../server/sqlite/database.mjs')
  await db.initializeSqliteStorage({ databasePath: path.join(tmpDir, 'state.sqlite3') })
  const pairing = await import('../../server/lan-pairing-service.mjs')
  pairing.initializeLanPairingService({ port: 5176, version: 'v2.0.0-test', disableDiscovery: true })
})

afterEach(async () => {
  const pairing = await import('../../server/lan-pairing-service.mjs')
  pairing.stopLanPairingService()
  const { closeSqliteStorage } = await import('../../server/sqlite/database.mjs')
  await closeSqliteStorage()
  const { flushLogger } = await import('../../server/utils/logger.mjs')
  flushLogger()
  if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
  else process.env.QUICKFORGE_DATA_DIR = previousDataDir
  await rm(tmpDir, { recursive: true, force: true })
})

describe('LAN host HTTP reachability probing & multi-interface UDP discovery', () => {
  it('marks paired hosts online via direct HTTP identity probe without UDP discovery and verifies peer instanceId', async () => {
    let identityStatus = 200
    let identityPayload = {
      instanceId: 'corp-host-inst-1',
      name: 'Corp-Desktop',
      platform: 'Windows',
      version: 'v2.9.0',
      port: 5176,
      allowRequests: true,
    }
    const upstream = createServer((req, res) => {
      if (req.url === '/api/lan-access/identity') {
        res.writeHead(identityStatus, { 'content-type': 'application/json' })
        res.end(JSON.stringify(identityPayload))
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve))
    const upstreamPort = upstream.address().port

    try {
      const { createLanPairingRepository } = await import('../../server/sqlite/lan-pairing-repository.mjs')
      const { getSqliteStorage } = await import('../../server/sqlite/database.mjs')
      const { handleLanProxyApi } = await import('../../server/lan-proxy.mjs')
      const pairing = await import('../../server/lan-pairing-service.mjs')

      pairing.configureLanPairingService({ allowLoopback: true })
      const repo = createLanPairingRepository(getSqliteStorage())
      const host = repo.upsertConnectedHost({
        peerInstanceId: 'corp-host-inst-1',
        name: 'Corp-Desktop',
        platform: 'Windows',
        baseUrl: `http://127.0.0.1:${upstreamPort}`,
        token: 'pair.corp-token',
      })

      // 初始无 UDP 发现且本机 discoverable=false：离线
      expect(pairing.readLanPairingState({ port: 5176 }).config.discoverable).toBe(false)
      expect(pairing.readLanPairingState({ port: 5176 }).connectedHosts.find((h) => h.id === host.id)?.online).toBe(false)

      // 通过直连 HTTP 探活（不依赖 UDP 广播，也不依赖本机 discoverable）：立即识别为在线
      const afterScan = await pairing.triggerLanPairingScan({ port: 5176 })
      expect(afterScan.connectedHosts.find((h) => h.id === host.id)?.online).toBe(true)

      // 若同一 IP 变成了另一台 QuickForge（instanceId 不匹配），不误报为原主机在线
      identityPayload = { ...identityPayload, instanceId: 'different-host-inst' }
      const afterMismatch = await pairing.triggerLanPairingScan({ port: 5176 })
      expect(afterMismatch.connectedHosts.find((h) => h.id === host.id)?.online).toBe(false)

      // 恢复匹配，再次在线
      identityPayload = { ...identityPayload, instanceId: 'corp-host-inst-1' }
      expect((await pairing.triggerLanPairingScan({ port: 5176 })).connectedHosts.find((h) => h.id === host.id)?.online).toBe(true)

      // 对端关闭 discoverable（返回 403）-> 离线
      identityStatus = 403
      identityPayload = { error: 'LAN discovery is disabled on this host.' }
      expect((await pairing.triggerLanPairingScan({ port: 5176 })).connectedHosts.find((h) => h.id === host.id)?.online).toBe(false)

      // 对端恢复在线，然后关闭上游服务器模拟断网，代理报错后应立即转为离线
      identityStatus = 200
      identityPayload = { instanceId: 'corp-host-inst-1', name: 'Corp-Desktop' }
      expect((await pairing.triggerLanPairingScan({ port: 5176 })).connectedHosts.find((h) => h.id === host.id)?.online).toBe(true)

      await new Promise((resolve) => upstream.close(resolve))
      const failedProxyRes = mockResponse()
      await handleLanProxyApi(
        mockRequest('GET'),
        failedProxyRes,
        new URL(`http://localhost/api/lan-proxy/${host.id}/api/project`),
        { isLocalRequest: true, allowLoopback: true },
      )
      expect(failedProxyRes.status).toBe(502)
      expect(pairing.readLanPairingState({ port: 5176 }).connectedHosts.find((h) => h.id === host.id)?.online).toBe(false)
    } finally {
      if (upstream.listening) {
        await new Promise((resolve) => upstream.close(resolve))
      }
    }
  })

  it('prevents stale slow HTTP probe failure from overwriting newer proxy reachability and expires TTL cleanly', async () => {
    const { createLanHostReachabilityTracker } = await import('../../server/lan-host-probe.mjs')

    let nowMs = 1_000_000
    let resolveSlowProbe = null
    const hosts = [{
      id: 'host-race',
      peerInstanceId: 'inst-race',
      name: 'Race-Host',
      baseUrl: 'http://10.20.30.40:5176',
      status: 'active',
    }]
    let changeCount = 0

    const tracker = createLanHostReachabilityTracker({
      getHosts: () => hosts,
      getDiscoveredPeers: () => [],
      getFetchImpl: () => () => new Promise((resolve) => { resolveSlowProbe = resolve }),
      isCustomFetchConfigured: () => true,
      getAllowLoopback: () => false,
      onChanged: () => { changeCount += 1 },
      now: () => nowMs,
      ttlMs: 30_000,
      freshMs: 10_000,
    })

    // 1) 先发一个慢探活
    const slowProbePromise = tracker.probeAll({ force: true })
    expect(resolveSlowProbe).toBeTypeOf('function')

    // 2) 慢探活尚未返回时，代理请求成功将主机标记为在线
    tracker.markReachable('host-race', { baseUrl: 'http://10.20.30.40:5176' })
    expect(tracker.isHostOnline(hosts[0])).toBe(true)
    expect(changeCount).toBe(1)

    // 3) 迟到的慢探活返回 503 失败：必须被序号守卫丢弃，绝不能覆盖回离线
    resolveSlowProbe({ ok: false, status: 503, json: async () => ({ error: 'starting' }) })
    await slowProbePromise
    expect(tracker.isHostOnline(hosts[0])).toBe(true)
    expect(changeCount).toBe(1)

    // 4) 超过 TTL 后 sweepExpired 将其清理为离线
    nowMs += 31_000
    expect(tracker.sweepExpired(nowMs)).toBe(true)
    expect(tracker.isHostOnline(hosts[0])).toBe(false)

    // 5) reset 后在途探测晚到不会污染状态
    const postResetProbe = tracker.probeAll({ force: true })
    tracker.reset()
    resolveSlowProbe({ ok: true, status: 200, json: async () => ({ instanceId: 'inst-race' }) })
    await postResetProbe
    expect(tracker.isHostOnline(hosts[0])).toBe(false)
  })

  it('broadcasts via per-interface sockets, probes known peer IPs by unicast, and closes all sockets on stop', async () => {
    const { collectInterfaceBroadcastTargets, createLanDiscoveryManager } = await import('../../server/lan-discovery.mjs')

    const fakeInterfaces = () => ({
      lo: [{ family: 'IPv4', internal: true, address: '127.0.0.1', netmask: '255.0.0.0' }],
      wsl: [{ family: 'IPv4', internal: false, address: '172.24.16.1', netmask: '255.255.240.0' }],
      corpWifi: [{ family: 'IPv4', internal: false, address: '10.20.30.40', netmask: '255.255.255.0' }],
      tailscale: [{ family: 'IPv4', internal: false, address: '100.64.10.5', netmask: '255.255.255.255' }],
      publicNic: [{ family: 'IPv4', internal: false, address: '8.8.8.8', netmask: '255.255.255.0' }],
    })

    expect(collectInterfaceBroadcastTargets(fakeInterfaces)).toEqual([
      { address: '172.24.16.1', broadcast: '172.24.31.255' },
      { address: '10.20.30.40', broadcast: '10.20.30.255' },
      { address: '100.64.10.5', broadcast: null },
    ])

    const createdSockets = []
    const createMockSocket = () => {
      const handlers = new Map()
      const record = {
        bindArgs: null,
        broadcastEnabled: false,
        sent: [],
        closed: false,
        on(event, fn) {
          handlers.set(event, fn)
        },
        bind(...args) {
          const cb = typeof args.at(-1) === 'function' ? args.pop() : null
          record.bindArgs = args
          cb?.()
        },
        setBroadcast(flag) {
          record.broadcastEnabled = Boolean(flag)
        },
        send(buf, _offset, _length, port, target, cb) {
          record.sent.push({ payload: JSON.parse(buf.toString('utf8')), port, target })
          cb?.()
        },
        close() {
          record.closed = true
        },
      }
      createdSockets.push(record)
      return record
    }

    const manager = createLanDiscoveryManager({
      discoveryPort: 45176,
      disabled: false,
      getIdentity: () => ({
        instanceId: 'local-inst',
        name: 'Office-Laptop',
        platform: 'Windows',
        version: 'v2.9.0',
        port: 5176,
        discoverable: true,
        allowRequests: true,
      }),
      getKnownPeerTargets: () => ['10.20.31.88', '10.20.30.40', '8.8.8.8'],
      getNetworkInterfaces: fakeInterfaces,
      createSocket: createMockSocket,
    })

    manager.start()

    // 1 个主监听 socket + 2 个具备子网广播能力的私网网卡 sender socket（Tailscale /32 不建广播 sender）
    expect(createdSockets).toHaveLength(3)
    expect(createdSockets[0].bindArgs).toEqual([45176])
    expect(createdSockets[1].bindArgs).toEqual([0, '172.24.16.1'])
    expect(createdSockets[2].bindArgs).toEqual([0, '10.20.30.40'])

    // 办公网卡专属 socket 必须向子网广播和 255.255.255.255 发送 announce 与 probe
    const corpTargets = new Set(createdSockets[2].sent.map((item) => `${item.payload.type}:${item.target}`))
    expect(corpTargets.has('announce:10.20.30.255')).toBe(true)
    expect(corpTargets.has('announce:255.255.255.255')).toBe(true)
    expect(corpTargets.has('probe:10.20.30.255')).toBe(true)

    // 主 socket 向已知跨网段私网主机发送单播 probe，同时跳过本机 IP 与公网 IP
    const mainProbes = createdSockets[0].sent
      .filter((item) => item.payload.type === 'probe')
      .map((item) => item.target)
    expect(mainProbes).toContain('10.20.31.88')
    expect(mainProbes).not.toContain('10.20.30.40')
    expect(mainProbes).not.toContain('8.8.8.8')

    manager.stop()
    expect(createdSockets.every((sock) => sock.closed)).toBe(true)
  })
})
