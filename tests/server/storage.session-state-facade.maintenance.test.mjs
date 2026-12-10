import { describe, expect, it } from 'vitest'
import { callRoute, sessionBody, withAuthoritativeFacade } from './helpers/storage-session-state-facade-test-helpers.mjs'

describe('auto-archive in authoritative mode (single atomic transaction)', () => {
  function daysAgo(now, days) {
    return new Date(now - days * 24 * 60 * 60 * 1000).toISOString()
  }

  it('archives body + metadata in one repository transaction with no half state', async () => {
    await withAuthoritativeFacade(async ({ storageModule, repository, counts }) => {
      const now = Date.UTC(2026, 0, 31)
      await storageModule.ensureStorage()
      await storageModule.atomicUpdate('settings', (data) => {
        data['auto-archive-settings'] = { enabled: true }
        return data
      })
      await storageModule.writeSessionValue('old', sessionBody('old', {
        createdAt: daysAgo(now, 50),
        lastModified: daysAgo(now, 50),
        messages: [{ role: 'user', content: 'stale', timestamp: daysAgo(now, 50) }],
      }))
      await storageModule.atomicUpdate('sessions-metadata', (data) => {
        data.old = { id: 'old', scope: 'global', stateVersion: 1, title: 'old', createdAt: daysAgo(now, 50), lastModified: daysAgo(now, 50), messageCount: 1 }
        return data
      })
      await storageModule.writeSessionValue('fresh', sessionBody('fresh', {
        createdAt: daysAgo(now, 1),
        lastModified: daysAgo(now, 1),
      }))
      await storageModule.atomicUpdate('sessions-metadata', (data) => {
        data.fresh = { id: 'fresh', scope: 'global', stateVersion: 1, title: 'fresh', createdAt: daysAgo(now, 1), lastModified: daysAgo(now, 1), messageCount: 1 }
        return data
      })

      const before = counts.save
      const autoArchive = await import('../../server/auto-archive.mjs')
      const result = await autoArchive.archiveInactiveSessions({ now, storage: storageModule })

      expect(result).toMatchObject({ archivedCount: 1, archivedSessionIds: ['old'] })
      expect(counts.save - before).toBe(1)
      const record = repository.findBySessionId('old')
      expect(record.state.archivedAt).toBe(new Date(now).toISOString())
      expect(record.metadata.archivedAt).toBe(new Date(now).toISOString())
      expect(repository.findBySessionId('fresh').state.archivedAt).toBeUndefined()
    })
  })

  it('skips without committing anything when the session is still active at archive time', async () => {
    await withAuthoritativeFacade(async ({ storageModule, repository, counts }) => {
      const now = Date.UTC(2026, 0, 31)
      await storageModule.ensureStorage()
      await storageModule.atomicUpdate('settings', (data) => {
        data['auto-archive-settings'] = { enabled: true }
        return data
      })
      await storageModule.writeSessionValue('recent', sessionBody('recent', {
        createdAt: daysAgo(now, 50),
        lastModified: daysAgo(now, 50),
      }))
      await storageModule.atomicUpdate('sessions-metadata', (data) => {
        data.recent = { id: 'recent', scope: 'global', stateVersion: 1, title: 'recent', createdAt: daysAgo(now, 50), lastModified: daysAgo(now, 1), messageCount: 1 }
        return data
      })

      const before = counts.save
      const autoArchive = await import('../../server/auto-archive.mjs')
      const result = await autoArchive.archiveInactiveSessions({ now, storage: storageModule })

      expect(result).toMatchObject({ archivedCount: 0 })
      expect(counts.save - before).toBe(0)
      expect(repository.findBySessionId('recent').state.archivedAt).toBeUndefined()
      expect(repository.findBySessionId('recent').metadata.archivedAt).toBeUndefined()
    })
  })
})

describe('POST /api/storage/maintenance/verify-session-integrity', () => {
  it('runs the lightweight check by default and the full per-row digest check with full: true', async () => {
    await withAuthoritativeFacade(async ({ storageModule, routeModule, repository }) => {
      await storageModule.writeSessionValue('one', sessionBody('one'))

      const quick = await callRoute(routeModule, 'POST', '/api/storage/maintenance/verify-session-integrity')
      expect(quick.status).toBe(200)
      expect(quick.payload).toMatchObject({ ok: true, count: 1, full: false, lightweight: true, digest: null })
      expect(quick.payload.durationMs).toBeGreaterThanOrEqual(0)

      const full = await callRoute(routeModule, 'POST', '/api/storage/maintenance/verify-session-integrity', { full: true })
      expect(full.status).toBe(200)
      expect(full.payload).toMatchObject({ ok: true, count: 1, full: true, invalidRecords: 0, invalidMessageDigests: 0, invalidMessageRepresentations: 0 })
      expect(full.payload.digest).toBe(repository.digest())
      expect(full.payload.durationMs).toBeGreaterThanOrEqual(0)
    })
  })

  it('full verification surfaces silent message-row digest rot that the lightweight check misses', async () => {
    await withAuthoritativeFacade(async ({ storageModule, routeModule, database }) => {
      await storageModule.writeSessionValue('one', sessionBody('one'))
      database.prepare("UPDATE session_messages SET message_digest = ? WHERE session_id = 'one'").run('f'.repeat(64))
      const quick = await callRoute(routeModule, 'POST', '/api/storage/maintenance/verify-session-integrity')
      expect(quick.payload).toMatchObject({ ok: true, lightweight: true })
      const full = await callRoute(routeModule, 'POST', '/api/storage/maintenance/verify-session-integrity', { full: true })
      expect(full.payload).toMatchObject({ ok: false, invalidMessageDigests: 1 })
    })
  })
})
