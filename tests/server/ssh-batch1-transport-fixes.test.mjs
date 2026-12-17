import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHmac, randomBytes } from 'node:crypto'
import { Readable } from 'node:stream'
import { sshExec } from '../../server/ssh/ssh-exec.mjs'
import { createSshSecretStore } from '../../server/ssh/secret-store.mjs'
import { verifyKnownHostKey, appendKnownHostKey, computeHostKeyFingerprint } from '../../server/ssh/known-hosts.mjs'
import { downloadRuntimeOnRemote, uploadRuntimeFromLocalCache, RUNTIME_SHA256 } from '../../server/ssh/runtime-downloader.mjs'
import { probeRemoteHost, deployAndStartRemoteDaemon } from '../../server/ssh/runtime-bootstrap.mjs'

function makeFakeSshKeyBlob(keyType = 'ssh-ed25519', seed = 'a') {
  const typeBuf = Buffer.from(keyType, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(typeBuf.length, 0)
  return Buffer.concat([lenBuf, typeBuf, Buffer.from(seed.repeat(32), 'utf8')])
}

function makeHashedKnownHostToken(hostPattern) {
  const salt = randomBytes(20)
  const digest = createHmac('sha1', salt).update(hostPattern, 'utf8').digest()
  return `|1|${salt.toString('base64')}|${digest.toString('base64')}`
}

function makeFakeExecStream(stdout, code = 0, stderr = '') {
  const emitter = new EventEmitter()
  emitter.stderr = new EventEmitter()
  emitter.close = vi.fn()
  emitter.destroy = vi.fn()
  setImmediate(() => {
    if (stdout) emitter.emit('data', Buffer.from(stdout))
    if (stderr) emitter.stderr.emit('data', Buffer.from(stderr))
    emitter.emit('close', code)
  })
  return emitter
}

function makeDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeMockConn() {
  const conn = new EventEmitter()
  conn.end = vi.fn()
  return conn
}

function makeJumpChainFixture(tmpDir, failHost = null) {
  const createdClients = []

  class MockSshClient extends EventEmitter {
    constructor() {
      super()
      this.ended = false
      createdClients.push(this)
    }

    connect(cfg) {
      if (failHost && cfg.host === failHost) {
        setImmediate(() => this.emit('error', new Error('Target refused')))
        return
      }
      setImmediate(() => this.emit('ready'))
    }

    forwardOut(_srcIp, _srcPort, _dstIp, _dstPort, cb) {
      const stream = new EventEmitter()
      stream.close = vi.fn()
      stream.destroy = vi.fn()
      setImmediate(() => cb(null, stream))
    }

    end() {
      this.ended = true
    }
  }

  const hosts = new Map([
    ['j1', { id: 'j1', name: 'Jump1', host: '10.0.0.1', port: 22, username: 'u1', authType: 'agent' }],
    ['j2', { id: 'j2', name: 'Jump2', host: '10.0.0.2', port: 22, username: 'u2', authType: 'agent', jumpHostId: 'j1' }],
    ['target', { id: 'target', name: 'Target', host: '10.0.0.3', port: 22, username: 'u3', authType: 'agent', jumpHostId: 'j2' }],
  ])
  const deps = {
    hostStore: { getHost: async (id) => hosts.get(id) || null, getSecret: async () => null },
    knownHostsPath: path.join(tmpDir, 'known_hosts'),
    autoAcceptUnknownHostKey: true,
    pushLog: () => {},
    requestHostKeyConfirmation: async () => true,
  }
  return { MockSshClient, createdClients, hosts, deps }
}

function makeMockRpc() {
  return {
    onNotification: () => {},
    onClose: () => {},
    isClosed: () => false,
    close: vi.fn(),
    call: vi.fn(async (method) => (method === 'system.inspect' ? { platform: 'linux', arch: 'x64', nodeVersion: 'v22.14.0' } : { ok: true })),
  }
}

describe('Remote-SSH batch 1 regression fixes', () => {
  let tmpDir

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-ssh-batch1-'))
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    vi.resetModules()
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  describe('P0-2: dialer and connection-manager transport error safety and disconnect epoch', () => {
    it('attaches persistent error listeners on conn and full multi-hop jump chain before dialSshClient returns', async () => {
      const { MockSshClient, createdClients, hosts, deps } = makeJumpChainFixture(tmpDir)
      vi.resetModules()
      vi.doMock('ssh2', () => ({ default: { Client: MockSshClient }, Client: MockSshClient }))
      const { dialSshClient } = await import('../../server/ssh/dialer.mjs')

      const result = await dialSshClient(hosts.get('target'), { error: null, errorCode: null }, deps)
      expect(createdClients).toHaveLength(3)
      expect(result.jumpConns).toHaveLength(2)
      expect(result.jumpConns).toContain(createdClients[0])
      expect(result.jumpConns).toContain(createdClients[1])
      expect(result.conn).toBe(createdClients[2])

      for (const client of createdClients) {
        expect(client.listenerCount('error')).toBeGreaterThan(0)
        expect(() => client.emit('error', new Error('ECONNRESET during bootstrap'))).not.toThrow()
      }
    })

    it('closes all upstream jump connections when a later hop fails in dialSshClient', async () => {
      const { MockSshClient, createdClients, hosts, deps } = makeJumpChainFixture(tmpDir, '10.0.0.3')
      vi.resetModules()
      vi.doMock('ssh2', () => ({ default: { Client: MockSshClient }, Client: MockSshClient }))
      const { dialSshClient } = await import('../../server/ssh/dialer.mjs')

      await expect(dialSshClient(hosts.get('target'), { error: null, errorCode: null }, deps))
        .rejects.toThrow('Target refused')

      expect(createdClients).toHaveLength(3)
      expect(createdClients.every((c) => c.ended)).toBe(true)
    })

    it('aborts in-flight connect on disconnect without reviving host, closes late conn and jump chain, and rejects pending challenge', async () => {
      const dialDeferred = makeDeferred()
      const bootstrapDeferred = makeDeferred()
      const lateConn = makeMockConn()
      const lateJump1 = makeMockConn()
      const lateJump2 = makeMockConn()
      let capturedRequestChallenge = null

      vi.resetModules()
      vi.doMock('../../server/ssh/dialer.mjs', () => ({
        dialSshClient: vi.fn(async (hostProfile, state, deps) => {
          if (hostProfile.id === 'host-challenge') {
            capturedRequestChallenge = deps.requestHostKeyConfirmation
            await deps.requestHostKeyConfirmation(
              state,
              hostProfile,
              { keyType: 'ssh-ed25519', fingerprint: 'SHA256:test' },
              makeFakeSshKeyBlob('ssh-ed25519', 'C'),
            )
            return { conn: lateConn, jumpConn: lateJump2, jumpConns: [lateJump2, lateJump1] }
          }
          if (hostProfile.id === 'host-bootstrap') {
            return { conn: lateConn, jumpConn: lateJump2, jumpConns: [lateJump2, lateJump1] }
          }
          return dialDeferred.promise
        }),
      }))
      vi.doMock('../../server/ssh/runtime-bootstrap.mjs', () => ({
        deployAndStartRemoteDaemon: vi.fn(async () => bootstrapDeferred.promise),
        openDaemonStream: vi.fn(async () => new EventEmitter()),
      }))
      vi.doMock('../../server/ssh/rpc-client.mjs', () => ({ createRemoteRpcClient: vi.fn(makeMockRpc) }))

      const { createSshConnectionManager } = await import('../../server/ssh/connection-manager.mjs')
      const hosts = new Map([
        ['host-dial', { id: 'host-dial', name: 'DialHost', host: '10.1.0.1', port: 22, username: 'dev', authType: 'agent' }],
        ['host-challenge', { id: 'host-challenge', name: 'ChalHost', host: '10.1.0.2', port: 22, username: 'dev', authType: 'agent' }],
        ['host-bootstrap', { id: 'host-bootstrap', name: 'BootHost', host: '10.1.0.3', port: 22, username: 'dev', authType: 'agent' }],
      ])
      const manager = createSshConnectionManager({
        hostStore: { getHost: async (id) => hosts.get(id) || null, getSecret: async () => null },
        knownHostsPath: path.join(tmpDir, 'known_hosts'),
        disableAutoReconnect: true,
      })

      const connectPromise = manager.ensureConnected('host-dial')
      await new Promise((r) => setImmediate(r))
      await manager.disconnect('host-dial')
      dialDeferred.resolve({ conn: lateConn, jumpConn: lateJump2, jumpConns: [lateJump2, lateJump1] })
      await expect(connectPromise).rejects.toThrow()
      expect(lateConn.end).toHaveBeenCalled()
      expect(lateJump1.end).toHaveBeenCalled()
      expect(lateJump2.end).toHaveBeenCalled()
      expect(manager.getStatus('host-dial').status).toBe('disconnected')

      const chalPromise = manager.ensureConnected('host-challenge')
      await new Promise((r) => setImmediate(r))
      expect(capturedRequestChallenge).toBeTruthy()
      expect(manager.listPendingChallenges().filter((c) => c.hostId === 'host-challenge')).toHaveLength(1)
      await manager.disconnect('host-challenge')
      await expect(chalPromise).rejects.toThrow()
      expect(manager.listPendingChallenges().filter((c) => c.hostId === 'host-challenge')).toHaveLength(0)
      expect(manager.getStatus('host-challenge').status).toBe('disconnected')

      const bootPromise = manager.ensureConnected('host-bootstrap')
      await new Promise((r) => setImmediate(r))
      expect(() => lateConn.emit('error', new Error('TCP RST during bootstrap'))).not.toThrow()
      bootstrapDeferred.reject(new Error('bootstrap failed'))
      await expect(bootPromise).rejects.toThrow('bootstrap failed')
      expect(lateJump1.end).toHaveBeenCalled()
      expect(lateJump2.end).toHaveBeenCalled()
      await manager.shutdownAll()
    })

    it('prevents a stale slow connection from overwriting a newer successful reconnection', async () => {
      const slowDial = makeDeferred()
      const fastDial = makeDeferred()
      const slowConn = makeMockConn()
      const fastConn = makeMockConn()
      let dialCalls = 0

      vi.resetModules()
      vi.doMock('../../server/ssh/dialer.mjs', () => ({
        dialSshClient: vi.fn(async () => ((dialCalls += 1) === 1 ? slowDial.promise : fastDial.promise)),
      }))
      vi.doMock('../../server/ssh/runtime-bootstrap.mjs', () => ({
        deployAndStartRemoteDaemon: vi.fn(async () => ({
          reused: false, hash: 'h1', pid: 123, transport: 'uds', socketPath: '/tmp/s.sock', port: null, token: 'tok', nodeBin: '/usr/bin/node',
        })),
        openDaemonStream: vi.fn(async () => new EventEmitter()),
      }))
      vi.doMock('../../server/ssh/rpc-client.mjs', () => ({ createRemoteRpcClient: vi.fn(makeMockRpc) }))

      const { createSshConnectionManager } = await import('../../server/ssh/connection-manager.mjs')
      const manager = createSshConnectionManager({
        hostStore: {
          getHost: async () => ({ id: 'h-race', name: 'RaceHost', host: '10.2.0.1', port: 22, username: 'dev', authType: 'agent' }),
          getSecret: async () => null,
        },
        knownHostsPath: path.join(tmpDir, 'known_hosts'),
        disableAutoReconnect: true,
      })

      const attempt1 = manager.ensureConnected('h-race')
      await new Promise((r) => setImmediate(r))
      await manager.disconnect('h-race')

      const attempt2 = manager.ensureConnected('h-race')
      fastDial.resolve({ conn: fastConn, jumpConn: null, jumpConns: [] })
      const res2 = await attempt2
      expect(res2.conn).toBe(fastConn)
      expect(manager.getStatus('h-race').status).toBe('ready')

      slowDial.resolve({ conn: slowConn, jumpConn: null, jumpConns: [] })
      await expect(attempt1).rejects.toThrow()
      expect(slowConn.end).toHaveBeenCalled()
      expect(fastConn.end).not.toHaveBeenCalled()
      expect(manager.getStatus('h-race').status).toBe('ready')
      await manager.shutdownAll()
    })
  })

  describe('P0-3: shell quoting on reuse, SHA-256 fallback without silent skip, and sshExec timeout cleanup', () => {
    it('shell-quotes probe.nodeBin in the daemon reuse path and requires non-empty TOKEN/PID during startup polling', async () => {
      const injectedNodeBin = '/tmp/evil"; touch /tmp/pwned; #'
      const executedCommands = []

      const fakeConn = {
        exec: (cmd, cb) => {
          executedCommands.push(cmd)
          if (executedCommands.length === 1) {
            cb(null, makeFakeExecStream(
              `HOME=/home/dev\nUNAME_S=Linux\nUNAME_M=x86_64\nGLIBC_VER=2.31\nNODE_BIN=${injectedNodeBin}\nNODE_VER=v16.14.0\nRUNNING=1\nPID=4242\nPORT=\nHAS_SOCK=1\nHAS_TOKEN=1\nHAS_BUNDLE=1\n`,
            ))
            return
          }
          cb(null, makeFakeExecStream('/home/dev/.quickforge-server/runtime/node-v22.14.0/bin/node\n'))
        },
        sftp: (cb) => cb(null, { readFile: (_p, _enc, rcb) => rcb(null, 'secret-token-value\n'), end: () => {} }),
      }

      const info = await deployAndStartRemoteDaemon(
        fakeConn,
        { id: 'h1', autoInstallRuntime: false },
        { bundle: { hash: 'abc123', bytes: 100, buffer: Buffer.from('x') } },
      )
      expect(info.reused).toBe(true)
      expect(executedCommands[1]).not.toContain(`"${injectedNodeBin}"`)
      expect(executedCommands[1]).toContain(`'${injectedNodeBin}'`)

      const startCommands = []
      const fakeStartConn = {
        exec: (cmd, cb) => {
          startCommands.push(cmd)
          if (startCommands.length === 1) {
            cb(null, makeFakeExecStream(
              'HOME=/home/dev\nUNAME_S=Linux\nUNAME_M=x86_64\nGLIBC_VER=2.31\nNODE_BIN=/usr/bin/node\nNODE_VER=v22.14.0\nRUNNING=0\nPID=\nPORT=\nHAS_SOCK=0\nHAS_TOKEN=0\nHAS_BUNDLE=1\n',
            ))
            return
          }
          cb(null, makeFakeExecStream(startCommands.length === 2 ? '' : 'TOKEN=tok123\nPID=9999\nPORT=\nHAS_SOCK=1\n'))
        },
      }
      await deployAndStartRemoteDaemon(
        fakeStartConn,
        { id: 'h2', autoInstallRuntime: false },
        { bundle: { hash: 'abc123', bytes: 100, buffer: Buffer.from('x') } },
      )
      expect(startCommands[2]).toMatch(/\[ -n "\$TOKEN" \].*\[ -n "\$PID" \]/)
    })

    it('downloads remote archive to a unique temp path, supports shasum/openssl SHA-256, and falls back to null when no checksum tool exists', async () => {
      const archive = { filename: 'node-v22.14.0-linux-x64.tar.gz', baseUrl: 'https://nodejs.org/dist' }
      const expectedSha = RUNTIME_SHA256[archive.filename]
      const runtimeDir = '/home/dev/.quickforge-server/runtime'
      const targetArchive = `${runtimeDir}/${archive.filename}`

      const cmdsUnsupported = []
      const connUnsupported = {
        exec: (cmd, cb) => {
          cmdsUnsupported.push(cmd)
          if (cmd.includes('command -v curl')) cb(null, makeFakeExecStream('curl\n'))
          else if (cmd.includes('sha256sum')) cb(null, makeFakeExecStream('unsupported\n'))
          else cb(null, makeFakeExecStream(''))
        },
      }
      expect(await downloadRuntimeOnRemote(connUnsupported, 'v22.14.0', archive, runtimeDir)).toBeNull()
      const curlCmd = cmdsUnsupported.find((c) => c.includes('curl -fsSL'))
      expect(curlCmd).toBeTruthy()
      expect(curlCmd).not.toContain(`-o '${targetArchive}'`)
      const checksumCmd = cmdsUnsupported.find((c) => c.includes('sha256sum'))
      expect(checksumCmd).toContain('shasum -a 256')
      expect(checksumCmd).toContain('openssl dgst -sha256')
      expect(cmdsUnsupported.some((c) => c.startsWith('rm -f '))).toBe(true)
      expect(cmdsUnsupported.some((c) => c.startsWith('mv '))).toBe(false)

      const cmdsOpenssl = []
      const connOpenssl = {
        exec: (cmd, cb) => {
          cmdsOpenssl.push(cmd)
          if (cmd.includes('command -v curl')) cb(null, makeFakeExecStream('curl\n'))
          else if (cmd.includes('sha256sum')) cb(null, makeFakeExecStream(`SHA2-256(/tmp/file.tmp)= ${expectedSha.toUpperCase()}\n`))
          else cb(null, makeFakeExecStream(''))
        },
      }
      expect(await downloadRuntimeOnRemote(connOpenssl, 'v22.14.0', archive, runtimeDir))
        .toEqual({ remoteArchive: targetArchive, source: 'remote' })
      expect(cmdsOpenssl.some((c) => c.startsWith('mv ') && c.includes(`'${targetArchive}'`))).toBe(true)
    })

    it('closes and destroys the SSH stream on sshExec timeout both before and after exec callback', async () => {
      const activeStream = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), close: vi.fn(), destroy: vi.fn() })
      await expect(sshExec({ exec: (_cmd, cb) => cb(null, activeStream) }, 'sleep 10', { timeoutMs: 30 }))
        .rejects.toMatchObject({ code: 'SSH_EXEC_TIMEOUT' })
      expect(activeStream.close).toHaveBeenCalled()
      expect(activeStream.destroy).toHaveBeenCalled()

      let lateCallback = null
      await expect(sshExec({ exec: (_cmd, cb) => { lateCallback = cb } }, 'sleep 10', { timeoutMs: 30 }))
        .rejects.toMatchObject({ code: 'SSH_EXEC_TIMEOUT' })
      const lateStream = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), close: vi.fn(), destroy: vi.fn() })
      lateCallback(null, lateStream)
      expect(lateStream.close).toHaveBeenCalled()
      expect(lateStream.destroy).toHaveBeenCalled()
    })
  })

  describe('P1-2: secret-store error propagation and serialized concurrent writes', () => {
    it('throws on decrypt failure or corrupt file instead of silently returning {} and wiping other credentials', async () => {
      const encFile = path.join(tmpDir, 'ssh-secrets.enc')
      const key1 = '1'.repeat(64)
      const key2 = '2'.repeat(64)

      const store1 = createSshSecretStore({ masterKey: key1, filePath: encFile, memoryMap: new Map() })
      await store1.setSecret('hostA', { password: 'pwA' })
      const originalRaw = await fs.readFile(encFile, 'utf8')

      const wrongKeyStore = createSshSecretStore({ masterKey: key2, filePath: encFile, memoryMap: new Map() })
      await expect(wrongKeyStore.getSecret('hostA')).rejects.toThrow()
      await expect(wrongKeyStore.setSecret('hostB', { password: 'pwB' })).rejects.toThrow()
      await expect(wrongKeyStore.deleteSecret('hostA')).rejects.toThrow()
      expect(await fs.readFile(encFile, 'utf8')).toBe(originalRaw)

      const verifyStore1 = createSshSecretStore({ masterKey: key1, filePath: encFile, memoryMap: new Map() })
      expect(await verifyStore1.getSecret('hostA')).toEqual({ password: 'pwA' })

      await fs.writeFile(encFile, '{not valid json', 'utf8')
      const corruptStore = createSshSecretStore({ masterKey: key1, filePath: encFile, memoryMap: new Map() })
      await expect(corruptStore.setSecret('hostC', { password: 'pwC' })).rejects.toThrow()
    })

    it('serializes concurrent setSecret and deleteSecret calls without losing any entries', async () => {
      const encFile = path.join(tmpDir, 'concurrent-secrets.enc')
      const masterKey = 'abcdef'.repeat(10) + 'abcd'
      const store = createSshSecretStore({ masterKey, filePath: encFile, memoryMap: new Map() })
      const ids = Array.from({ length: 12 }, (_, idx) => `host_${idx}`)
      await Promise.all(ids.map((id) => store.setSecret(id, { password: `secret_${id}` })))

      const freshStore = createSshSecretStore({ masterKey, filePath: encFile, memoryMap: new Map() })
      for (const id of ids) {
        expect(await freshStore.getSecret(id)).toEqual({ password: `secret_${id}` })
      }
    })
  })

  describe('P1-6: known-hosts @cert-authority exclusion, wildcard/negation patterns, and write serialization', () => {
    it('ignores @cert-authority entries for plain host key verification while keeping @revoked rejection', async () => {
      const knownHosts = path.join(tmpDir, 'known_hosts')
      const caKey = makeFakeSshKeyBlob('ssh-ed25519', 'C')
      const hostKey = makeFakeSshKeyBlob('ssh-ed25519', 'H')
      const revokedKey = makeFakeSshKeyBlob('ssh-ed25519', 'R')

      await fs.writeFile(knownHosts, [
        `@cert-authority *.corp.example.com ssh-ed25519 ${caKey.toString('base64')}`,
        `@cert-authority app.corp.example.com ssh-ed25519 ${caKey.toString('base64')}`,
        `@revoked app.corp.example.com ssh-ed25519 ${revokedKey.toString('base64')}`,
      ].join('\n') + '\n', 'utf8')

      expect((await verifyKnownHostKey('app.corp.example.com', 22, hostKey, knownHosts)).status).toBe('unknown')
      const checkRevoked = await verifyKnownHostKey('app.corp.example.com', 22, revokedKey, knownHosts)
      expect(checkRevoked.status).toBe('mismatch')
      expect(checkRevoked.reason).toBe('revoked')
    })

    it('supports OpenSSH * and ? wildcards, !pattern negations, custom ports, and |1| hashed hosts', async () => {
      const knownHosts = path.join(tmpDir, 'known_hosts_wild')
      const keyA = makeFakeSshKeyBlob('ssh-ed25519', 'A')
      const keyB = makeFakeSshKeyBlob('ssh-ed25519', 'B')
      const keyC = makeFakeSshKeyBlob('ssh-ed25519', 'C')
      const hashedToken = makeHashedKnownHostToken('[hashed.example.com]:2222')

      await fs.writeFile(knownHosts, [
        `*.prod.example.com,!bad.prod.example.com,!*.internal.prod.example.com ssh-ed25519 ${keyA.toString('base64')}`,
        `web?.example.com ssh-ed25519 ${keyB.toString('base64')}`,
        `[*.prod.example.com]:2222 ssh-ed25519 ${keyC.toString('base64')}`,
        `${hashedToken} ssh-ed25519 ${keyC.toString('base64')}`,
      ].join('\n') + '\n', 'utf8')

      expect((await verifyKnownHostKey('app1.prod.example.com', 22, keyA, knownHosts)).status).toBe('match')
      expect((await verifyKnownHostKey('bad.prod.example.com', 22, keyA, knownHosts)).status).toBe('unknown')
      expect((await verifyKnownHostKey('db.internal.prod.example.com', 22, keyA, knownHosts)).status).toBe('unknown')
      expect((await verifyKnownHostKey('app1.prod.example.com', 2222, keyA, knownHosts)).status).toBe('mismatch')
      expect((await verifyKnownHostKey('app1.prod.example.com', 2222, keyC, knownHosts)).status).toBe('match')
      expect((await verifyKnownHostKey('web1.example.com', 22, keyB, knownHosts)).status).toBe('match')
      expect((await verifyKnownHostKey('web10.example.com', 22, keyB, knownHosts)).status).toBe('unknown')
      expect((await verifyKnownHostKey('hashed.example.com', 2222, keyC, knownHosts)).status).toBe('match')
    })

    it('serializes concurrent appendKnownHostKey calls without losing entries or corrupting line breaks', async () => {
      const knownHosts = path.join(tmpDir, 'known_hosts_concurrent')
      const seedKey = makeFakeSshKeyBlob('ssh-ed25519', 'S')
      await fs.writeFile(knownHosts, `seed.example.com ssh-ed25519 ${seedKey.toString('base64')}`, 'utf8')

      const entries = Array.from({ length: 10 }, (_, idx) => ({
        host: `node-${idx}.example.com`,
        key: makeFakeSshKeyBlob('ssh-ed25519', String.fromCharCode(65 + idx)),
      }))
      await Promise.all(entries.map((entry) => appendKnownHostKey(entry.host, 22, entry.key, knownHosts)))

      const content = await fs.readFile(knownHosts, 'utf8')
      expect(content.endsWith('\n')).toBe(true)
      const rawLines = content.slice(0, -1).split('\n')
      expect(rawLines).toHaveLength(11)
      expect(rawLines.every((line) => line.length > 0)).toBe(true)
      expect((await verifyKnownHostKey('seed.example.com', 22, seedKey, knownHosts)).status).toBe('match')
      for (const entry of entries) {
        const res = await verifyKnownHostKey(entry.host, 22, entry.key, knownHosts)
        expect(res.status).toBe('match')
        expect(res.fingerprint).toBe(computeHostKeyFingerprint(entry.key))
      }
    })
  })

  describe('P2-4: probeRemoteHost Node >= 18 filtering and local runtime fetch timeout/cleanup', () => {
    it('does not break early on legacy Node (<18) in probeRemoteHost and preserves fallback for diagnostics', async () => {
      const recorded = []
      const fakeConn = {
        exec: (cmd, cb) => {
          recorded.push(cmd)
          cb(null, makeFakeExecStream('HOME=/root\nUNAME_S=Linux\nUNAME_M=x86_64\nGLIBC_VER=2.31\nNODE_BIN=/opt/homebrew/bin/node\nNODE_VER=v20.11.0\nRUNNING=0\nPID=\nPORT=\nHAS_SOCK=0\nHAS_TOKEN=0\nHAS_BUNDLE=0\n'))
        },
      }
      await probeRemoteHost(fakeConn, 'hash123')
      expect(recorded[0]).not.toContain('if [ -n "$ver" ]; then NODE_BIN="$cand"; NODE_VER="$ver"; break; fi')
      expect(recorded[0]).toContain('-ge 18')
      expect(recorded[0]).toContain('FALLBACK_NODE_BIN')
    })

    it('passes an AbortSignal to fetch in uploadRuntimeFromLocalCache and cleans up partial temp file on stream failure', async () => {
      const archive = { filename: `node-v22.14.0-test-${Date.now()}.tar.gz`, baseUrl: 'https://example.invalid/dist' }
      let seenInit = null
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
        seenInit = init
        const failingWebStream = Readable.toWeb(new Readable({
          read() {
            this.push(Buffer.from('partial-bytes'))
            this.destroy(new Error('network reset mid-stream'))
          },
        }))
        return new Response(failingWebStream, { status: 200 })
      })

      const storageMod = await import('../../server/storage.mjs')
      const runtimeCacheDir = path.join(storageMod.cacheDir, 'ssh-runtimes')

      await expect(
        uploadRuntimeFromLocalCache(
          { exec: (_c, cb) => cb(null, makeFakeExecStream('')) },
          'v22.14.0',
          archive,
          '/home/dev/.quickforge-server/runtime',
          vi.fn(),
          vi.fn(),
        ),
      ).rejects.toThrow()

      expect(seenInit?.signal).toBeInstanceOf(AbortSignal)
      const remaining = await fs.readdir(runtimeCacheDir).catch(() => [])
      expect(remaining.filter((name) => name.startsWith(`${archive.filename}.`) && name.endsWith('.tmp'))).toHaveLength(0)
    })
  })
})
