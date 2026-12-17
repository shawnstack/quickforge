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
import { resolveNodeRuntimePlatform } from '../../server/ssh/runtime-bootstrap.mjs'
import { composeSystemPrompt } from '../../server/system-prompt.mjs'

function makeFakeSshKeyBlob(keyType = 'ssh-ed25519', seed = 'a') {
  const typeBuf = Buffer.from(keyType, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(typeBuf.length, 0)
  const body = Buffer.from(seed.repeat(32), 'utf8')
  return Buffer.concat([lenBuf, typeBuf, body])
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
