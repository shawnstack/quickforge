import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'

const KEY_FILE_NAME = 'ssh-master-key.bin'

/** Ensure a per-user 32-byte master secret protected by Electron safeStorage for SSH credential encryption. */
export async function ensureDesktopSecretKey({ app, safeStorage: injectedSafeStorage } = {}) {
  if (process.env.QUICKFORGE_SECRET_KEY) return process.env.QUICKFORGE_SECRET_KEY
  let safeStorage = injectedSafeStorage
  if (!safeStorage) {
    try {
      const electron = await import('electron')
      safeStorage = electron.safeStorage
    } catch {
      return null
    }
  }
  if (!safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function') return null
  if (!safeStorage.isEncryptionAvailable()) return null

  const keyPath = path.join(app.getPath('userData'), KEY_FILE_NAME)
  try {
    const encrypted = await fs.readFile(keyPath)
    const decrypted = safeStorage.decryptString(encrypted)
    if (decrypted && decrypted.length >= 32) {
      process.env.QUICKFORGE_SECRET_KEY = decrypted
      return decrypted
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') return null
  }

  try {
    const generated = randomBytes(32).toString('hex')
    const encrypted = safeStorage.encryptString(generated)
    await fs.mkdir(path.dirname(keyPath), { recursive: true })
    await fs.writeFile(keyPath, encrypted, { mode: 0o600 })
    await fs.chmod(keyPath, 0o600).catch(() => {})
    process.env.QUICKFORGE_SECRET_KEY = generated
    return generated
  } catch {
    return null
  }
}
