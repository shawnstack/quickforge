import { describe, expect, it } from 'vitest'
import { readSessionStateValue } from '../../server/session-state-service.mjs'
import { callRoute, sessionBody, withAuthoritativeFacade } from './helpers/storage-session-state-facade-test-helpers.mjs'

describe('batch route endpoint (POST /api/storage/batch)', () => {
  it('commits sessions + sessions-metadata set/delete in one request', async () => {
    await withAuthoritativeFacade(async ({ routeModule, repository, counts }) => {
      const before = counts.applyBatch
      const response = await callRoute(routeModule, 'POST', '/api/storage/batch', {
        operations: [
          { store: 'sessions', type: 'set', key: 'a', value: sessionBody('a') },
          { store: 'sessions-metadata', type: 'set', key: 'a', value: { title: 'Route A', messageCount: 1 } },
        ],
      })
      expect(response).toMatchObject({ ok: true, status: 200 })
      expect(response.payload).toMatchObject({ ok: true, saved: 1, deleted: 0 })
      expect(counts.applyBatch - before).toBe(1)
      const record = repository.findBySessionId('a')
      expect(record.state).toMatchObject({ id: 'a' })
      expect(record.metadata).toMatchObject({ title: 'Route A' })
    })
  })

  it('maps expectedStateVersion conflicts to stable 409 SESSION_STATE_CONFLICT', async () => {
    await withAuthoritativeFacade(async ({ routeModule, storageModule }) => {
      await storageModule.writeSessionValue('a', sessionBody('a'))
      const response = await callRoute(routeModule, 'POST', '/api/storage/batch', {
        operations: [
          { store: 'sessions', type: 'set', key: 'a', value: sessionBody('a', { title: 'Stale' }), expectedStateVersion: 99 },
        ],
      })
      expect(response.ok).toBe(false)
      expect(response.status).toBe(409)
      expect(response.code).toBe('SESSION_STATE_CONFLICT')
    })
  })

  it('maps cross-bucket duplicates to stable 409 SESSION_STATE_DUPLICATE_ID', async () => {
    await withAuthoritativeFacade(async ({ routeModule, storageModule }) => {
      await storageModule.writeSessionValue('dup', sessionBody('dup'))
      const response = await callRoute(routeModule, 'POST', '/api/storage/batch', {
        operations: [
          { store: 'sessions', type: 'set', key: 'dup', value: sessionBody('dup', { scope: 'project', projectId: 'p' }) },
        ],
      })
      expect(response.ok).toBe(false)
      expect(response.status).toBe(409)
      expect(response.code).toBe('SESSION_STATE_DUPLICATE_ID')
    })
  })

  it('rejects invalid batch input with 400', async () => {
    await withAuthoritativeFacade(async ({ routeModule }) => {
      const response = await callRoute(routeModule, 'POST', '/api/storage/batch', { operations: [] })
      expect(response).toMatchObject({ ok: false, status: 400 })
      const badStore = await callRoute(routeModule, 'POST', '/api/storage/batch', {
        operations: [{ store: 'settings', type: 'set', key: 'x', value: {} }],
      })
      expect(badStore).toMatchObject({ ok: false, status: 400 })
    })
  })

  it('accepts the two-operation delete as one transaction', async () => {
    await withAuthoritativeFacade(async ({ routeModule, storageModule, repository }) => {
      await storageModule.writeSessionValue('del', sessionBody('del'))
      expect(repository.findBySessionId('del')).not.toBeNull()

      const response = await callRoute(routeModule, 'POST', '/api/storage/batch', {
        operations: [
          { store: 'sessions', type: 'delete', key: 'del' },
          { store: 'sessions-metadata', type: 'delete', key: 'del' },
        ],
      })

      expect(response).toMatchObject({ ok: true, status: 200, payload: { deleted: 1 } })
      expect(repository.findBySessionId('del')).toBeNull()
      expect(await storageModule.readSessionValue('del')).toBeNull()
      expect((await storageModule.readStore('sessions-metadata')).del).toBeUndefined()
    })
  })

  it('still rejects a metadata-only delete without a paired sessions delete', async () => {
    await withAuthoritativeFacade(async ({ routeModule, storageModule }) => {
      await storageModule.writeSessionValue('keep', sessionBody('keep'))
      const response = await callRoute(routeModule, 'POST', '/api/storage/batch', {
        operations: [{ store: 'sessions-metadata', type: 'delete', key: 'keep' }],
      })
      expect(response).toMatchObject({ ok: false, status: 400, message: 'Metadata-only delete is not allowed' })
      expect(await storageModule.readSessionValue('keep')).not.toBeNull()
    })
  })

  it('destroys the in-memory agent before the batch delete commits', async () => {
    await withAuthoritativeFacade(async ({ routeModule, storageModule }) => {
      await storageModule.writeSessionValue('gone', sessionBody('gone'))
      const destroyed = []
      routeModule.configureStorageSessionAgentDisposal({ destroy: async (id) => { destroyed.push(id) } })
      const response = await callRoute(routeModule, 'POST', '/api/storage/batch', {
        operations: [
          { store: 'sessions', type: 'delete', key: 'gone' },
          { store: 'sessions-metadata', type: 'delete', key: 'gone' },
        ],
      })
      expect(response).toMatchObject({ ok: true, status: 200 })
      expect(destroyed).toEqual(['gone'])
      expect(await storageModule.readSessionValue('gone')).toBeNull()
    })
  })

  it('destroys the in-memory agent before the single-key sessions DELETE', async () => {
    await withAuthoritativeFacade(async ({ routeModule, storageModule }) => {
      await storageModule.writeSessionValue('one', sessionBody('one'))
      const destroyed = []
      routeModule.configureStorageSessionAgentDisposal({ destroy: async (id) => { destroyed.push(id) } })
      const response = await callRoute(routeModule, 'DELETE', '/api/storage/sessions/key/one')
      expect(response).toMatchObject({ ok: true, status: 200 })
      expect(destroyed).toEqual(['one'])
      expect(await storageModule.readSessionValue('one')).toBeNull()
    })
  })

  it('is gated while session state maintenance is active (423)', async () => {
    await withAuthoritativeFacade(async ({ routeModule, database }) => {
      const now = new Date().toISOString()
      const expires = new Date(Date.now() + 60_000).toISOString()
      database.prepare(`INSERT INTO session_state_maintenance_lock
        (singleton, owner, owner_pid, fencing, operation, acquired_at, heartbeat_at, expires_at)
        VALUES (1, 'route-test-owner', 424242, 1, 'test', ?, ?, ?)`).run(now, now, expires)
      try {
        const response = await callRoute(routeModule, 'POST', '/api/storage/batch', {
          operations: [{ store: 'sessions', type: 'set', key: 'a', value: sessionBody('a') }],
        })
        expect(response).toMatchObject({ ok: false, status: 423 })
      } finally {
        database.prepare("DELETE FROM session_state_maintenance_lock WHERE singleton = 1").run()
      }
    })
  })

  it('single PUT is atomic (no orphan) and DELETE is idempotent', async () => {
    await withAuthoritativeFacade(async ({ routeModule, storageModule }) => {
      const put = await callRoute(routeModule, 'PUT', '/api/storage/sessions/key/p1', { value: sessionBody('p1') })
      expect(put).toMatchObject({ ok: true, status: 200 })
      expect((await storageModule.readStore('sessions-metadata')).p1).toMatchObject({ messageCount: 1 })

      const firstDelete = await callRoute(routeModule, 'DELETE', '/api/storage/sessions/key/p1')
      expect(firstDelete).toMatchObject({ ok: true, status: 200 })
      expect(await storageModule.readStore('sessions')).toEqual({})
      const secondDelete = await callRoute(routeModule, 'DELETE', '/api/storage/sessions/key/p1')
      expect(secondDelete).toMatchObject({ ok: true, status: 200 })
    })
  })

  it('keeps GET/API shapes unchanged for existing read endpoints', async () => {
    await withAuthoritativeFacade(async ({ routeModule, storageModule }) => {
      await storageModule.writeSessionValue('one', sessionBody('one'))
      const has = await callRoute(routeModule, 'GET', '/api/storage/sessions/has/one')
      expect(has).toMatchObject({ ok: true, status: 200, payload: { exists: true } })
      const value = await callRoute(routeModule, 'GET', '/api/storage/sessions/key/one')
      expect(value).toMatchObject({ ok: true, status: 200 })
      expect(value.payload.value).toMatchObject({ id: 'one' })
      expect(await readSessionStateValue('one')).toMatchObject({ id: 'one' })
    })
  })
})
