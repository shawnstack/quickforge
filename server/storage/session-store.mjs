import { promises as fs } from 'node:fs'
import path from 'node:path'

/** Load the authoritative SQLite session-state service lazily to avoid module cycles. */
async function sessionStateFacade() {
  return import('../session-state-service.mjs')
}

/** Remove session asset sidecars best-effort after an authoritative commit. */
async function cleanupSessionAssetsBestEffort(bucket, sessionId) {
  try {
    const { deleteSessionAssets } = await import('../session-assets.mjs')
    await deleteSessionAssets(bucket, sessionId)
  } catch {
    return
  }
}

/**
 * Create session-domain storage operations (SQLite facade routing, non-SQLite
 * per-bucket JSON stores, and offline v1 JSON export/import helpers).
 */
export function createSessionStorage(ctx, { assertSafePathSegment, sessionBucket, ensureStorage }) {
  const {
    bumpStoreRevision,
    sessionStoreFile,
    sessionDataFile,
    readJsonFile,
    writeJsonAtomic,
    listProjectIds,
    listSessionDataFiles,
    listSessionStoreFiles,
  } = ctx

  async function writeSessionStateJsonBody(bucket, sessionId, state) {
    await ensureStorage()
    await writeJsonAtomic(sessionDataFile(sessionId, bucket), state)
  }

  async function writeSessionStateMetadataBucket(bucket, metadata) {
    await ensureStorage()
    await writeJsonAtomic(sessionStoreFile('sessions-metadata', bucket), metadata ?? {})
  }

  async function removeSessionStateJsonBody(bucket, sessionId) {
    await fs.rm(sessionDataFile(sessionId, bucket), { force: true })
  }

  /** Streaming adapter over legacy per-bucket session JSON files for startup import and offline export. */
  function createPhysicalSessionStateFsAdapter() {
    return {
      async *listBuckets() {
        await ensureStorage()
        yield { scope: 'global', projectId: null }
        for (const projectId of await listProjectIds()) yield { scope: 'project', projectId }
      },
      async *listSessionFiles(bucket) {
        for (const file of await listSessionDataFiles(bucket)) yield path.basename(file, '.json')
      },
      readSessionState(bucket, sessionId) {
        return readJsonFile(sessionDataFile(sessionId, bucket), null)
      },
      readMetadataBucket(bucket) {
        return readJsonFile(sessionStoreFile('sessions-metadata', bucket), {})
      },
    }
  }

  async function saveSessionBodyViaFacade(facade, sessionId, value) {
    const saved = await facade.saveSessionBody(sessionId, value)
    bumpStoreRevision('sessions-metadata')
    return saved.state
  }

  async function atomicSessionStateUpdateViaFacade(facade, sessionId, updateFn) {
    const updated = await facade.atomicSessionStateUpdate(sessionId, updateFn)
    bumpStoreRevision('sessions-metadata')
    return updated
  }

  /** Commit authoritative session deletion first, then clean asset sidecars best-effort. */
  async function deleteSessionStateViaFacade(facade, sessionId) {
    const record = facade.readSessionStateRecord(sessionId)
    const bucket = record ? (record.scope === 'project' ? { scope: 'project', projectId: record.projectId } : { scope: 'global' }) : null
    const deleted = await facade.deleteSessionState(sessionId)
    if (deleted) {
      bumpStoreRevision('sessions-metadata')
      if (bucket) await cleanupSessionAssetsBestEffort(bucket, sessionId)
    }
    return deleted
  }

  async function atomicSessionMetadataUpdateViaFacade(facade, scope, projectId, updateFn) {
    const updated = await facade.atomicSessionMetadataStateUpdate(scope, projectId, updateFn)
    bumpStoreRevision('sessions-metadata')
    return updated
  }

  async function atomicSessionRecordUpdateViaFacade(facade, sessionId, updateFn) {
    const updated = await facade.atomicSessionRecordUpdate(sessionId, updateFn)
    bumpStoreRevision('sessions-metadata')
    return updated
  }

  /**
   * Apply updateFn per metadata bucket with bounded CAS retry so async worker
   * writes interleaving between bucket read and commit never drop updates.
   */
  async function atomicSessionMetadataBucketUpdateViaFacade(facade, updateFn, { maxRetries = 3 } = {}) {
    const buckets = facade.readSessionMetadataBuckets()
    const targets = buckets.length > 0 ? buckets : [{ scope: 'global', projectId: null, metadata: {} }]
    let updated = {}
    for (const bucket of targets) {
      for (let attempt = 0; attempt < maxRetries; attempt += 1) {
        try {
          updated = await facade.updateSessionMetadataBucket(bucket.scope, bucket.projectId, (current) => updateFn(current))
          break
        } catch (error) {
          if (error?.errorCode !== 'SESSION_STATE_CONFLICT' || attempt === maxRetries - 1) throw error
        }
      }
    }
    bumpStoreRevision('sessions-metadata')
    return updated
  }

  async function atomicSessionStoreReplaceViaFacade(facade, updateFn) {
    const current = await facade.readSessionStateStore('sessions')
    const updated = await updateFn(current)
    await facade.replaceSessionStateStore('sessions', updated)
    bumpStoreRevision('sessions-metadata')
    return updated
  }

  async function findSessionBucketByDataFile(sessionId) {
    assertSafePathSegment(sessionId)
    const buckets = [
      { scope: 'global' },
      ...(await listProjectIds()).map((projectId) => ({ scope: 'project', projectId })),
    ]

    for (const bucket of buckets) {
      const file = sessionDataFile(sessionId, bucket)
      try {
        const stat = await fs.stat(file)
        if (stat.isFile()) return bucket
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }
    }

    return null
  }

  /** Resolve a session bucket from SQLite first, falling back to legacy JSON files. */
  async function findSessionBucket(sessionId) {
    const facade = await sessionStateFacade()
    const record = facade.readSessionStateRecord(sessionId)
    if (record) return record.scope === 'project' ? { scope: 'project', projectId: record.projectId } : { scope: 'global' }
    return findSessionBucketByDataFile(sessionId)
  }

  async function readSessionValue(sessionId) {
    const facade = await sessionStateFacade()
    return facade.readSessionStateValue(sessionId)
  }

  async function writeSessionValue(sessionId, value) {
    const facade = await sessionStateFacade()
    return saveSessionBodyViaFacade(facade, sessionId, value)
  }

  async function atomicSessionValueUpdate(sessionId, updateFn) {
    const facade = await sessionStateFacade()
    return atomicSessionStateUpdateViaFacade(facade, sessionId, updateFn)
  }

  async function deleteSessionValue(sessionId) {
    const facade = await sessionStateFacade()
    return deleteSessionStateViaFacade(facade, sessionId)
  }

  async function isSessionStateAuthoritative() {
    return true
  }

  async function writeSessionValueWithMetadata(sessionId, value) {
    const facade = await sessionStateFacade()
    return saveSessionBodyViaFacade(facade, sessionId, value)
  }

  async function deleteSessionWithMetadata(sessionId) {
    const facade = await sessionStateFacade()
    return deleteSessionStateViaFacade(facade, sessionId)
  }

  async function atomicSessionRecordUpdate(sessionId, updateFn) {
    const facade = await sessionStateFacade()
    return atomicSessionRecordUpdateViaFacade(facade, sessionId, updateFn)
  }

  /** Apply a multi-session batch transaction and clean deleted session assets afterwards. */
  async function applySessionBatch(operations) {
    if (!Array.isArray(operations) || operations.length === 0) throw new TypeError('Session batch operations are required')
    const facade = await sessionStateFacade()
    const deletedRecords = []
    for (const operation of operations) {
      if (operation?.type !== 'delete' || operation?.store !== 'sessions') continue
      const record = facade.readSessionStateRecord(operation.key)
      if (record) deletedRecords.push(record)
    }
    const result = await facade.applySessionBatch(operations)
    for (const record of deletedRecords) {
      const bucket = record.scope === 'project' ? { scope: 'project', projectId: record.projectId } : { scope: 'global' }
      await cleanupSessionAssetsBestEffort(bucket, record.sessionId)
    }
    bumpStoreRevision('sessions-metadata')
    return result
  }

  /** Read non-SQLite per-bucket stores such as scheduled-tasks and custom-agents. */
  async function readSessionStore(storeName) {
    const result = { ...await readJsonFile(sessionStoreFile(storeName, { scope: 'global' }), {}) }
    for (const projectId of await listProjectIds()) {
      const data = await readJsonFile(sessionStoreFile(storeName, { scope: 'project', projectId }), {})
      Object.assign(result, data)
    }
    return result
  }

  async function readSessionStoreScoped(storeName, scope, projectId) {
    await ensureStorage()
    if (storeName === 'sessions' || storeName === 'sessions-metadata') {
      const facade = await sessionStateFacade()
      return facade.readSessionStateStore(storeName, { scope, projectId })
    }
    const file = sessionStoreFile(storeName, { scope, projectId })
    return readJsonFile(file, {})
  }

  /** Read physical JSON metadata buckets for offline tooling and downgrade layouts. */
  async function readPhysicalSessionMetadataBuckets() {
    await ensureStorage()
    const buckets = [
      {
        scope: 'global',
        projectId: null,
        metadata: await readJsonFile(sessionStoreFile('sessions-metadata', { scope: 'global' }), {}),
      },
    ]
    for (const projectId of await listProjectIds()) {
      buckets.push({
        scope: 'project',
        projectId,
        metadata: await readJsonFile(sessionStoreFile('sessions-metadata', { scope: 'project', projectId }), {}),
      })
    }
    return buckets
  }

  async function readAuthoritativeSessionMetadataBuckets() {
    const facade = await sessionStateFacade()
    return facade.readSessionMetadataBuckets()
  }

  /** Write non-SQLite per-bucket JSON stores grouped by global/project scope. */
  async function writeSessionStore(storeName, data) {
    const buckets = new Map()

    for (const [key, value] of Object.entries(data || {})) {
      const bucket = sessionBucket(value)
      const bucketKey = bucket.scope === 'project' ? `project:${bucket.projectId}` : 'global'
      if (!buckets.has(bucketKey)) buckets.set(bucketKey, { bucket, data: {} })
      buckets.get(bucketKey).data[key] = value
    }

    const filesToWrite = new Set(await listSessionStoreFiles(storeName))
    for (const { bucket } of buckets.values()) {
      filesToWrite.add(sessionStoreFile(storeName, bucket))
    }

    await Promise.all(
      [...filesToWrite].map(async (file) => {
        const bucketEntry = [...buckets.values()].find((entry) => sessionStoreFile(storeName, entry.bucket) === file)
        await writeJsonAtomic(file, bucketEntry?.data ?? {})
      }),
    )
  }

  async function atomicSessionMetadataUpdate(scope, projectId, updateFn) {
    const facade = await sessionStateFacade()
    return atomicSessionMetadataUpdateViaFacade(facade, scope, projectId, updateFn)
  }

  async function readSessionKeys(options = {}) {
    await ensureStorage()
    const facade = await sessionStateFacade()
    return facade.readSessionKeys(options)
  }

  async function hasSession(sessionId) {
    await ensureStorage()
    const facade = await sessionStateFacade()
    return facade.hasSession(sessionId)
  }

  async function readSessionIdentityRows() {
    await ensureStorage()
    const facade = await sessionStateFacade()
    return facade.readSessionIdentityRows()
  }

  async function readAuthoritativeSessionStore(storeName) {
    const facade = await sessionStateFacade()
    return facade.readSessionStateStore(storeName)
  }

  async function writeAuthoritativeSessionStore(storeName, data) {
    const facade = await sessionStateFacade()
    if (storeName === 'sessions') {
      const removed = facade.readSessionIdentityRows().filter((row) => !Object.hasOwn(data || {}, row.session_id))
      await facade.replaceSessionStateStore(storeName, data)
      for (const row of removed) {
        const bucket = row.scope === 'project' ? { scope: 'project', projectId: row.project_id } : { scope: 'global' }
        await cleanupSessionAssetsBestEffort(bucket, row.session_id)
      }
    } else {
      await facade.replaceSessionStateStore(storeName, data)
    }
    bumpStoreRevision(storeName === 'sessions' ? 'sessions-metadata' : storeName)
  }

  async function atomicAuthoritativeSessionStoreUpdate(storeName, updateFn) {
    const facade = await sessionStateFacade()
    if (storeName === 'sessions-metadata') return atomicSessionMetadataBucketUpdateViaFacade(facade, updateFn)
    return atomicSessionStoreReplaceViaFacade(facade, updateFn)
  }

  return {
    writeSessionStateJsonBody,
    writeSessionStateMetadataBucket,
    removeSessionStateJsonBody,
    createPhysicalSessionStateFsAdapter,
    findSessionBucket,
    readSessionValue,
    writeSessionValue,
    atomicSessionValueUpdate,
    deleteSessionValue,
    isSessionStateAuthoritative,
    writeSessionValueWithMetadata,
    deleteSessionWithMetadata,
    atomicSessionRecordUpdate,
    applySessionBatch,
    readSessionStore,
    readSessionStoreScoped,
    readPhysicalSessionMetadataBuckets,
    readAuthoritativeSessionMetadataBuckets,
    writeSessionStore,
    atomicSessionMetadataUpdate,
    readSessionKeys,
    hasSession,
    readSessionIdentityRows,
    readAuthoritativeSessionStore,
    writeAuthoritativeSessionStore,
    atomicAuthoritativeSessionStoreUpdate,
  }
}
