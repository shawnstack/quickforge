import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

let tmpDir
let previousDataDir

function request(method, body, headers = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = method
  req.headers = headers
  req.socket = { remoteAddress: '192.168.1.30' }
  return req
}

function response() {
  return {
    status: undefined,
    body: '',
    headers: {},
    setHeader(name, value) { this.headers[String(name).toLowerCase()] = value },
    writeHead(status, headers = {}) {
      this.status = status
      for (const [name, value] of Object.entries(headers)) this.setHeader(name, value)
    },
    end(body = '') { this.body += body },
  }
}

beforeEach(async () => {
  previousDataDir = process.env.QUICKFORGE_DATA_DIR
  tmpDir = await mkdtemp(path.join(os.tmpdir(), 'quickforge-lan-access-route-'))
  process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
  vi.resetModules()
  const databaseModule = await import('../../../server/sqlite/database.mjs')
  await databaseModule.initializeSqliteStorage({ databasePath: path.join(tmpDir, 'state.sqlite3') })
  const service = await import('../../../server/lan-access-service.mjs')
  service.initializeLanAccessService()
})

afterEach(async () => {
  const { closeSqliteStorage } = await import('../../../server/sqlite/database.mjs')
  await closeSqliteStorage()
  const { flushLogger } = await import('../../../server/utils/logger.mjs')
  flushLogger()
  if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
  else process.env.QUICKFORGE_DATA_DIR = previousDataDir
  await rm(tmpDir, { recursive: true, force: true })
})

describe('LAN access routes', () => {
  it('records device metadata and lets only the local host revoke a selected session', async () => {
    const store = await import('../../../server/lan-access-store.mjs')
    const { handleLanAccessApi } = await import('../../../server/routes/lan-access.mjs')
    await store.updateLanAccessSettings({ enabled: true, password: 'password123', sessionTtlHours: 12 })

    const unlockReq = request('POST', { password: 'password123' }, { 'user-agent': 'Route Test Browser' })
    const unlockRes = response()
    await handleLanAccessApi(unlockReq, unlockRes, new URL('http://localhost/api/lan-access/unlock'), { isLocalRequest: false, port: 5176 })
    expect(unlockRes.status).toBe(200)
    expect(unlockRes.headers['set-cookie']).toContain('qf_lan_access=')

    const statusRes = response()
    await handleLanAccessApi(request('GET'), statusRes, new URL('http://localhost/api/lan-access/status'), { isLocalRequest: true, port: 5176 })
    const status = JSON.parse(statusRes.body)
    expect(status.activeDevices[0]).toMatchObject({ address: '192.168.1.30', userAgent: 'Route Test Browser' })

    await expect(handleLanAccessApi(
      request('POST', { id: status.activeDevices[0].id }),
      response(),
      new URL('http://localhost/api/lan-access/revoke'),
      { isLocalRequest: false, port: 5176 },
    )).rejects.toMatchObject({ statusCode: 403 })

    const revokeRes = response()
    await handleLanAccessApi(
      request('POST', { id: status.activeDevices[0].id }),
      revokeRes,
      new URL('http://localhost/api/lan-access/revoke'),
      { isLocalRequest: true, port: 5176 },
    )
    expect(JSON.parse(revokeRes.body)).toMatchObject({ ok: true, activeTokenCount: 0, activeDevices: [] })
  })

  it('keeps active devices and token valid when only updating sessionTtlHours', async () => {
    const store = await import('../../../server/lan-access-store.mjs')
    const { handleLanAccessApi } = await import('../../../server/routes/lan-access.mjs')
    await store.updateLanAccessSettings({ enabled: true, password: 'password123', sessionTtlHours: 12 })

    const unlockRes = response()
    await handleLanAccessApi(
      request('POST', { password: 'password123' }, { 'user-agent': 'TTL Test Browser' }),
      unlockRes,
      new URL('http://localhost/api/lan-access/unlock'),
      { isLocalRequest: false, port: 5176 },
    )
    const tokenMatch = String(unlockRes.headers['set-cookie'] || '').match(/qf_lan_access=([^;]+)/)
    const token = decodeURIComponent(tokenMatch?.[1] || '')
    expect(await store.verifyLanAccessToken(token)).toBe(true)

    const settingsRes = response()
    await handleLanAccessApi(
      request('PUT', { enabled: true, sessionTtlHours: 48 }),
      settingsRes,
      new URL('http://localhost/api/lan-access/settings'),
      { isLocalRequest: true, port: 5176 },
    )

    expect(settingsRes.status).toBe(200)
    expect(JSON.parse(settingsRes.body)).toMatchObject({
      enabled: true,
      sessionTtlHours: 48,
      activeTokenCount: 1,
    })
    expect(await store.verifyLanAccessToken(token)).toBe(true)
  })
})
