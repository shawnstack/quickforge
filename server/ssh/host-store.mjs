import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import * as storage from '../storage.mjs'
import { sshSecretStore } from './secret-store.mjs'

const VALID_AUTH_TYPES = new Set(['agent', 'key', 'password'])

function defaultHostsFilePath() {
  let dir
  try {
    dir = typeof storage.configDir === 'string' ? storage.configDir : ''
  } catch {
    dir = ''
  }
  return path.join(dir || path.join(os.homedir(), '.quickforge', 'config'), 'ssh-hosts.json')
}

function createValidationError(message, statusCode = 400) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

function normalizeRemotePath(value) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  return trimmed.replace(/\\/g, '/')
}

function normalizeHostRecord(raw, existing = null) {
  if (!raw || typeof raw !== 'object') {
    throw createValidationError('SSH host payload must be an object')
  }
  const host = String(raw.host ?? existing?.host ?? '').trim()
  if (!host) throw createValidationError('SSH host address is required')
  if (/[\s\r\n]/.test(host)) throw createValidationError('SSH host address must not contain whitespace')

  const username = String(raw.username ?? existing?.username ?? '').trim()
  if (!username) throw createValidationError('SSH username is required')
  if (/[\s\r\n]/.test(username)) throw createValidationError('SSH username must not contain whitespace')

  const rawPort = raw.port ?? existing?.port ?? 22
  const port = Number.parseInt(String(rawPort), 10)
  if (!Number.isFinite(port) || port < 1 || port > 65535) {
    throw createValidationError('SSH port must be between 1 and 65535')
  }

  const authType = String(raw.authType ?? existing?.authType ?? 'agent').trim()
  if (!VALID_AUTH_TYPES.has(authType)) {
    throw createValidationError(`Unsupported authType: ${authType}`)
  }

  const privateKeyPath = raw.privateKeyPath === null
    ? undefined
    : (typeof raw.privateKeyPath === 'string'
      ? raw.privateKeyPath.trim() || undefined
      : existing?.privateKeyPath)

  if (authType === 'key' && !privateKeyPath) {
    throw createValidationError('privateKeyPath is required when authType is "key"')
  }

  const defaultRemotePath = raw.defaultRemotePath === null
    ? undefined
    : (typeof raw.defaultRemotePath === 'string'
      ? normalizeRemotePath(raw.defaultRemotePath)
      : normalizeRemotePath(existing?.defaultRemotePath))

  const name = String(raw.name ?? existing?.name ?? `${username}@${host}`).trim() || `${username}@${host}`
  const now = new Date().toISOString()

  return {
    id: existing?.id || String(raw.id || `ssh_${randomUUID().slice(0, 12)}`),
    name,
    host,
    port,
    username,
    authType,
    ...(privateKeyPath ? { privateKeyPath } : {}),
    ...(typeof raw.jumpHostId === 'string'
      ? (raw.jumpHostId.trim() ? { jumpHostId: raw.jumpHostId.trim() } : {})
      : (existing?.jumpHostId ? { jumpHostId: existing.jumpHostId } : {})),
    ...(defaultRemotePath ? { defaultRemotePath } : {}),
    autoInstallRuntime: raw.autoInstallRuntime !== undefined
      ? Boolean(raw.autoInstallRuntime)
      : (existing?.autoInstallRuntime ?? true),
    readOnly: raw.readOnly !== undefined ? Boolean(raw.readOnly) : Boolean(existing?.readOnly),
    disallowYolo: raw.disallowYolo !== undefined ? Boolean(raw.disallowYolo) : Boolean(existing?.disallowYolo),
    forwardLocalApi: raw.forwardLocalApi !== undefined ? Boolean(raw.forwardLocalApi) : Boolean(existing?.forwardLocalApi),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  }
}

async function readHostsFile(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed?.hosts)) return parsed.hosts
    if (Array.isArray(parsed)) return parsed
    return []
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
}

