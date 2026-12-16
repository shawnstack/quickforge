import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  handleTerminalUpgrade: vi.fn(),
}))

vi.mock('../../server/routes/terminal.mjs', () => ({
  handleTerminalUpgrade: mocks.handleTerminalUpgrade,
}))

import { createHttpAccessPolicy } from '../../server/bootstrap/http-access.mjs'

function mockResponse() {
  const headers = {}
  return {
    status: null,
    headers,
    body: '',
    setHeader(name, value) {
      headers[String(name).toLowerCase()] = value
    },
    writeHead(status, extraHeaders = {}) {
      this.status = status
      for (const [k, v] of Object.entries(extraHeaders)) {
        this.setHeader(k, v)
      }
    },
    end(chunk = '') {
      this.body += chunk
    },
  }
}

function fakeSocket() {
  const socket = Object.assign(new EventEmitter(), {
    destroyed: false,
    writes: [],
    write: vi.fn(function (data) {
      this.writes.push(String(data))
      return true
    }),
    destroy: vi.fn(function () {
      this.destroyed = true
    }),
  })
  return socket
}

function fakeInterfaces() {
  return {
    lo: [
      { address: '127.0.0.1', family: 'IPv4', internal: true },
      { address: '::1', family: 'IPv6', internal: true },
    ],
    en0: [
      { address: '192.168.1.50', family: 'IPv4', internal: false },
      { address: 'fe80::1234', family: 'IPv6', internal: false },
    ],
  }
}

