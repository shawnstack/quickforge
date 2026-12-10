import { describe, expect, it } from 'vitest'
import { createSessionIndexRepository } from '../../server/sqlite/session-index-repository.mjs'
import { readSessionMetadataBuckets } from '../../server/session-state-service.mjs'
import { sessionBody, withAuthoritativeFacade } from './helpers/storage-session-state-facade-test-helpers.mjs'

describe('storage facade delegation in authoritative mode', () => {
  it('single body PUT derives metadata in one transaction and never leaves an orphan', async () => {
    await withAuthoritativeFacade(async ({ storageModule, repository, counts }) => {
      const before = counts.replaceMessages
      await storageModule.writeSessionValue('one', sessionBody('one'))
      const record = repository.findBySessionId('one')
      expect(record).not.toBeNull()
      expect(record.state).toMatchObject({ id: 'one', title: 'Title one' })
      expect(record.metadata).toMatchObject({ id: 'one', messageCount: 1, title: 'Title one' })
      expect(counts.replaceMessages - before).toBe(1)
      expect(await storageModule.readStore('sessions-metadata')).toMatchObject({ one: { messageCount: 1 } })
    })
  })

  it('body PUT merge preserves metadata-owned pin/archive and unknown fields', async () => {
    await withAuthoritativeFacade(async ({ storageModule }) => {
      await storageModule.writeSessionValue('one', sessionBody('one'))
      await storageModule.atomicUpdate('sessions-metadata', (data) => {
        data.one = { ...data.one, pinnedAt: '2026-01-01T00:00:00.000Z', custom: 'keep' }
        return data
      })
      await storageModule.writeSessionValue('one', { ...sessionBody('one'), title: 'Updated', newOpaque: { keep: true } })
      const record = await storageModule.readSessionValue('one')
      expect(record).toMatchObject({ title: 'Updated', newOpaque: { keep: true }, pinnedAt: '2026-01-01T00:00:00.000Z' })
      expect((await storageModule.readStore('sessions-metadata')).one).toMatchObject({ pinnedAt: '2026-01-01T00:00:00.000Z', custom: 'keep' })
    })
  })

  it('delete is idempotent and never leaves orphan rows', async () => {
    await withAuthoritativeFacade(async ({ storageModule, repository, database }) => {
      await storageModule.writeSessionValue('one', sessionBody('one'))
      expect(await storageModule.deleteSessionWithMetadata('one')).toBe(true)
      expect(repository.findBySessionId('one')).toBeNull()
      expect(database.prepare('SELECT COUNT(*) AS c FROM sessions').get().c).toBe(0)
      expect(database.prepare('SELECT COUNT(*) AS c FROM session_messages').get().c).toBe(0)
      expect(await storageModule.deleteSessionWithMetadata('one')).toBe(false)
    })
  })

  it('clears the whole sessions store and blocks metadata-only orphans', async () => {
    await withAuthoritativeFacade(async ({ storageModule }) => {
      await storageModule.writeStore('sessions', {
        one: sessionBody('one'),
        two: sessionBody('two'),
      })
      expect(await storageModule.readStore('sessions')).toMatchObject({ one: { id: 'one' }, two: { id: 'two' } })
      await storageModule.writeStore('sessions', {})
      expect(await storageModule.readStore('sessions')).toEqual({})
      expect(await storageModule.readStore('sessions-metadata')).toEqual({})

      await storageModule.writeStore('sessions', { one: sessionBody('one') })
      const countError = await storageModule.writeStore('sessions-metadata', {}).catch((e) => e)
      expect(countError).toMatchObject({ statusCode: 409, errorCode: 'SESSION_FULL_DELETE_REQUIRED' })
      const orphanError = await storageModule.writeStore('sessions-metadata', { orphan: { id: 'orphan' } }).catch((e) => e)
      expect(orphanError).toMatchObject({ statusCode: 409, errorCode: 'SESSION_STATE_REQUIRED' })
    })
  })

  it('applies a multi-session batch in one repository transaction without half state', async () => {
    await withAuthoritativeFacade(async ({ storageModule, counts }) => {
      const before = counts.applyBatch
      const result = await storageModule.applySessionBatch([
        { store: 'sessions', type: 'set', key: 'a', value: sessionBody('a') },
        { store: 'sessions-metadata', type: 'set', key: 'a', value: { title: 'Batch A', messageCount: 1 } },
        { store: 'sessions', type: 'set', key: 'b', value: sessionBody('b') },
        { store: 'sessions-metadata', type: 'set', key: 'b', value: { title: 'Batch B', messageCount: 1 } },
      ])
      expect(result.saved).toBe(2)
      expect(counts.applyBatch - before).toBe(1)
      const sessions = await storageModule.readStore('sessions')
      expect(Object.keys(sessions).sort()).toEqual(['a', 'b'])
      const metadata = await storageModule.readStore('sessions-metadata')
      expect(metadata.a).toMatchObject({ title: 'Batch A' })
      expect(metadata.b).toMatchObject({ title: 'Batch B' })
    })
  })

  it('batch delete removes body + metadata in one transaction and is idempotent', async () => {
    await withAuthoritativeFacade(async ({ storageModule, counts }) => {
      await storageModule.writeSessionValue('a', sessionBody('a'))
      await storageModule.writeSessionValue('b', sessionBody('b'))
      const before = counts.applyBatch
      const first = await storageModule.applySessionBatch([
        { store: 'sessions', type: 'delete', key: 'a' },
        { store: 'sessions', type: 'delete', key: 'b' },
      ])
      expect(first.deleted).toBe(2)
      expect(counts.applyBatch - before).toBe(1)
      expect(await storageModule.readStore('sessions')).toEqual({})
      expect(await storageModule.readStore('sessions-metadata')).toEqual({})
      const second = await storageModule.applySessionBatch([{ store: 'sessions', type: 'delete', key: 'a' }])
      expect(second.deleted).toBe(0)
    })
  })

  it('atomic session record update keeps body + metadata consistent', async () => {
    await withAuthoritativeFacade(async ({ storageModule, repository, counts }) => {
      await storageModule.writeSessionValue('one', sessionBody('one', { messages: [1, 2, 3].map((i) => ({ role: 'user', content: `m${i}` })) }))
      const before = counts.replaceMessages
      const updated = await storageModule.atomicSessionRecordUpdate('one', ({ state, metadata }) => ({
        state: { ...state, messages: state.messages.slice(0, 2) },
        metadata: { ...metadata, messageCount: 2, preview: 'preview' },
      }))
      expect(updated.messageCount).toBe(2)
      expect(updated.messageStoragePlan).toBe('replace')
      expect(counts.replaceMessages - before).toBe(1)
      expect(repository.messageCount({ scope: 'global', sessionId: 'one' })).toBe(2)
      expect(repository.findBySessionId('one').metadata).toMatchObject({ messageCount: 2, preview: 'preview' })
    })
  })

  it('metadata PUT without an existing body is rejected with a stable 409', async () => {
    await withAuthoritativeFacade(async ({ storageModule }) => {
      const error = await storageModule.atomicUpdate('sessions-metadata', (data) => {
        data.ghost = { id: 'ghost', title: 'ghost' }
        return data
      }).catch((e) => e)
      expect(error).toMatchObject({ statusCode: 409, errorCode: 'SESSION_STATE_REQUIRED' })
    })
  })

  it('clears pinned/archive state with explicit null and updates index filters', async () => {
    await withAuthoritativeFacade(async ({ storageModule, repository, database }) => {
      const sessionIndex = createSessionIndexRepository(database)
      await storageModule.writeSessionValue('one', sessionBody('one'))
      await storageModule.atomicUpdate('sessions-metadata', (data) => {
        data.one = {
          ...data.one,
          pinnedAt: '2026-01-01T00:00:00.000Z',
          archivedAt: '2026-02-01T00:00:00.000Z',
        }
        return data
      })

      expect(sessionIndex.listPage({
        scopeMode: 'all', archive: 'only', pinnedOnly: true,
        sort: 'pinnedAt', direction: 'desc', limit: 20, offset: 0,
      }).values.map((value) => value.id)).toEqual(['one'])

      await storageModule.applySessionBatch([
        { store: 'sessions', type: 'set', key: 'one', value: { archivedAt: null } },
        { store: 'sessions-metadata', type: 'set', key: 'one', value: { pinnedAt: null, archivedAt: null } },
      ])

      const record = repository.findBySessionId('one')
      expect(record.state).not.toHaveProperty('pinnedAt')
      expect(record.state).not.toHaveProperty('archivedAt')
      expect(record.metadata).not.toHaveProperty('pinnedAt')
      expect(record.metadata).not.toHaveProperty('archivedAt')
      expect(database.prepare("SELECT pinned_at, archived_at FROM sessions WHERE session_id = 'one'").get()).toEqual({ pinned_at: null, archived_at: null })
      expect(sessionIndex.listPage({
        scopeMode: 'all', archive: 'only', pinnedOnly: false,
        sort: 'lastModified', direction: 'desc', limit: 20, offset: 0,
      }).total).toBe(0)
      expect(sessionIndex.listPage({
        scopeMode: 'all', archive: 'exclude', pinnedOnly: true,
        sort: 'pinnedAt', direction: 'desc', limit: 20, offset: 0,
      }).total).toBe(0)
      expect(sessionIndex.listPage({
        scopeMode: 'all', archive: 'exclude', pinnedOnly: false,
        sort: 'lastModified', direction: 'desc', limit: 20, offset: 0,
      }).values.map((value) => value.id)).toEqual(['one'])
    })
  })

  it('applies sessions-metadata updates per bucket and never merges project entries into global', async () => {
    await withAuthoritativeFacade(async ({ storageModule, repository }) => {
      await storageModule.writeSessionValue('g1', sessionBody('g1'))
      await storageModule.writeSessionValue('p1', sessionBody('p1', { scope: 'project', projectId: 'proj' }))

      const seenBuckets = []
      const result = await storageModule.atomicUpdate('sessions-metadata', (data) => {
        seenBuckets.push(Object.keys(data))
        for (const [id, meta] of Object.entries(data)) data[id] = { ...meta, taskStatus: 'idle', marker: id }
        return data
      })

      expect(seenBuckets).toEqual([['g1'], ['p1']])
      expect(result).toMatchObject({ p1: { marker: 'p1' } })

      const buckets = readSessionMetadataBuckets()
      expect(buckets.map((bucket) => bucket.scope)).toEqual(['global', 'project'])
      expect(Object.keys(buckets[0].metadata)).toEqual(['g1'])
      expect(Object.keys(buckets[1].metadata)).toEqual(['p1'])
      expect(buckets[0].metadata.g1).toMatchObject({ marker: 'g1' })
      expect(buckets[1].metadata.p1).toMatchObject({ marker: 'p1', projectId: 'proj' })
      expect(buckets[0].metadata.p1).toBeUndefined()

      expect(repository.get('global', null, 'g1').metadata).toMatchObject({ marker: 'g1' })
      expect(repository.get('project', 'proj', 'p1').metadata).toMatchObject({ marker: 'p1' })
      expect(await storageModule.readStore('sessions-metadata')).toMatchObject({ g1: { marker: 'g1' }, p1: { marker: 'p1' } })
    })
  })
})
