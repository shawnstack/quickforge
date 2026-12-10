import { vi } from 'vitest'
import path from 'node:path'
import os from 'node:os'
import { promises as fs } from 'node:fs'

/**
 * Create a temp data dir, reset module cache, and freshly import backup + storage
 * so that dataDir / storageDir pick up the temp QUICKFORGE_DATA_DIR.
 */
export async function withTempBackup(testFn) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-backup-test-'))
  const previous = process.env.QUICKFORGE_DATA_DIR
  process.env.QUICKFORGE_DATA_DIR = tmpDir
  vi.resetModules()
  const database = await import('../../../server/sqlite/database.mjs')
  try {
    await database.initializeSqliteStorage()
    const lanAccessRepoModule = await import('../../../server/sqlite/lan-access-repository.mjs')
    const lanAccessService = await import('../../../server/lan-access-service.mjs')
    lanAccessService.configureLanAccessService({ repository: lanAccessRepoModule.createLanAccessRepository() })
    await lanAccessService.initializeLanAccessService()
    const backup = await import('../../../server/routes/backup.mjs')
    const storage = await import('../../../server/storage.mjs')
    await storage.ensureStorage()
    await testFn(backup, storage)
  } finally {
    await database.closeSqliteStorage().catch(() => {})
    const { flushLogger } = await import('../../../server/utils/logger.mjs')
    flushLogger()
    if (previous === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previous
    vi.resetModules()
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
}

export function mockRes() {
  const res = { headersSent: false, _status: null, _body: '' }
  res.writeHead = (status) => { res._status = status; res.headersSent = true }
  res.end = (body) => { res._body = body ?? '' }
  return res
}

export function mockReq(jsonBody) {
  const text = JSON.stringify(jsonBody)
  return {
    [Symbol.asyncIterator]() {
      let i = 0
      const chunks = [text]
      return {
        async next() {
          if (i < chunks.length) return { value: Buffer.from(chunks[i++]), done: false }
          return { done: true }
        },
      }
    },
  }
}

export function makeBackup(data, { includeSecrets = false } = {}) {
  return {
    app: 'quickforge',
    version: 1,
    exportedAt: new Date().toISOString(),
    scope: 'all',
    includeSecrets,
    data,
  }
}

export async function callImport(backup, _storage, body) {
  const url = new URL('http://localhost/api/backup/import')
  const req = { method: 'POST', ...mockReq(body) }
  const res = mockRes()
  await backup.handleBackupApi(req, res, url, backup.createInternalBackupContext())
  return { res, json: JSON.parse(res._body || '{}') }
}

export async function callImportHttp(backup, body) {
  const url = new URL('http://localhost/api/backup/import')
  const req = { method: 'POST', ...mockReq(body) }
  const res = mockRes()
  await backup.handleBackupApi(req, res, url)
  return { res, json: JSON.parse(res._body || '{}') }
}

export async function callImportWithToken(backup, body) {
  const url = new URL('http://localhost/api/backup/import')
  const req = { method: 'POST', ...mockReq(body) }
  const res = mockRes()
  await backup.handleBackupApi(req, res, url)
  return { res, json: JSON.parse(res._body || '{}') }
}

export async function callExport(backup, urlText = 'http://localhost/api/backup/export') {
  const url = new URL(urlText)
  const res = mockRes()
  await backup.handleBackupApi({ method: 'GET' }, res, url)
  return { res, json: JSON.parse(res._body || '{}') }
}

export async function callInspectFile(backup, text) {
  const url = new URL('http://localhost/api/backup/inspect-file')
  const req = {
    method: 'POST',
    [Symbol.asyncIterator]() {
      let done = false
      return {
        async next() {
          if (done) return { done: true }
          done = true
          return { value: Buffer.from(text), done: false }
        },
      }
    },
  }
  const res = mockRes()
  await backup.handleBackupApi(req, res, url)
  return { res, json: JSON.parse(res._body || '{}') }
}
