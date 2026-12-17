import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import * as storage from '../storage.mjs'

const ENVELOPE_VERSION = 1
const MEMORY_SECRETS = new Map()
const FILE_WRITE_QUEUES = new Map()

function serializeFileWrite(filePath, task) {
  const queueKey = path.resolve(filePath)
  const prev = FILE_WRITE_QUEUES.get(queueKey) || Promise.resolve()
  const next = prev.then(task, task)
  const tail = next.catch(() => {})
  FILE_WRITE_QUEUES.set(queueKey, tail)
  tail.finally(() => {
    if (FILE_WRITE_QUEUES.get(queueKey) === tail) {
      FILE_WRITE_QUEUES.delete(queueKey)
    }
  })
  return next
}

function resolveEncryptionKey(explicitKey) {
  const raw = explicitKey ?? process.env.QUICKFORGE_SECRET_KEY ?? ''
  if (!raw || typeof raw !== 'string' || raw.trim().length < 16) return null
  const trimmed = raw.trim()
  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    return Buffer.from(trimmed, 'hex')
  }
  return createHash('sha256').update(trimmed, 'utf8').digest()
}

function defaultSecretsFilePath() {
  let dir
  try {
    dir = typeof storage.configDir === 'string' ? storage.configDir : ''
  } catch {
    dir = ''
  }
  return path.join(dir || path.join(os.homedir(), '.quickforge', 'config'), 'ssh-secrets.enc')
}

function encryptPayload(data, key) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const plaintext = Buffer.from(JSON.stringify(data), 'utf8')
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const tag = cipher.getAuthTag()
  return JSON.stringify({
    v: ENVELOPE_VERSION,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64'),
  })
}

function decryptPayload(rawText, key) {
  const envelope = JSON.parse(rawText)
  if (!envelope || envelope.v !== ENVELOPE_VERSION || envelope.alg !== 'aes-256-gcm') {
    throw new Error('Unsupported encrypted secret envelope')
  }
  const iv = Buffer.from(envelope.iv, 'base64')
  const tag = Buffer.from(envelope.tag, 'base64')
  const encrypted = Buffer.from(envelope.data, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()])
  return JSON.parse(decrypted.toString('utf8'))
}

async function readEncryptedMap(filePath, key) {
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    const parsed = decryptPayload(raw, key)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Decrypted secret store payload must be an object')
    }
    return parsed
  } catch (error) {
    if (error?.code === 'ENOENT') return {}
    throw error
  }
}

async function writeEncryptedMap(filePath, mapObj, key) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${randomBytes(6).toString('hex')}.tmp`
  const encoded = encryptPayload(mapObj, key)
  try {
    await fs.writeFile(tmpPath, encoded, { mode: 0o600 })
    await fs.chmod(tmpPath, 0o600).catch(() => {})
    await fs.rename(tmpPath, filePath)
    await fs.chmod(filePath, 0o600).catch(() => {})
  } catch (error) {
    await fs.rm(tmpPath, { force: true }).catch(() => {})
    throw error
  }
}

function normalizeSecretInput(secret) {
  if (!secret || typeof secret !== 'object') return null
  const out = {}
  if (typeof secret.password === 'string' && secret.password.length > 0) {
    out.password = secret.password
  }
  if (typeof secret.passphrase === 'string' && secret.passphrase.length > 0) {
    out.passphrase = secret.passphrase
  }
  return Object.keys(out).length > 0 ? out : null
}

/** Create an SSH credential store using AES-256-GCM when a master key is available, or in-memory fallback otherwise. */
export function createSshSecretStore(options = {}) {
  const getKey = () => resolveEncryptionKey(options.masterKey)
  const getFilePath = () => options.filePath || defaultSecretsFilePath()
  const memoryMap = options.memoryMap || MEMORY_SECRETS

  return {
    getStorageMode() {
      return getKey() ? 'encrypted' : 'memory'
    },

    async setSecret(hostId, secret) {
      const normalized = normalizeSecretInput(secret)
      if (!normalized) {
        await this.deleteSecret(hostId)
        return
      }
      const key = getKey()
      if (!key) {
        memoryMap.set(hostId, normalized)
        return
      }
      const filePath = getFilePath()
      await serializeFileWrite(filePath, async () => {
        const existing = await readEncryptedMap(filePath, key)
        existing[hostId] = normalized
        await writeEncryptedMap(filePath, existing, key)
        memoryMap.set(hostId, normalized)
      })
    },

    async getSecret(hostId) {
      if (memoryMap.has(hostId)) return memoryMap.get(hostId)
      const key = getKey()
      if (!key) return null
      const existing = await readEncryptedMap(getFilePath(), key)
      const found = normalizeSecretInput(existing[hostId])
      if (found) memoryMap.set(hostId, found)
      return found
    },

    async hasSecret(hostId) {
      return Boolean(await this.getSecret(hostId))
    },

    async deleteSecret(hostId) {
      const key = getKey()
      if (!key) {
        memoryMap.delete(hostId)
        return
      }
      const filePath = getFilePath()
      await serializeFileWrite(filePath, async () => {
        const existing = await readEncryptedMap(filePath, key)
        if (hostId in existing) {
          delete existing[hostId]
          await writeEncryptedMap(filePath, existing, key)
        }
        memoryMap.delete(hostId)
      })
    },

    clearMemory() {
      memoryMap.clear()
    },
  }
}

export const sshSecretStore = createSshSecretStore()