describe('http-access security policy', () => {
  const savedAllowRemote = process.env.QUICKFORGE_ALLOW_REMOTE
  const savedAllowedHosts = process.env.QUICKFORGE_ALLOWED_HOSTS

  beforeEach(() => {
    mocks.handleTerminalUpgrade.mockReset()
    delete process.env.QUICKFORGE_ALLOW_REMOTE
    delete process.env.QUICKFORGE_ALLOWED_HOSTS
  })

  afterEach(() => {
    if (savedAllowRemote === undefined) delete process.env.QUICKFORGE_ALLOW_REMOTE
    else process.env.QUICKFORGE_ALLOW_REMOTE = savedAllowRemote
    if (savedAllowedHosts === undefined) delete process.env.QUICKFORGE_ALLOWED_HOSTS
    else process.env.QUICKFORGE_ALLOWED_HOSTS = savedAllowedHosts
  })

  it('rejects DNS rebinding and malformed Host headers even when shareLanEnabled is true', () => {
    const policy = createHttpAccessPolicy({
      host: '0.0.0.0',
      port: 5176,
      vitePort: 5173,
      shareLanEnabled: true,
      getNetworkInterfaces: fakeInterfaces,
    })

    expect(policy.isAllowedRequestHost({ headers: { host: 'evil.example:5176' } })).toBe(false)
    expect(policy.isAllowedRequestHost({ headers: { host: 'user@127.0.0.1:5176' } })).toBe(false)
    expect(policy.isAllowedRequestHost({ headers: { host: 'user:pass@127.0.0.1:5176' } })).toBe(false)
    expect(policy.isAllowedRequestHost({ headers: { host: '127.0.0.1:5176/foo' } })).toBe(false)
    expect(policy.isAllowedRequestHost({ headers: { host: '127.0.0.1:5176?x=1' } })).toBe(false)
    expect(policy.isAllowedRequestHost({ headers: { host: '127.0.0.1:5176#hash' } })).toBe(false)
    expect(policy.isAllowedRequestHost({ headers: { host: '127.0.0.1:5176 ' } })).toBe(false)
    expect(policy.isAllowedRequestHost({ headers: { host: '192.168.1.99:5176' } })).toBe(false)

    expect(policy.isAllowedRequestHost({ headers: { host: 'localhost:5176' } })).toBe(true)
    expect(policy.isAllowedRequestHost({ headers: { host: '127.0.0.1:5176' } })).toBe(true)
    expect(policy.isAllowedRequestHost({ headers: { host: '[::1]:5176' } })).toBe(true)
    expect(policy.isAllowedRequestHost({ headers: { host: '192.168.1.50:5176' } })).toBe(true)
    expect(policy.isAllowedRequestHost({ headers: { host: '[fe80::1234]:5176' } })).toBe(true)
  })

  it('allows explicit QUICKFORGE_ALLOWED_HOSTS hostnames on the bound port', () => {
    process.env.QUICKFORGE_ALLOWED_HOSTS = 'qf.internal.lan, dev.local'
    const policy = createHttpAccessPolicy({
      host: '127.0.0.1',
      port: 5176,
      vitePort: 5173,
      shareLanEnabled: false,
      getNetworkInterfaces: fakeInterfaces,
    })

    expect(policy.isAllowedRequestHost({ headers: { host: 'qf.internal.lan:5176' } })).toBe(true)
    expect(policy.isAllowedRequestHost({ headers: { host: 'dev.local:5176' } })).toBe(true)
    expect(policy.isAllowedRequestHost({ headers: { host: 'other.lan:5176' } })).toBe(false)
  })

  it('blocks cross-site simple POST/PUT/DELETE/PATCH requests with forbidden Origin', () => {
    const policy = createHttpAccessPolicy({
      host: '0.0.0.0',
      port: 5176,
      vitePort: 5173,
      shareLanEnabled: true,
      getNetworkInterfaces: fakeInterfaces,
    })

    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const res = mockResponse()
      const blocked = policy.applyCorsAndPreflight(
        {
          method,
          headers: {
            host: '127.0.0.1:5176',
            origin: 'https://evil.example',
            'content-type': 'text/plain',
          },
        },
        res,
      )
      expect(blocked).toBe(true)
      expect(res.status).toBe(403)
      expect(JSON.parse(res.body)).toEqual({ error: 'Forbidden origin' })
    }
  })

  it('allows same-origin local/LAN/Vite POST requests and origin-less CLI requests', () => {
    const policy = createHttpAccessPolicy({
      host: '0.0.0.0',
      port: 5176,
      vitePort: 5173,
      shareLanEnabled: true,
      getNetworkInterfaces: fakeInterfaces,
    })

    for (const origin of [
      undefined,
      'http://127.0.0.1:5176',
      'http://localhost:5176',
      'http://[::1]:5176',
      'http://192.168.1.50:5176',
      'http://127.0.0.1:5173',
    ]) {
      const res = mockResponse()
      const headers = origin ? { host: '127.0.0.1:5176', origin } : { host: '127.0.0.1:5176' }
      const blocked = policy.applyCorsAndPreflight({ method: 'POST', headers }, res)
      expect(blocked).toBe(false)
      expect(res.status).toBeNull()
    }
  })

  it('rejects WebSocket upgrades with forbidden Origin and allows local/LAN same-origin upgrades', () => {
    const policy = createHttpAccessPolicy({
      host: '0.0.0.0',
      port: 5176,
      vitePort: 5173,
      shareLanEnabled: true,
      getNetworkInterfaces: fakeInterfaces,
    })

    const evilSocket = fakeSocket()
    policy.handleUpgrade(
      {
        url: '/api/terminal/sessions/s1/ws',
        headers: { host: '127.0.0.1:5176', origin: 'https://evil.example' },
        socket: { remoteAddress: '127.0.0.1' },
      },
      evilSocket,
      Buffer.alloc(0),
    )
    expect(evilSocket.writes[0]).toContain('403 Forbidden')
    expect(evilSocket.destroy).toHaveBeenCalledTimes(1)
    expect(mocks.handleTerminalUpgrade).not.toHaveBeenCalled()

    const localSocket = fakeSocket()
    policy.handleUpgrade(
      {
        url: '/api/terminal/sessions/s1/ws',
        headers: { host: '127.0.0.1:5176', origin: 'http://127.0.0.1:5176' },
        socket: { remoteAddress: '127.0.0.1' },
      },
      localSocket,
      Buffer.alloc(0),
    )
    expect(localSocket.destroy).not.toHaveBeenCalled()
    expect(mocks.handleTerminalUpgrade).toHaveBeenCalledTimes(1)

    const lanSocket = fakeSocket()
    policy.handleUpgrade(
      {
        url: '/api/terminal/sessions/s1/ws',
        headers: { host: '192.168.1.50:5176', origin: 'http://192.168.1.50:5176' },
        socket: { remoteAddress: '192.168.1.22' },
      },
      lanSocket,
      Buffer.alloc(0),
    )
    expect(lanSocket.destroy).not.toHaveBeenCalled()
    expect(mocks.handleTerminalUpgrade).toHaveBeenCalledTimes(2)
  })
})
