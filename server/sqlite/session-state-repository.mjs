import { getSqliteStorage } from './database.mjs'
import { createSessionIntegrityTools } from './session-state/integrity.mjs'
import { createSessionMessageReader } from './session-state/message-store.mjs'
import { createSessionRecordStore } from './session-state/record-store.mjs'

export {
  MESSAGES_PAGE_LIMIT_MAX,
  MESSAGES_SPLIT_VALUE,
  digestFromLines,
  encodeMessagesChunked,
  messageDigest,
  messagesDigestFromValues,
  snapshotDigestLine,
  splitStateForStorage,
} from './session-state/codec.mjs'

export function createSessionStateRepository(storageHandle, { now = () => new Date().toISOString() } = {}) {
  const storage = storageHandle ?? getSqliteStorage()
  if (!storage || typeof storage.prepare !== 'function' || typeof storage.transaction !== 'function') {
    throw new TypeError('Session state repository requires a SQLite storage handle')
  }

  const recordStore = createSessionRecordStore(storage, { now })
  const messageReader = createSessionMessageReader(storage)
  const integrityTools = createSessionIntegrityTools(storage)

  return Object.freeze({
    get: recordStore.get,
    findBySessionId: recordStore.findBySessionId,
    save: recordStore.save,
    replaceMessages: recordStore.replaceMessages,
    appendMessages: recordStore.appendMessages,
    readMessagesPage: messageReader.readMessagesPage,
    findMessageContaining: messageReader.findMessageContaining,
    messageCount: messageReader.messageCount,
    readLastMessage: messageReader.readLastMessage,
    readMessageTail: messageReader.readMessageTail,
    readMessageDigestAt: messageReader.readMessageDigestAt,
    saveMany: recordStore.saveMany,
    applyBatch: recordStore.applyBatch,
    delete: recordStore.deleteRecord,
    deleteBySessionId: recordStore.deleteBySessionId,
    replaceAll: recordStore.replaceAll,
    exportSnapshot: integrityTools.exportSnapshot,
    sessionIdentityRows: integrityTools.sessionIdentityRows,
    sessionKeys: integrityTools.sessionKeys,
    hasSession: integrityTools.hasSession,
    verifyIntegrity: integrityTools.verifyIntegrity,
    count: integrityTools.count,
    digest: integrityTools.digest,
    checkpointWal: integrityTools.checkpointWal,
  })
}
