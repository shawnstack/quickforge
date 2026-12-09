import { describe, expect, it, vi } from 'vitest'
import path from 'node:path'
import os from 'node:os'
import { promises as fs } from 'node:fs'

async function withTempStorage(testFn) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qf-pin-test-'))
  const previous = process.env.QUICKFORGE_DATA_DIR
  process.env.QUICKFORGE_DATA_DIR = tmpDir
  vi.resetModules()
  const database = await import('../../server/sqlite/database.mjs')
  try {
    await database.closeSqliteStorage().catch(() => {})
    await database.initializeSqliteStorage()
    const storageUrl = new URL(`../../server/storage.mjs?test=${Date.now()}-${Math.random()}`, import.meta.url)
    const storage = await import(/* @vite-ignore */ storageUrl.href)
    await testFn(storage)
  } finally {
    await database.closeSqliteStorage().catch(() => {})
    const { flushLogger } = await import('../../server/utils/logger.mjs')
    flushLogger()
    if (previous === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previous
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
}

const PINNED_AT = '2024-01-01T00:00:00.000Z'

describe('sessions-metadata write serialization (pin vs persist)', () => {
  it('keeps pinnedAt when a persist rebuild follows a pin (sequential)', async () => {
    await withTempStorage(async ({ ensureStorage, writeSessionValue, atomicUpdate, atomicSessionMetadataUpdate, readStore }) => {
      await ensureStorage()
      const sessionId = 's1'

      await writeSessionValue(sessionId, { id: sessionId, scope: 'global', title: 't', messages: [{ role: 'user', content: 'hi' }] })
      await atomicUpdate('sessions-metadata', (data) => {
        data[sessionId] = { ...data[sessionId], pinnedAt: PINNED_AT }
        return data
      })
      await atomicSessionMetadataUpdate('global', null, (data) => {
        const existing = data[sessionId]
        data[sessionId] = { ...existing, id: sessionId, title: 't', messageCount: 9 }
        return data
      })

      const final = await readStore('sessions-metadata')
      expect(final[sessionId]?.pinnedAt).toBe(PINNED_AT)
    })
  })

  it('does not drop pinnedAt when pin and persist race (concurrent)', async () => {
    await withTempStorage(async ({ ensureStorage, writeSessionValue, atomicUpdate, atomicSessionMetadataUpdate, readStore }) => {
      await ensureStorage()
      const sessionId = 's1'

      await writeSessionValue(sessionId, { id: sessionId, scope: 'global', title: 't', messages: [{ role: 'user', content: 'hi' }] })

      for (let i = 0; i < 30; i += 1) {
        await Promise.all([
          atomicUpdate('sessions-metadata', (data) => {
            data[sessionId] = { ...data[sessionId], pinnedAt: PINNED_AT }
            return data
          }),
          atomicSessionMetadataUpdate('global', null, (data) => {
            const existing = data[sessionId]
            data[sessionId] = { ...existing, id: sessionId, title: 't', messageCount: 2 + i }
            return data
          }),
        ])
      }

      const final = await readStore('sessions-metadata')
      expect(final[sessionId]?.pinnedAt).toBe(PINNED_AT)
    })
  })
})
