import { createSessionStateRepository } from './sqlite/session-state-repository.mjs'
import { getSqliteStorage } from './sqlite/database.mjs'
import { getSessionStateHeavyRepository, isSessionStateWorkerEnabled } from './sqlite/session-state-worker-client.mjs'
import {
  applyMetadataToState,
  deriveMetadata,
  isPlainObject,
  mergeMetadata,
} from './session-state/normalize.mjs'
import { createSessionMessageOps } from './session-state/messages.mjs'
import { createSessionStoreOps } from './session-state/store-ops.mjs'

export { normalizeSessionSnapshotValues } from './session-state/normalize.mjs'
export { sessionMessagesTailDigest } from './session-state/messages.mjs'

let repositoryInstance = null
let repositoryInstanceHandle = null
let initializedAt = null

function storage() {
  return getSqliteStorage()
}

function repository() {
  const handle = storage()
  if (!repositoryInstance || (repositoryInstanceHandle !== null && repositoryInstanceHandle !== handle)) {
    repositoryInstance = createSessionStateRepository(handle)
    repositoryInstanceHandle = handle
  }
  return repositoryInstance
}

// 重型存储操作默认路由到独立 worker 线程，避免阻塞主事件循环；显式注入的测试仓储或关闭 worker 时回退同步仓储
async function heavyOp(op, ...args) {
  if (repositoryInstance && repositoryInstanceHandle === null) {
    return repositoryInstance[op](...args)
  }
  const target = isSessionStateWorkerEnabled() ? getSessionStateHeavyRepository() : repository()
  return target[op](...args)
}

const messageOps = createSessionMessageOps({ repository, heavyOp })
const storeOps = createSessionStoreOps({
  storage,
  repository,
  heavyOp,
  assembleState: messageOps.assembleState,
  messageStoragePlan: messageOps.messageStoragePlan,
})

// 仅保留测试用的 repository 覆盖入口，兼容并忽略旧相位参数
export function configureSessionStateService({ repository: configuredRepository } = {}) {
  if (configuredRepository !== undefined) {
    repositoryInstance = configuredRepository
    repositoryInstanceHandle = null
  }
}

// 启动与诊断读取权威存储状态；SQLite 尚未初始化时 stateCount 返回 null
export function readSessionStorageState() {
  let stateCount
  try {
    stateCount = repository().count()
  } catch {
    stateCount = null
  }
  return {
    phase: 'authoritative',
    stateCount,
    digest: null,
    backupFile: null,
    diagnostic: null,
    updatedAt: initializedAt,
  }
}

export function initializeSessionStateService() {
  initializedAt = new Date().toISOString()
  return readSessionStorageState()
}

export function isSessionStateAuthoritative() {
  return true
}

export function stopSessionStateService() {}

export const {
  storedMessagesState,
  readSessionMessageAt,
  readSessionStateTail,
  findSessionAttachmentRecord,
} = messageOps

export const {
  readSessionMetadataBuckets,
  updateSessionMetadataBucket,
  readSessionStateStore,
  replaceSessionStateStore,
  applySessionBatch,
  exportSessionStateSnapshot,
  replaceSessionStateSnapshot,
} = storeOps

export function readSessionStateRecord(sessionId) {
  return repository().findBySessionId(sessionId)
}

export async function readSessionStateValue(sessionId) {
  return messageOps.assembleState(repository().findBySessionId(sessionId))
}

export function readSessionKeys({ prefix = '' } = {}) {
  return repository().sessionKeys().filter((key) => !prefix || key.startsWith(prefix))
}

export function hasSession(sessionId) {
  return repository().hasSession(sessionId)
}

export function readSessionIdentityRows() {
  return repository().sessionIdentityRows()
}

