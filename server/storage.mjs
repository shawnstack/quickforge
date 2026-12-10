import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  assertSafePathSegment,
  assertStore,
  configStoreLocations,
  createStorageContext,
  getComparable,
  getDataDir,
  sessionBucket,
  stores,
} from './storage/runtime.mjs'
import { createConfigStorage } from './storage/config-store.mjs'
import { createSessionStorage } from './storage/session-store.mjs'
import { createStorageMaintenance } from './storage/maintenance.mjs'

export { getComparable, getDataDir, stores }

const ctx = createStorageContext()

export const {
  dataDir,
  configDir,
  storageDir,
  cacheDir,
  logsDir,
  userCommandsDir,
  userAgentsDir,
  builtinAgentsDir,
  tempAgentsDir,
  memoryDir,
  memoryFilePath,
  notesDir,
  experiencesDir,
  snapshotsDir,
  getStoreRevision,
  memoryDirOf,
  ensureProjectCache,
} = ctx

const maintenance = createStorageMaintenance(ctx)

export const {
  cleanOldLogs,
  cleanOldCommandLogs,
  cleanOldTempAgents,
  getMemoryLayoutMigration,
  migrateMemoryLayout,
} = maintenance

const configStorage = createConfigStorage(ctx, { configStoreLocations, ensureStorage })

export const {
  readProjectConfigData,
  writeProjectConfigData,
  atomicProjectConfigUpdate,
} = configStorage

const sessionStorage = createSessionStorage(ctx, {
  assertSafePathSegment,
  sessionBucket,
  ensureStorage,
})

export const {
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
  readSessionStoreScoped,
  readPhysicalSessionMetadataBuckets,
  readAuthoritativeSessionMetadataBuckets,
  atomicSessionMetadataUpdate,
  readSessionKeys,
  hasSession,
  readSessionIdentityRows,
} = sessionStorage

let storageInitPromise = null

/** Initialize storage directories, retention cleanup, and legacy config migrations once. */
export function ensureStorage() {
  if (storageInitPromise) return storageInitPromise
  storageInitPromise = (async () => {
    await fs.mkdir(configDir, { recursive: true })
    await fs.mkdir(storageDir, { recursive: true })
    await fs.mkdir(cacheDir, { recursive: true })
    await fs.mkdir(logsDir, { recursive: true })
    await Promise.all([
      fs.mkdir(path.join(cacheDir, 'global', 'llm'), { recursive: true }),
      fs.mkdir(path.join(cacheDir, 'global', 'tmp'), { recursive: true }),
      fs.mkdir(tempAgentsDir, { recursive: true }),
      fs.mkdir(userAgentsDir, { recursive: true }),
      fs.mkdir(builtinAgentsDir, { recursive: true }),
      fs.mkdir(path.join(cacheDir, 'projects'), { recursive: true }),
      fs.mkdir(path.join(storageDir, 'conversations', 'global', 'sessions'), { recursive: true }),
      fs.mkdir(path.join(storageDir, 'conversations', 'projects'), { recursive: true }),
      fs.mkdir(path.join(dataDir, 'workspace'), { recursive: true }),
      cleanOldLogs(),
      cleanOldTempAgents(),
    ])

    await configStorage.migrateUnifiedConfig()
    await configStorage.migrateSplitConfig()

    await Promise.all([
      ctx.ensureJsonFile(ctx.quickForgeConfigFile, { layoutVersion: 2 }),
      ctx.ensureJsonFile(ctx.sessionStoreFile('sessions-metadata', { scope: 'global' })),
    ])
  })()
  storageInitPromise.catch(() => { storageInitPromise = null })
  return storageInitPromise
}

/** Read a named storage store through its domain backend (SQLite, config, root-array, or bucket JSON). */
export async function readStore(storeName) {
  assertStore(storeName)
  await ensureStorage()

  if (storeName === 'sessions' || storeName === 'sessions-metadata') {
    return sessionStorage.readAuthoritativeSessionStore(storeName)
  }

  if (ctx.isConfigStore(storeName)) {
    return configStorage.readConfigStore(storeName)
  }

  if (ctx.isRootArrayStore(storeName)) {
    const stored = await ctx.readJsonFile(ctx.rootArrayStoreFilePath(storeName), [])
    return Array.isArray(stored) ? stored : []
  }

  return sessionStorage.readSessionStore(storeName)
}

/** Write a named storage store through SQLite or its serialized FIFO write queue. */
export async function writeStore(storeName, data) {
  assertStore(storeName)
  if (storeName === 'sessions' || storeName === 'sessions-metadata') {
    await sessionStorage.writeAuthoritativeSessionStore(storeName, data)
    return
  }
  const queueName = ctx.isConfigStore(storeName) ? configStoreLocations[storeName].queue : storeName

  return ctx.enqueueWrite(queueName, async () => {
    await ensureStorage()

    if (ctx.isConfigStore(storeName)) {
      await configStorage.writeConfigStore(storeName, data)
      return
    }

    if (ctx.isRootArrayStore(storeName)) {
      await ctx.writeJsonAtomic(ctx.rootArrayStoreFilePath(storeName), Array.isArray(data) ? data : [], true)
      return
    }

    await sessionStorage.writeSessionStore(storeName, data)
  })
}

/** Atomically read-modify-write a store via SQLite CAS or its serialized write queue. */
export async function atomicUpdate(storeName, updateFn) {
  assertStore(storeName)
  if (storeName === 'sessions-metadata' || storeName === 'sessions') {
    return sessionStorage.atomicAuthoritativeSessionStoreUpdate(storeName, updateFn)
  }
  const queueName = ctx.isConfigStore(storeName) ? configStoreLocations[storeName].queue : storeName
  return ctx.enqueueWrite(queueName, async () => {
    await ensureStorage()
    if (ctx.isConfigStore(storeName)) {
      const data = await configStorage.readConfigStore(storeName)
      const updated = updateFn(data)
      await configStorage.writeConfigStore(storeName, updated)
      return updated
    }
    if (ctx.isRootArrayStore(storeName)) {
      const stored = await ctx.readJsonFile(ctx.rootArrayStoreFilePath(storeName), [])
      const current = Array.isArray(stored) ? stored : []
      const updated = updateFn(current)
      await ctx.writeJsonAtomic(ctx.rootArrayStoreFilePath(storeName), Array.isArray(updated) ? updated : [], true)
      return updated
    }
    const data = await sessionStorage.readSessionStore(storeName)
    const updated = updateFn(data)
    await sessionStorage.writeSessionStore(storeName, updated)
    return updated
  })
}
