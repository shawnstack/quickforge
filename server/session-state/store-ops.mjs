import {
  applyMetadataToState,
  deriveMetadata,
  isPlainObject,
  mergeMetadata,
  normalizeBucket,
  normalizeSessionSnapshotValues,
  previewFromMessages,
  synchronize,
  withoutMessages,
} from './normalize.mjs'

export function createSessionStoreOps({ storage, repository, heavyOp, assembleState, messageStoragePlan }) {
  // 仅从 sessions 表投影 meta_json 构造分桶摘要，不物化正文与消息行
  function readSessionMetadataBuckets() {
    const rows = storage().prepare('SELECT scope, project_id, session_id, meta_json FROM sessions ORDER BY scope, project_id, session_id').all()
    const buckets = new Map()
    for (const row of rows) {
      const projectId = row.scope === 'project' ? row.project_id : null
      const key = `${row.scope}\0${projectId || ''}`
      if (!buckets.has(key)) buckets.set(key, { scope: row.scope, projectId, metadata: {} })
      buckets.get(key).metadata[row.session_id] = JSON.parse(row.meta_json)
    }
    return [...buckets.values()]
  }

  function metadataBucketChanges(scope, projectId, updateFn) {
    const current = {}
    for (const bucket of readSessionMetadataBuckets()) {
      if (scope && (bucket.scope !== scope || (scope === 'project' && bucket.projectId !== projectId))) continue
      Object.assign(current, bucket.metadata)
    }
    const updated = updateFn(structuredClone(current))
    if (!isPlainObject(updated)) throw new TypeError('Updated metadata bucket must be a plain object')
    const upserts = []
    const deletes = []
    for (const sessionId of new Set([...Object.keys(current), ...Object.keys(updated)])) {
      const before = current[sessionId]
      const after = updated[sessionId]
      if (JSON.stringify(before) === JSON.stringify(after)) continue
      const existing = repository().findBySessionId(sessionId)
      if (after === undefined) {
        if (existing) deletes.push(existing)
        continue
      }
      if (!existing) {
        const error = new TypeError(`Metadata-only orphan is not allowed: ${sessionId}`)
        error.statusCode = 409
        error.errorCode = 'SESSION_STATE_REQUIRED'
        throw error
      }
      const metadata = mergeMetadata(existing.metadata, after, sessionId)
      upserts.push({ record: applyMetadataToState(existing, metadata), expectedRevision: existing.revision })
    }
    return { updated, upserts, deletes }
  }

  async function updateSessionMetadataBucket(scope, projectId, updateFn) {
    const changes = metadataBucketChanges(scope, projectId, updateFn)
    if (changes.deletes.length > 0) {
      const error = new TypeError('Metadata bucket updates cannot delete session bodies; use full session delete')
      error.errorCode = 'SESSION_FULL_DELETE_REQUIRED'
      error.statusCode = 409
      throw error
    }
    if (changes.upserts.length > 0) {
      await heavyOp('applyBatch', { upserts: changes.upserts })
    }
    return changes.updated
  }

  async function readSessionStateStore(storeName, { scope, projectId } = {}) {
    if (storeName === 'sessions-metadata') {
      const merged = {}
      for (const bucket of readSessionMetadataBuckets()) {
        if (scope && (bucket.scope !== scope || (scope === 'project' && bucket.projectId !== projectId))) continue
        Object.assign(merged, bucket.metadata)
      }
      return merged
    }
    const snapshot = await heavyOp('exportSnapshot')
    const records = snapshot.records.filter((record) => {
      if (!scope) return true
      if (record.scope !== scope) return false
      return scope !== 'project' || record.projectId === projectId
    })
    const entries = await Promise.all(records.map(async (record) => [record.sessionId, storeName === 'sessions' ? await assembleState(record) : record.metadata]))
    return Object.fromEntries(entries)
  }

  async function replaceSessionStateStore(storeName, values) {
    if (!isPlainObject(values)) throw new TypeError('Session store must be a plain object')
    const snapshot = await heavyOp('exportSnapshot')
    const current = new Map(snapshot.records.map((record) => [record.sessionId, record]))
    const records = []
    if (storeName === 'sessions') {
      for (const [sessionId, state] of Object.entries(values)) {
        if (!isPlainObject(state)) throw new TypeError(`Invalid session body: ${sessionId}`)
        const existing = current.get(sessionId)
        const nextState = { ...(existing?.state || {}), ...state, id: sessionId }
        records.push(synchronize(nextState, deriveMetadata(nextState, existing?.metadata || {}), sessionId, existing))
      }
    } else if (storeName === 'sessions-metadata') {
      if (Object.keys(values).length !== current.size) {
        const error = new TypeError('Metadata replacement cannot create or remove session bodies')
        error.errorCode = 'SESSION_FULL_DELETE_REQUIRED'
        error.statusCode = 409
        throw error
      }
      for (const [sessionId, metadataValue] of Object.entries(values)) {
        const existing = current.get(sessionId)
        if (!existing || !isPlainObject(metadataValue)) {
          const error = new TypeError(`Metadata-only orphan is not allowed: ${sessionId}`)
          error.statusCode = 409
          error.errorCode = 'SESSION_STATE_REQUIRED'
          throw error
        }
        const metadata = mergeMetadata(existing.metadata, metadataValue, sessionId)
        records.push(applyMetadataToState(existing, metadata))
      }
    } else {
      throw new TypeError(`Unsupported session state store: ${storeName}`)
    }
    await heavyOp('replaceAll', records)
    return values
  }

  async function applySessionBatch(operations) {
    if (!Array.isArray(operations) || operations.length === 0) throw new TypeError('Session batch operations are required')
    const fullDeleteKeys = new Set(
      operations
        .filter((operation) => operation?.type === 'delete' && operation?.store === 'sessions')
        .map((operation) => operation.key),
    )
    const grouped = new Map()
    for (const operation of operations) {
      if (!['sessions', 'sessions-metadata'].includes(operation?.store)) throw new TypeError('Session batch only accepts sessions and sessions-metadata')
      if (!['set', 'delete'].includes(operation?.type)) throw new TypeError('Invalid session batch operation')
      if (typeof operation.key !== 'string' || !operation.key) throw new TypeError('Session batch key is required')
      const entry = grouped.get(operation.key) || { sessionId: operation.key }
      if (operation.type === 'delete') {
        if (operation.store === 'sessions-metadata') {
          if (!fullDeleteKeys.has(operation.key)) throw new TypeError('Metadata-only delete is not allowed')
        } else {
          entry.delete = true
        }
      } else if (operation.store === 'sessions') entry.state = operation.value
      else entry.metadata = operation.value
      if (operation.expectedRevision !== undefined) entry.expectedRevision = operation.expectedRevision
      if (operation.expectedStateVersion !== undefined) entry.expectedStateVersion = operation.expectedStateVersion
      grouped.set(operation.key, entry)
    }

    const upserts = []
    const deletes = []
    for (const entry of grouped.values()) {
      const existing = repository().findBySessionId(entry.sessionId)
      if (entry.delete) {
        if (existing) deletes.push({ ...existing, expectedRevision: entry.expectedRevision ?? existing.revision })
        continue
      }
      if (!entry.state && !existing) throw new TypeError(`Session body is required for a new session: ${entry.sessionId}`)
      if (entry.state !== undefined && !isPlainObject(entry.state)) throw new TypeError(`Invalid session body: ${entry.sessionId}`)
      if (entry.metadata !== undefined && !isPlainObject(entry.metadata)) throw new TypeError(`Invalid session metadata: ${entry.sessionId}`)
      const state = { ...(existing?.state || {}), ...(entry.state || {}), id: entry.sessionId }
      const plan = messageStoragePlan(state, existing)
      const derivedMetadata = deriveMetadata(state, existing?.metadata || {})
      const metadata = entry.metadata
        ? mergeMetadata(derivedMetadata, entry.metadata, entry.sessionId)
        : derivedMetadata
      if (plan.mode === 'replace' || plan.mode === 'append') {
        metadata.messageCount = plan.mode === 'append' ? state.messages.length : plan.messages.length
        if (metadata.preview === undefined) metadata.preview = previewFromMessages(state.messages)
      }
      const record = entry.metadata
        ? applyMetadataToState({
            ...(existing || {}),
            state,
            metadata: existing?.metadata || {},
            sessionId: entry.sessionId,
            stateVersion: existing?.stateVersion ?? state.stateVersion ?? metadata.stateVersion ?? 0,
            ...normalizeBucket(state, metadata),
          }, metadata)
        : synchronize(state, metadata, entry.sessionId, existing)
      const upsert = {
        record: plan.mode === 'body-only' ? withoutMessages(record) : record,
        expectedRevision: entry.expectedRevision ?? existing?.revision ?? 0,
        expectedStateVersion: entry.expectedStateVersion,
      }
      if (plan.mode === 'replace' || plan.mode === 'append') {
        upsert.messages = plan.messages
        upsert.messagesMode = plan.mode
      }
      upserts.push(upsert)
    }
    if (upserts.length === 0 && deletes.length === 0) return { saved: 0, deleted: 0, revisions: [] }
    const result = await heavyOp('applyBatch', { upserts, deletes })
    return {
      saved: result.saved.length,
      deleted: result.deleted.filter(Boolean).length,
      revisions: result.saved.map((record) => ({ sessionId: record.sessionId, revision: record.revision, stateVersion: record.stateVersion })),
    }
  }

  async function exportSessionStateSnapshot() {
    const snapshot = await heavyOp('exportSnapshot')
    const sessions = await Promise.all(snapshot.records.map(async (record) => [record.sessionId, await assembleState(record)]))
    return {
      sessions: Object.fromEntries(sessions),
      sessionsMetadata: Object.fromEntries(snapshot.records.map((record) => [record.sessionId, record.metadata])),
      count: snapshot.count,
      digest: snapshot.digest,
    }
  }

  async function replaceSessionStateSnapshot({ sessions, sessionsMetadata }, { merge = false } = {}) {
    if (!isPlainObject(sessions) || !isPlainObject(sessionsMetadata)) throw new TypeError('sessions and sessionsMetadata must be objects')
    const current = merge ? await exportSessionStateSnapshot() : { sessions: {}, sessionsMetadata: {} }
    const targetSessions = { ...current.sessions, ...sessions }
    const targetMetadata = { ...current.sessionsMetadata, ...sessionsMetadata }
    const records = normalizeSessionSnapshotValues({ sessions: targetSessions, sessionsMetadata: targetMetadata })
    await heavyOp('replaceAll', records)
    return { sessions: records.length, sessionsMetadata: records.length }
  }

  return {
    readSessionMetadataBuckets,
    updateSessionMetadataBucket,
    readSessionStateStore,
    replaceSessionStateStore,
    applySessionBatch,
    exportSessionStateSnapshot,
    replaceSessionStateSnapshot,
  }
}
