import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createSshHostStore } from '../../server/ssh/host-store.mjs'
import { createSshSecretStore } from '../../server/ssh/secret-store.mjs'

describe('SSH host-store clear fields and secret clearing', () => {
  let tmpDir

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-ssh-host-clear-'))
  })

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('clears privateKeyPath and defaultRemotePath when explicitly set to empty string or null, while preserving them when omitted', async () => {
    const hostsFile = path.join(tmpDir, 'ssh-hosts.json')
    const secretStore = createSshSecretStore({ masterKey: '', filePath: path.join(tmpDir, 's.enc'), memoryMap: new Map() })
    const hostStore = createSshHostStore({ filePath: hostsFile, secretStore })

    const created = await hostStore.createHost({
      name: 'Dev Box',
      host: '10.0.1.5',
      port: 22,
      username: 'dev',
      authType: 'agent',
      privateKeyPath: '~/.ssh/id_ed25519',
      defaultRemotePath: '/srv/work',
    })
    expect(created.privateKeyPath).toBe('~/.ssh/id_ed25519')
    expect(created.defaultRemotePath).toBe('/srv/work')

    const preserved = await hostStore.updateHost(created.id, { name: 'Dev Box Renamed' })
    expect(preserved.privateKeyPath).toBe('~/.ssh/id_ed25519')
    expect(preserved.defaultRemotePath).toBe('/srv/work')

    const clearedByEmpty = await hostStore.updateHost(created.id, {
      privateKeyPath: '',
      defaultRemotePath: '',
    })
    expect(clearedByEmpty.privateKeyPath).toBeUndefined()
    expect(clearedByEmpty.defaultRemotePath).toBeUndefined()

    const restored = await hostStore.updateHost(created.id, {
      privateKeyPath: '~/.ssh/id_rsa',
      defaultRemotePath: '/opt/app',
    })
    expect(restored.privateKeyPath).toBe('~/.ssh/id_rsa')
    expect(restored.defaultRemotePath).toBe('/opt/app')

    const clearedByNull = await hostStore.updateHost(created.id, {
      privateKeyPath: null,
      defaultRemotePath: null,
    })
    expect(clearedByNull.privateKeyPath).toBeUndefined()
    expect(clearedByNull.defaultRemotePath).toBeUndefined()

    const persisted = await hostStore.getHost(created.id)
    expect(persisted.privateKeyPath).toBeUndefined()
    expect(persisted.defaultRemotePath).toBeUndefined()
  })

  it('rejects clearing privateKeyPath while authType remains key, and deletes stored secret on clearSecret', async () => {
    const hostsFile = path.join(tmpDir, 'ssh-hosts.json')
    const secretStore = createSshSecretStore({ masterKey: '', filePath: path.join(tmpDir, 's.enc'), memoryMap: new Map() })
    const hostStore = createSshHostStore({ filePath: hostsFile, secretStore })

    const keyHost = await hostStore.createHost({
      name: 'Key Host',
      host: '10.0.1.9',
      username: 'ops',
      authType: 'key',
      privateKeyPath: '~/.ssh/id_ed25519',
      passphrase: 'secret-passphrase',
    })
    expect(keyHost.hasSavedSecret).toBe(true)

    await expect(hostStore.updateHost(keyHost.id, { privateKeyPath: '' })).rejects.toThrow(/privateKeyPath is required/i)

    const clearedSecret = await hostStore.updateHost(keyHost.id, { clearSecret: true })
    expect(clearedSecret.hasSavedSecret).toBe(false)
    expect(await secretStore.hasSecret(keyHost.id)).toBe(false)
  })
})
