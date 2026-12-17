import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { generateKeyPairSync } from 'node:crypto'
import { parseSshConfigText } from '../../server/ssh/ssh-config-parser.mjs'
import {
  verifyKnownHostKey,
  appendKnownHostKey,
  computeHostKeyFingerprint,
  formatKnownHostPattern,
} from '../../server/ssh/known-hosts.mjs'
import { createSshSecretStore } from '../../server/ssh/secret-store.mjs'
import { createSshHostStore } from '../../server/ssh/host-store.mjs'
import { resolveNodeRuntimePlatform, resolveNodeRuntimeArchive, probeRemoteHost } from '../../server/ssh/runtime-bootstrap.mjs'
import { composeSystemPrompt } from '../../server/system-prompt.mjs'

function makeFakeSshKeyBlob(keyType = 'ssh-ed25519', seed = 'a') {
  const typeBuf = Buffer.from(keyType, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(typeBuf.length, 0)
  const body = Buffer.from(seed.repeat(32), 'utf8')
  return Buffer.concat([lenBuf, typeBuf, body])
}

function makeFakeExecStream(stdout) {
  const listeners = new Map()
  return {
    stderr: { on: () => {} },
    on: (event, handler) => {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(handler)
    },
    once: (event, handler) => {
      if (event === 'close') {
        setImmediate(() => {
          for (const fn of listeners.get('data') || []) fn(Buffer.from(stdout))
          handler(0)
        })
      }
    },
  }
}

describe('SSH core modules', () => {
  let tmpDir

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-ssh-unit-'))
  })

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('parses ~/.ssh/config with wildcard inheritance, ProxyJump, and IdentityFile', () => {
    const sample = `
Host *
  User defaultuser
  Port 2222

Host bastion
  HostName 10.1.0.1
  User ops
  IdentityFile ~/.ssh/id_bastion

Host app-prod
  HostName 10.1.0.50
  ProxyJump bastion
`
    const parsed = parseSshConfigText(sample)
    expect(parsed).toHaveLength(2)
    const bastion = parsed.find((h) => h.alias === 'bastion')
    const prod = parsed.find((h) => h.alias === 'app-prod')
    expect(bastion.host).toBe('10.1.0.1')
    expect(bastion.port).toBe(2222)
    expect(bastion.username).toBe('ops')
    expect(bastion.authType).toBe('key')
    expect(bastion.privateKeyPath).toContain('id_bastion')
    expect(prod.host).toBe('10.1.0.50')
    expect(prod.username).toBe('defaultuser')
    expect(prod.proxyJumpAlias).toBe('bastion')
  })

  it('verifies known_hosts for unknown, match, custom port, and mismatch', async () => {
    const knownHosts = path.join(tmpDir, 'known_hosts')
    const keyA = makeFakeSshKeyBlob('ssh-ed25519', 'A')
    const keyB = makeFakeSshKeyBlob('ssh-ed25519', 'B')

    expect(formatKnownHostPattern('Example.COM', 22)).toBe('example.com')
    expect(formatKnownHostPattern('Example.COM', 2222)).toBe('[example.com]:2222')

    const unknown = await verifyKnownHostKey('10.0.0.5', 2222, keyA, knownHosts)
    expect(unknown.status).toBe('unknown')
    expect(unknown.fingerprint).toBe(computeHostKeyFingerprint(keyA))

    await appendKnownHostKey('10.0.0.5', 2222, keyA, knownHosts)
    const matched = await verifyKnownHostKey('10.0.0.5', 2222, keyA, knownHosts)
    expect(matched.status).toBe('match')

    const mismatch = await verifyKnownHostKey('10.0.0.5', 2222, keyB, knownHosts)
    expect(mismatch.status).toBe('mismatch')
    expect(mismatch.expectedFingerprints).toContain(computeHostKeyFingerprint(keyA))
  })

  it('encrypts secrets with AES-256-GCM when master key is present and falls back to memory otherwise', async () => {
    const encFile = path.join(tmpDir, 'ssh-secrets.enc')
    const masterKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    const store1 = createSshSecretStore({ masterKey, filePath: encFile, memoryMap: new Map() })
    expect(store1.getStorageMode()).toBe('encrypted')
    await store1.setSecret('h1', { password: 'super-secret-password' })

    const diskRaw = await fs.readFile(encFile, 'utf8')
    expect(diskRaw).not.toContain('super-secret-password')
    expect(diskRaw).toContain('aes-256-gcm')

    const store2 = createSshSecretStore({ masterKey, filePath: encFile, memoryMap: new Map() })
    expect(await store2.getSecret('h1')).toEqual({ password: 'super-secret-password' })

    const memStore = createSshSecretStore({ masterKey: '', filePath: path.join(tmpDir, 'unused.enc'), memoryMap: new Map() })
    expect(memStore.getStorageMode()).toBe('memory')
    await memStore.setSecret('h2', { password: 'mem-only-secret' })
    expect(await memStore.getSecret('h2')).toEqual({ password: 'mem-only-secret' })
    await expect(fs.stat(path.join(tmpDir, 'unused.enc'))).rejects.toThrow()
  })

  it('manages SSH hosts CRUD, hides secrets from projections, and rejects ProxyJump cycles', async () => {
    const hostsFile = path.join(tmpDir, 'ssh-hosts.json')
    const secretStore = createSshSecretStore({ masterKey: '', filePath: path.join(tmpDir, 's.enc'), memoryMap: new Map() })
    const hostStore = createSshHostStore({ filePath: hostsFile, secretStore })

    const h1 = await hostStore.createHost({
      name: 'Bastion',
      host: '10.0.0.1',
      port: 22,
      username: 'ops',
      authType: 'password',
      password: 'p1',
      readOnly: true,
      disallowYolo: true,
    })
    expect(h1.hasSavedSecret).toBe(true)
    expect(h1.password).toBeUndefined()

    const h2 = await hostStore.createHost({
      name: 'Target',
      host: '10.0.0.2',
      username: 'dev',
      authType: 'agent',
      jumpHostId: h1.id,
    })

    await expect(hostStore.updateHost(h1.id, { jumpHostId: h2.id })).rejects.toThrow(/Circular SSH jumpHostId/i)

    await hostStore.deleteHost(h1.id)
    const remaining = await hostStore.getHost(h2.id)
    expect(remaining.jumpHostId).toBeUndefined()
  })

  it('maps remote uname pairs to Node runtime distribution platforms', () => {
    expect(resolveNodeRuntimePlatform('Linux', 'x86_64')).toBe('linux-x64')
    expect(resolveNodeRuntimePlatform('Linux', 'aarch64')).toBe('linux-arm64')
    expect(resolveNodeRuntimePlatform('Darwin', 'arm64')).toBe('darwin-arm64')
    expect(resolveNodeRuntimePlatform('Darwin', 'x86_64')).toBe('darwin-x64')
    expect(resolveNodeRuntimePlatform('FreeBSD', 'x86_64')).toBeNull()
  })

  it('picks the glibc 2.17 Node build on old systems and the official build on new ones', () => {
    const centos = resolveNodeRuntimeArchive('Linux', 'x86_64', 'glibc 2.17')
    expect(centos.filename).toBe('node-v22.14.0-linux-x64-glibc-217.tar.gz')
    expect(centos.baseUrl).toContain('unofficial-builds.nodejs.org')

    const modern = resolveNodeRuntimeArchive('Linux', 'x86_64', 'glibc 2.28')
    expect(modern.filename).toBe('node-v22.14.0-linux-x64.tar.gz')
    expect(modern.baseUrl).toBe('https://nodejs.org/dist')

    const ubuntu2004 = resolveNodeRuntimeArchive('Linux', 'x86_64', 'glibc 2.31')
    expect(ubuntu2004.filename).toBe('node-v22.14.0-linux-x64.tar.gz')

    const mac = resolveNodeRuntimeArchive('Darwin', 'arm64', '')
    expect(mac.filename).toBe('node-v22.14.0-darwin-arm64.tar.gz')
  })

  it('rejects hosts whose glibc is too old or undetectable with a clear reason', () => {
    const ancient = resolveNodeRuntimeArchive('Linux', 'x86_64', 'glibc 2.12')
    expect(ancient.error).toContain('glibc 2.12 is too old')
    expect(ancient.error).toContain('>= 2.17')

    const unknown = resolveNodeRuntimeArchive('Linux', 'x86_64', '')
    expect(unknown.error).toContain('Could not determine the glibc version')

    const armLegacy = resolveNodeRuntimeArchive('Linux', 'aarch64', 'glibc 2.17')
    expect(armLegacy.error).toContain('no compatible build exists for aarch64')

    const unsupportedOs = resolveNodeRuntimeArchive('FreeBSD', 'x86_64', 'glibc 2.32')
    expect(unsupportedOs.error).toContain('not supported')
  })

  it('includes the remote glibc version in the host probe output', async () => {
    const recorded = []
    const fakeConn = {
      exec: (command, callback) => {
        recorded.push(command)
        callback(null, makeFakeExecStream('HOME=/root\nUNAME_S=Linux\nUNAME_M=x86_64\nGLIBC_VER=2.17\nNODE_BIN=\nNODE_VER=\nRUNNING=0\nPID=\nPORT=\nHAS_SOCK=0\nHAS_TOKEN=0\nHAS_BUNDLE=0\n'))
      },
    }
    const probe = await probeRemoteHost(fakeConn, 'abc123')
    expect(probe.glibcVersion).toBe('2.17')
    expect(recorded[0]).toContain('getconf GNU_LIBC_VERSION')
    const archive = resolveNodeRuntimeArchive(probe.unameS, probe.unameM, probe.glibcVersion)
    expect(archive.filename).toBe('node-v22.14.0-linux-x64-glibc-217.tar.gz')
  })

  it('treats glibc 2.28 as the boundary between the official and the legacy build', () => {
    expect(resolveNodeRuntimeArchive('Linux', 'x86_64', 'glibc 2.27').filename).toBe('node-v22.14.0-linux-x64-glibc-217.tar.gz')
    expect(resolveNodeRuntimeArchive('Linux', 'x86_64', 'glibc 2.28').filename).toBe('node-v22.14.0-linux-x64.tar.gz')
  })

  it('prepends the managed Node runtime to PATH on the remote host without replacing the existing PATH', async () => {
    const { buildChildEnv } = await import('../../server/remote-daemon/exec-handlers.mjs')
    const env = buildChildEnv({
      QUICKFORGE_REMOTE_PATH_PREPEND: '/opt/qf-node/bin',
      CUSTOM: 'yes',
    })
    expect(env.PATH.startsWith('/opt/qf-node/bin:')).toBe(true)
    expect(env.PATH.length).toBeGreaterThan('/opt/qf-node/bin:'.length)
    expect(env.CUSTOM).toBe('yes')
    expect(env.QUICKFORGE_REMOTE_PATH_PREPEND).toBeUndefined()
  })

  it('expands a leading $HOME in the PATH prepend instead of leaving the literal variable', async () => {
    const { buildChildEnv } = await import('../../server/remote-daemon/exec-handlers.mjs')
    const env = buildChildEnv({ QUICKFORGE_REMOTE_PATH_PREPEND: '$HOME/.quickforge-server/runtime/node-v22.14.0/bin' }, '/root')
    expect(env.PATH.startsWith('/root/.quickforge-server/runtime/node-v22.14.0/bin:')).toBe(true)
    expect(env.PATH).not.toContain('$HOME')
  })

  it('keeps the daemon PATH untouched when no prepend variable is provided', async () => {
    const { buildChildEnv } = await import('../../server/remote-daemon/exec-handlers.mjs')
    const env = buildChildEnv({})
    expect(env.PATH).toBe(process.env.PATH)
    const blank = buildChildEnv({ QUICKFORGE_REMOTE_PATH_PREPEND: '   ' })
    expect(blank.PATH).toBe(process.env.PATH)
  })

  it('falls back to a stdio bridge when SSH channel forwarding is refused', async () => {
    const { openDaemonStream } = await import('../../server/ssh/runtime-bootstrap.mjs')
    const commands = []
    const fakeConn = {
      openssh_forwardOutStreamLocal: (socketPath, callback) => callback(new Error('(SSH) Channel open failure: open failed')),
      forwardOut: (srcIp, srcPort, dstIp, dstPort, callback) => callback(new Error('(SSH) Channel open failure: Connection refused')),
      exec: (command, callback) => {
        commands.push(command)
        callback(null, {
          write: () => true,
          close: () => {},
          on: () => {},
          once: () => {},
          stderr: { on: () => {} },
        })
      },
    }
    const stream = await openDaemonStream(fakeConn, {
      transport: 'uds',
      socketPath: '/root/.quickforge-server/run/qf-remote-abc.sock',
      port: null,
      nodeBin: '/root/.quickforge-server/runtime/node-v22.14.0/bin/node',
    })
    expect(stream).toBeTruthy()
    expect(commands).toHaveLength(1)
    expect(commands[0]).toContain('/root/.quickforge-server/runtime/node-v22.14.0/bin/node')
    expect(commands[0]).toContain('qf-remote-abc.sock')
    expect(commands[0]).toContain('net.connect')
  })

  it('injects remote SSH execution environment and readOnly guard into system prompt', () => {
    const prompt = composeSystemPrompt({
      workspace: {
        id: 'proj-1',
        name: 'api (prod-01)',
        root: '/srv/api',
        remote: {
          type: 'ssh',
          hostId: 'ssh_1',
          hostName: 'prod-01',
          host: '10.2.3.4',
          port: 22,
          username: 'deploy',
          remotePath: '/srv/api',
          readOnly: true,
          forwardLocalApi: false,
        },
      },
    })
    expect(prompt).toContain('Remote SSH host "prod-01"')
    expect(prompt).toContain('deploy@10.2.3.4:22')
    expect(prompt).toContain('READ-ONLY')
    expect(prompt).toContain('QUICKFORGE_API_BASE')
  })

  it('generates valid PEM keys cleanly for test fixtures', () => {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    })
    expect(privateKey).toContain('BEGIN RSA PRIVATE KEY')
  })
})