async function writeHostsFile(filePath, hosts) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`
  const payload = `${JSON.stringify({ version: 1, hosts }, null, 2)}\n`
  await fs.writeFile(tmpPath, payload, { mode: 0o600 })
  await fs.chmod(tmpPath, 0o600).catch(() => {})
  await fs.rename(tmpPath, filePath)
  await fs.chmod(filePath, 0o600).catch(() => {})
}

function assertNoJumpCycle(hosts, hostId, jumpHostId) {
  if (!jumpHostId) return
  if (jumpHostId === hostId) {
    throw createValidationError('SSH jumpHostId cannot reference itself')
  }
  const byId = new Map(hosts.map((h) => [h.id, h]))
  const visited = new Set([hostId])
  let cursor = jumpHostId
  while (cursor) {
    if (visited.has(cursor)) {
      throw createValidationError('Circular SSH jumpHostId chain detected')
    }
    visited.add(cursor)
    cursor = byId.get(cursor)?.jumpHostId || null
  }
}

/** Create a persistent store for SSH host profiles with non-leaking secret projection. */
export function createSshHostStore(options = {}) {
  const getFilePath = () => options.filePath || defaultHostsFilePath()
  const secrets = options.secretStore || sshSecretStore
  let writeChain = Promise.resolve()

  const serializeWrite = (task) => {
    const next = writeChain.then(task, task)
    writeChain = next.catch(() => {})
    return next
  }

  const projectHost = async (record) => ({
    ...record,
    hasSavedSecret: await secrets.hasSecret(record.id),
    secretStorageMode: secrets.getStorageMode(),
  })

  return {
    async listHosts() {
      const hosts = await readHostsFile(getFilePath())
      return Promise.all(hosts.map(projectHost))
    },

    async getHost(id) {
      if (!id) return null
      const hosts = await readHostsFile(getFilePath())
      const found = hosts.find((item) => item.id === id)
      return found ? projectHost(found) : null
    },

    async createHost(input) {
      return serializeWrite(async () => {
        const filePath = getFilePath()
        const hosts = await readHostsFile(filePath)
        const record = normalizeHostRecord(input)
        assertNoJumpCycle([...hosts, record], record.id, record.jumpHostId)
        hosts.push(record)
        await writeHostsFile(filePath, hosts)
        if (input.password || input.passphrase) {
          await secrets.setSecret(record.id, {
            password: input.password,
            passphrase: input.passphrase,
          })
        }
        return projectHost(record)
      })
    },

    async updateHost(id, input) {
      return serializeWrite(async () => {
        const filePath = getFilePath()
        const hosts = await readHostsFile(filePath)
        const idx = hosts.findIndex((item) => item.id === id)
        if (idx === -1) throw createValidationError(`SSH host not found: ${id}`, 404)
        const updated = normalizeHostRecord(input, hosts[idx])
        const nextHosts = [...hosts]
        nextHosts[idx] = updated
        assertNoJumpCycle(nextHosts, updated.id, updated.jumpHostId)
        await writeHostsFile(filePath, nextHosts)
        if (input.clearSecret === true) {
          await secrets.deleteSecret(id)
        } else if (input.password || input.passphrase) {
          await secrets.setSecret(id, {
            password: input.password,
            passphrase: input.passphrase,
          })
        }
        return projectHost(updated)
      })
    },

    async deleteHost(id) {
      return serializeWrite(async () => {
        const filePath = getFilePath()
        const hosts = await readHostsFile(filePath)
        const idx = hosts.findIndex((item) => item.id === id)
        if (idx === -1) throw createValidationError(`SSH host not found: ${id}`, 404)
        const nextHosts = hosts.filter((item) => item.id !== id).map((item) => {
          if (item.jumpHostId === id) {
            const copy = { ...item }
            delete copy.jumpHostId
            return copy
          }
          return item
        })
        await writeHostsFile(filePath, nextHosts)
        await secrets.deleteSecret(id)
        return { deleted: true, id }
      })
    },

    async getSecret(id) {
      return secrets.getSecret(id)
    },

    getSecretStorageMode() {
      return secrets.getStorageMode()
    },
  }
}

export const sshHostStore = createSshHostStore()
