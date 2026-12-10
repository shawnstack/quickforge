import { getSqliteStorage } from './database.mjs'
import { createShareRecordStore } from './share/record-store.mjs'
import { createShareSnapshotStore } from './share/snapshot-store.mjs'

export {
  MAX_SHARE_TOKENS,
  SHARE_ID_PATTERN,
  SHARE_ID_PREFIX,
  assertSafeShareId,
  normalizeShareRecord,
  shareRecordDigest,
  shareSnapshotDigest,
} from './share/codec.mjs'

export function createShareRepository(storageHandle, { now = () => new Date().toISOString() } = {}) {
  const storage = storageHandle ?? getSqliteStorage()
  if (!storage || typeof storage.prepare !== 'function' || typeof storage.transaction !== 'function') {
    throw new TypeError('Share repository requires a SQLite storage handle')
  }

  const recordStore = createShareRecordStore(storage, { now })
  const snapshotStore = createShareSnapshotStore(storage, { now })

  return Object.freeze({
    get: recordStore.get,
    list: recordStore.list,
    create: recordStore.create,
    update: recordStore.update,
    revoke: recordStore.revoke,
    restore: recordStore.restore,
    delete: recordStore.deleteShare,
    issueToken: recordStore.issueToken,
    verifyToken: recordStore.verifyToken,
    pruneTokens: recordStore.pruneTokens,
    replaceAll: snapshotStore.replaceAll,
    exportSnapshot: snapshotStore.exportSnapshot,
    verifyIntegrity: snapshotStore.verifyIntegrity,
    count: snapshotStore.count,
    digest: snapshotStore.digest,
  })
}
