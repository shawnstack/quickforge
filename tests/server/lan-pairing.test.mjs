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
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'quickforge-lan-pairing-'))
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

describe('LAN pairing service (strict one-way)', () => {
  it('defaults to discoverable=false and blocks incoming requests until enabled', async () => {
    const pairing = await import('../../server/lan-pairing-service.mjs')
    const initial = pairing.readLanPairingState({ port: 5176 })
    expect(initial.config.discoverable).toBe(false)
    expect(initial.config.allowRequests).toBe(true)

    expect(() => pairing.getLocalPairingIdentity({ port: 5176 })).toThrow(/disabled/i)
    expect(() => pairing.createIncomingPairRequest({
      instanceId: 'peer-a',
      name: 'Studio-Win',
      platform: 'Windows',
    }, { remoteAddress: '192.168.1.42' })).toThrow(/disabled/i)
  })

  it('completes one-way approval, issues a single-claim token, and immediately invalidates on revoke or disable', async () => {
    const pairing = await import('../../server/lan-pairing-service.mjs')
    pairing.updateLanPairingConfig({ discoverable: true, allowRequests: true, deviceName: 'MacBook-Pro' })

    const created = pairing.createIncomingPairRequest({
      instanceId: 'peer-a',
      name: 'Studio-Win',
      platform: 'Windows',
      version: 'v2.4.0',
    }, { remoteAddress: '192.168.1.42' })

    expect(created.requestId).toBeTruthy()
    expect(created.sasCode).toMatch(/^\d{2}-\d{2}$/)
    expect(created.claimSecret).toBeTruthy()

    // 同一来源不允许重复并发排队
    expect(() => pairing.createIncomingPairRequest({
      instanceId: 'peer-a',
      name: 'Studio-Win',
      platform: 'Windows',
    }, { remoteAddress: '192.168.1.42' })).toThrow(/already pending/i)

    // 错误 claimSecret 被拒
    expect(() => pairing.readIncomingPairRequestStatus(created.requestId, 'wrong-secret')).toThrow(/Invalid pairing claim secret/i)

    // 主机批准并重命名备注
    const afterApprove = pairing.approveIncomingPairRequest(created.requestId, {
      deviceName: '台式工作站',
      ttlHours: null,
    })
    expect(afterApprove.incomingRequests).toHaveLength(0)
    expect(afterApprove.authorizedClients).toHaveLength(1)
    expect(afterApprove.authorizedClients[0]).toMatchObject({
      peerInstanceId: 'peer-a',
      deviceName: '台式工作站',
      address: '192.168.1.42',
      expiresAt: null,
    })
    // 严格单向：批准对方访问本机，绝不会自动把对方加入本机的 connectedHosts
    expect(afterApprove.connectedHosts).toHaveLength(0)

    // 发起方一次性领取令牌
    const claimed = pairing.claimApprovedPairRequest(created.requestId, created.claimSecret)
    expect(claimed.ok).toBe(true)
    expect(claimed.token.startsWith('pair.')).toBe(true)
    expect(claimed.host.name).toBe('MacBook-Pro')

    // 二次领取必须失败（一次性消费）
    expect(() => pairing.claimApprovedPairRequest(created.requestId, created.claimSecret)).toThrow()

    // 验签通过
    expect(pairing.verifyLanPairedClientToken(claimed.token)).toBe(true)

    // 关闭 discoverable 后令牌立即失效，重新开启后恢复
    pairing.updateLanPairingConfig({ discoverable: false })
    expect(pairing.verifyLanPairedClientToken(claimed.token)).toBe(false)
    pairing.updateLanPairingConfig({ discoverable: true })
    expect(pairing.verifyLanPairedClientToken(claimed.token)).toBe(true)

    // 撤销后立即永久失效
    pairing.revokeAuthorizedClient(afterApprove.authorizedClients[0].id)
    expect(pairing.verifyLanPairedClientToken(claimed.token)).toBe(false)
  })

  it('enforces rejection cooldown, 10-minute mute, unmute, and caller cancellation', async () => {
    const pairing = await import('../../server/lan-pairing-service.mjs')
    pairing.updateLanPairingConfig({ discoverable: true, allowRequests: true })

    // 1) 普通拒绝触发 60s 冷却
    const first = pairing.createIncomingPairRequest({
      instanceId: 'peer-1',
      name: 'Node-1',
    }, { remoteAddress: '192.168.1.50' })
    pairing.rejectIncomingPairRequest(first.requestId)
    expect(() => pairing.createIncomingPairRequest({
      instanceId: 'peer-1',
      name: 'Node-1',
    }, { remoteAddress: '192.168.1.50' })).toThrow(/wait \d+s/i)

    // 2) 拒绝并静默 10 分钟，可查可解除
    const second = pairing.createIncomingPairRequest({
      instanceId: 'peer-2',
      name: 'Node-2',
    }, { remoteAddress: '192.168.1.51' })
    const afterMute = pairing.rejectIncomingPairRequest(second.requestId, { muteMinutes: 10 })
    expect(afterMute.mutedPeers).toHaveLength(1)
    expect(afterMute.mutedPeers[0].peerInstanceId).toBe('peer-2')
    expect(() => pairing.createIncomingPairRequest({
      instanceId: 'peer-2',
      name: 'Node-2',
    }, { remoteAddress: '192.168.1.51' })).toThrow(/muted/i)

    // 解除静默后可重新发起
    const afterUnmute = pairing.unmuteLanPeer(afterMute.mutedPeers[0].key)
    expect(afterUnmute.mutedPeers).toHaveLength(0)
    const third = pairing.createIncomingPairRequest({
      instanceId: 'peer-2',
      name: 'Node-2',
    }, { remoteAddress: '192.168.1.51' })
    expect(third.requestId).toBeTruthy()

    // 3) 发起方取消后请求立即离开待审队列
    const cancelRes = pairing.cancelIncomingPairRequest(third.requestId, third.claimSecret)
    expect(cancelRes).toMatchObject({ ok: true, status: 'cancelled' })
    expect(pairing.readLanPairingState({ port: 5176 }).incomingRequests).toHaveLength(0)
  })

  it('renames connected hosts and authorized clients via service and PATCH routes without invalidating tokens', async () => {
    const pairing = await import('../../server/lan-pairing-service.mjs')
    const { handleLanPairingRoutes } = await import('../../server/routes/lan-pairing.mjs')
    const { createLanPairingRepository } = await import('../../server/sqlite/lan-pairing-repository.mjs')
    const { getSqliteStorage } = await import('../../server/sqlite/database.mjs')

    pairing.updateLanPairingConfig({ discoverable: true, allowRequests: true, deviceName: 'Office-PC' })
    const created = pairing.createIncomingPairRequest({
      instanceId: 'peer-rename-1',
      name: 'Old-Client',
      platform: 'macOS',
    }, { remoteAddress: '192.168.1.77' })
    const approved = pairing.approveIncomingPairRequest(created.requestId, { deviceName: 'Initial-Client', ttlHours: null })
    const clientId = approved.authorizedClients[0].id
    const claimed = pairing.claimApprovedPairRequest(created.requestId, created.claimSecret)
    expect(pairing.verifyLanPairedClientToken(claimed.token)).toBe(true)

    const repo = createLanPairingRepository(getSqliteStorage())
    const host = repo.upsertConnectedHost({
      peerInstanceId: 'remote-rename-host',
      name: 'Old-Host',
      platform: 'Linux',
      baseUrl: 'http://192.168.1.88:5176',
      token: 'pair.host-token',
    })

    // 非本机请求禁止修改别名
    await expect(
      handleLanPairingRoutes(
        mockRequest('PATCH', { name: 'Hacked' }),
        mockResponse(),
        new URL(`http://localhost/api/lan-access/pairing/hosts/${host.id}`),
        { isLocalRequest: false, port: 5176 },
      ),
    ).rejects.toMatchObject({ statusCode: 403 })

    // 空白别名返回 400
    await expect(
      handleLanPairingRoutes(
        mockRequest('PATCH', { name: '   ' }),
        mockResponse(),
        new URL(`http://localhost/api/lan-access/pairing/hosts/${host.id}`),
        { isLocalRequest: true, port: 5176 },
      ),
    ).rejects.toMatchObject({ statusCode: 400 })

    // 不存在的 ID 返回 404
    await expect(
      handleLanPairingRoutes(
        mockRequest('PATCH', { deviceName: 'Ghost' }),
        mockResponse(),
        new URL('http://localhost/api/lan-access/pairing/clients/non-existent'),
        { isLocalRequest: true, port: 5176 },
      ),
    ).rejects.toMatchObject({ statusCode: 404 })

    // 正常修改可连接电脑别名
    const renameHostRes = mockResponse()
    const hostHandled = await handleLanPairingRoutes(
      mockRequest('PATCH', { name: '  研发构建机  ' }),
      renameHostRes,
      new URL(`http://localhost/api/lan-access/pairing/hosts/${host.id}`),
      { isLocalRequest: true, port: 5176 },
    )
    expect(hostHandled).toBe(true)
    expect(renameHostRes.status).toBe(200)
    const hostPayload = JSON.parse(renameHostRes.body)
    expect(hostPayload.ok).toBe(true)
    expect(hostPayload.connectedHosts.find((item) => item.id === host.id)?.name).toBe('研发构建机')

    // 正常修改已授权设备别名，且原有令牌继续有效
    const renameClientRes = mockResponse()
    const clientHandled = await handleLanPairingRoutes(
      mockRequest('PATCH', { deviceName: '  主力 MacBook  ' }),
      renameClientRes,
      new URL(`http://localhost/api/lan-access/pairing/clients/${clientId}`),
      { isLocalRequest: true, port: 5176 },
    )
    expect(clientHandled).toBe(true)
    expect(renameClientRes.status).toBe(200)
    const clientPayload = JSON.parse(renameClientRes.body)
    expect(clientPayload.ok).toBe(true)
    expect(clientPayload.authorizedClients.find((item) => item.id === clientId)?.deviceName).toBe('主力 MacBook')
    expect(pairing.verifyLanPairedClientToken(claimed.token)).toBe(true)
  })
})

