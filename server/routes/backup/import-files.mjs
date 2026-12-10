import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { storageDir } from '../../storage.mjs'
import { BACKUP_APP, BACKUP_VERSION, IMPORT_UPLOAD_MAX_BYTES } from './constants.mjs'

export function extractSettingsBackupFromText(text) {
  let ignoredConversations = false
  const backup = JSON.parse(text, (key, value) => {
    if (key === 'sessions' || key === 'sessionsMetadata' || key === 'sessions-metadata') {
      ignoredConversations = true
      return undefined
    }
    return value
  })
  if (backup && typeof backup === 'object' && !Array.isArray(backup)) {
    const normalized = backup.data && typeof backup.data === 'object' && !Array.isArray(backup.data)
      ? { ...backup, scope: 'config' }
      : {
          app: backup.app ?? BACKUP_APP,
          version: backup.version ?? BACKUP_VERSION,
          exportedAt: backup.exportedAt ?? null,
          scope: 'config',
          includeSecrets: backup.includeSecrets === true,
          data: backup,
        }
    return { backup: normalized, ignoredConversations }
  }
  const error = new Error('Invalid backup file')
  error.statusCode = 400
  throw error
}

export async function readTextBody(req, maxBodyBytes = IMPORT_UPLOAD_MAX_BYTES) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > maxBodyBytes) {
      const error = new Error('Backup file is too large')
      error.statusCode = 413
      throw error
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export async function writePendingImportBackup(backup) {
  const dir = path.join(storageDir, 'pending-imports')
  await fs.mkdir(dir, { recursive: true })
  const token = randomUUID()
  const file = path.join(dir, `${token}.json`)
  await fs.writeFile(file, `${JSON.stringify(backup)}\n`, 'utf8')
  return token
}

export async function readPendingImportBackup(token) {
  if (!/^[0-9a-f-]{36}$/i.test(String(token || ''))) {
    const error = new Error('Invalid import token')
    error.statusCode = 400
    throw error
  }
  const file = path.join(storageDir, 'pending-imports', `${token}.json`)
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'))
  } catch (cause) {
    if (cause?.code === 'ENOENT') {
      const error = new Error('Import preview has expired. Please select the backup file again.')
      error.statusCode = 400
      throw error
    }
    throw cause
  }
}

export async function deletePendingImportBackup(token) {
  if (!/^[0-9a-f-]{36}$/i.test(String(token || ''))) return
  const file = path.join(storageDir, 'pending-imports', `${token}.json`)
  await fs.rm(file, { force: true })
}