export async function saveSessionStatePair({ state, metadata, expectedRevision = null, expectedStateVersion = null, forceMessagesReplace = false, canPersist } = {}) {
  const resolvedMetadata = metadata ?? deriveMetadata(state)
  const options = { expectedRevision, expectedStateVersion, forceMessagesReplace, canPersist }
  if (expectedRevision === null || expectedRevision === undefined) {
    return messageOps.savePair(state, resolvedMetadata, options)
  }
  return messageOps.savePairChunked(state, resolvedMetadata, options)
}

export async function saveSessionBody(sessionId, value, { expectedRevision = null } = {}) {
  if (!isPlainObject(value)) throw new TypeError('Session body must be a plain object')
  const existing = repository().findBySessionId(sessionId)
  const state = { ...(existing?.state || {}), ...structuredClone(value), id: sessionId }
  const metadata = deriveMetadata(state, existing?.metadata || {})
  return messageOps.savePair(state, metadata, { sessionId, expectedRevision: expectedRevision ?? existing?.revision ?? 0, fallback: existing })
}

export async function saveSessionMetadata(sessionId, value, { expectedRevision = null } = {}) {
  if (!isPlainObject(value)) throw new TypeError('Session metadata must be a plain object')
  const existing = repository().findBySessionId(sessionId)
  if (!existing) {
    const error = new Error(`Session state does not exist: ${sessionId}`)
    error.statusCode = 409
    error.errorCode = 'SESSION_STATE_REQUIRED'
    throw error
  }
  const metadata = mergeMetadata(existing.metadata, value, sessionId)
  const synchronized = applyMetadataToState(existing, metadata)
  return heavyOp('save', synchronized, { expectedRevision: expectedRevision ?? existing.revision })
}

export async function deleteSessionState(sessionId, { expectedRevision = null } = {}) {
  const existing = repository().findBySessionId(sessionId)
  if (!existing) return false
  return heavyOp('deleteBySessionId', sessionId, { expectedRevision: expectedRevision ?? existing.revision })
}

export async function atomicSessionRecordUpdate(sessionId, updateFn, { maxRetries = 3 } = {}) {
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    const existing = repository().findBySessionId(sessionId)
    if (!existing) return null
    const updated = await updateFn({
      state: structuredClone(await messageOps.assembleState(existing)),
      metadata: structuredClone(existing.metadata),
      revision: existing.revision,
      stateVersion: existing.stateVersion,
    })
    if (!updated) return existing
    const state = updated.state ?? existing.state
    const metadata = updated.metadata ?? deriveMetadata(state, existing.metadata)
    try {
      return await messageOps.savePair(state, metadata, {
        sessionId,
        expectedRevision: existing.revision,
        fallback: existing,
      })
    } catch (error) {
      if (error?.errorCode !== 'SESSION_STATE_CONFLICT' || attempt === maxRetries - 1) throw error
    }
  }
  return null
}

export async function atomicSessionStateUpdate(sessionId, updateFn, { maxRetries = 3 } = {}) {
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    const existing = repository().findBySessionId(sessionId)
    if (!existing) return null
    const updated = await updateFn(structuredClone(await messageOps.assembleState(existing)))
    try {
      return (await messageOps.savePair(updated, deriveMetadata(updated, existing.metadata), { sessionId, expectedRevision: existing.revision, fallback: existing })).state
    } catch (error) {
      if (error?.errorCode !== 'SESSION_STATE_CONFLICT' || attempt === maxRetries - 1) throw error
    }
  }
  return null
}

export async function atomicSessionMetadataStateUpdate(scope, projectId, updateFn, { maxRetries = 3 } = {}) {
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    try {
      return await updateSessionMetadataBucket(scope, projectId, updateFn)
    } catch (error) {
      if (error?.errorCode !== 'SESSION_STATE_CONFLICT' || attempt === maxRetries - 1) throw error
    }
  }
  return null
}

export async function getSessionStateDiagnostics() {
  const state = readSessionStorageState()
  let integrity
  try {
    integrity = await heavyOp('verifyIntegrity', { quickCheck: true })
  } catch (error) {
    integrity = { ok: false, error: error?.message || String(error) }
  }
  return { ...state, authority: 'sqlite', integrity }
}