describe('LAN proxy forwarding & revocation feedback', () => {
  it('forwards local requests with paired token cookie, blocks /api/lan-access, and marks host revoked on 401', async () => {
    let allowUpstreamToken = true
    let receivedCookie = ''
    const upstream = createServer((req, res) => {
      receivedCookie = String(req.headers.cookie || '')
      if (!allowUpstreamToken) {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'LAN authentication required' }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: true, path: req.url }))
    })

    await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve))
    const upstreamPort = upstream.address().port

    try {
      const { createLanPairingRepository } = await import('../../server/sqlite/lan-pairing-repository.mjs')
      const { getSqliteStorage } = await import('../../server/sqlite/database.mjs')
      const { handleLanProxyApi } = await import('../../server/lan-proxy.mjs')
      const pairing = await import('../../server/lan-pairing-service.mjs')

      const repo = createLanPairingRepository(getSqliteStorage())
      const host = repo.upsertConnectedHost({
        peerInstanceId: 'remote-mac',
        name: 'MacBook-Pro',
        platform: 'macOS',
        baseUrl: `http://127.0.0.1:${upstreamPort}`,
        token: 'pair.secret-token-value',
      })

      // 1) 非本机请求被拒
      const nonLocalRes = mockResponse()
      await handleLanProxyApi(
        mockRequest('GET', undefined, {}, '192.168.1.99'),
        nonLocalRes,
        new URL(`http://localhost/api/lan-proxy/${host.id}/api/project`),
        { isLocalRequest: false, allowLoopback: true },
      )
      expect(nonLocalRes.status).toBe(403)

      // 2) 禁止代理对方的 /api/lan-access/*
      const forbiddenRes = mockResponse()
      await handleLanProxyApi(
        mockRequest('GET'),
        forbiddenRes,
        new URL(`http://localhost/api/lan-proxy/${host.id}/api/lan-access/pairing/state`),
        { isLocalRequest: true, allowLoopback: true },
      )
      expect(forbiddenRes.status).toBe(403)

      // 3) 正常转发业务 API 并注入配对令牌 Cookie，同时联动标记该主机在线
      expect(pairing.readLanPairingState({ port: 5176 }).connectedHosts.find((h) => h.id === host.id)?.online).toBe(false)
      const okRes = mockResponse()
      await handleLanProxyApi(
        mockRequest('GET'),
        okRes,
        new URL(`http://localhost/api/lan-proxy/${host.id}/api/project?foo=1`),
        { isLocalRequest: true, allowLoopback: true },
      )
      expect(okRes.status).toBe(200)
      expect(JSON.parse(okRes.body)).toEqual({ ok: true, path: '/api/project?foo=1' })
      expect(receivedCookie).toBe('qf_lan_access=pair.secret-token-value')
      expect(pairing.readLanPairingState({ port: 5176 }).connectedHosts.find((h) => h.id === host.id)?.online).toBe(true)

      // 4) 对方撤销令牌返回 401 -> 代理自动标记主机 revoked 并回传 x-quickforge-lan-host-revoked: 1
      allowUpstreamToken = false
      const revokedRes = mockResponse()
      await handleLanProxyApi(
        mockRequest('GET'),
        revokedRes,
        new URL(`http://localhost/api/lan-proxy/${host.id}/api/project`),
        { isLocalRequest: true, allowLoopback: true },
      )
      expect(revokedRes.status).toBe(401)
      expect(revokedRes.headers['x-quickforge-lan-host-revoked']).toBe('1')
      const stateAfter = pairing.readLanPairingState({ port: 5176 })
      expect(stateAfter.connectedHosts.find((h) => h.id === host.id)?.status).toBe('revoked')
      expect(stateAfter.connectedHosts.find((h) => h.id === host.id)?.online).toBe(false)
    } finally {
      await new Promise((resolve) => upstream.close(resolve))
    }
  })

  it('forwards real HTTP POST/PUT/DELETE requests with bodies without prematurely aborting on req close', async () => {
    const upstream = createServer((req, res) => {
      const chunks = []
      req.on('data', (chunk) => chunks.push(chunk))
      req.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8')
        // 故意延迟响应，确保代理侧 req 的 end/close 早于上游响应到达（复现 Node 16+ req.close 竞态）
        setTimeout(() => {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            method: req.method,
            url: req.url,
            cookie: req.headers.cookie || '',
            body: rawBody ? JSON.parse(rawBody) : null,
          }))
        }, 30)
      })
    })

    const { createLanPairingRepository } = await import('../../server/sqlite/lan-pairing-repository.mjs')
    const { getSqliteStorage } = await import('../../server/sqlite/database.mjs')
    const { handleLanProxyApi } = await import('../../server/lan-proxy.mjs')

    await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve))
    const upstreamPort = upstream.address().port

    const proxyServer = createServer((req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1')
      void handleLanProxyApi(req, res, url, { isLocalRequest: true, allowLoopback: true })
    })
    await new Promise((resolve) => proxyServer.listen(0, '127.0.0.1', resolve))
    const proxyPort = proxyServer.address().port

    try {
      const repo = createLanPairingRepository(getSqliteStorage())
      const host = repo.upsertConnectedHost({
        peerInstanceId: 'remote-post-test',
        name: 'HUAWEI-MateBook-Pro',
        platform: 'macOS',
        baseUrl: `http://127.0.0.1:${upstreamPort}`,
        token: 'pair.post-token',
      })

      const postRes = await fetch(`http://127.0.0.1:${proxyPort}/api/lan-proxy/${host.id}/api/agents/sess-1`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scope: 'project', prompt: 'hello remote' }),
      })
      expect(postRes.status).toBe(200)
      expect(await postRes.json()).toEqual({
        method: 'POST',
        url: '/api/agents/sess-1',
        cookie: 'qf_lan_access=pair.post-token',
        body: { scope: 'project', prompt: 'hello remote' },
      })

      const putRes = await fetch(`http://127.0.0.1:${proxyPort}/api/lan-proxy/${host.id}/api/storage/sessions-metadata/key/sess-1`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Updated' }),
      })
      expect(putRes.status).toBe(200)
      expect(await putRes.json()).toMatchObject({ method: 'PUT', body: { title: 'Updated' } })

      const delRes = await fetch(`http://127.0.0.1:${proxyPort}/api/lan-proxy/${host.id}/api/agents/sess-1/lease`, {
        method: 'DELETE',
      })
      expect(delRes.status).toBe(200)
      expect(await delRes.json()).toMatchObject({ method: 'DELETE', body: null })
    } finally {
      await new Promise((resolve) => proxyServer.close(resolve))
      await new Promise((resolve) => upstream.close(resolve))
    }
  })
})
