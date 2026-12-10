import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const stores = new Set([
  'settings',
  'mcp',
  'provider-keys',
  'custom-providers',
  'plugins',
  'sessions',
  'sessions-metadata',
  'scheduled-tasks',
  'hook-executions',
  'plugin-audit',
  'custom-agents',
  'agent-profile-overrides',
  'bots',
])

const soloConfigStores = {
  settings: 'settings.json',
  mcp: 'mcp-servers.json',
  plugins: 'plugins.json',
  'agent-profile-overrides': 'agent-profile-overrides.json',
}

const sharedConfigGroups = {
  'providers.json': {
    queue: 'providers',
    sections: {
      'provider-keys': 'providerKeys',
      'custom-providers': 'customProviders',
    },
  },
}

export const configStoreLocations = (() => {
  const map = {}
  for (const [store, file] of Object.entries(soloConfigStores)) {
    map[store] = { file, queue: store, sectionKey: null }
  }
  for (const [file, group] of Object.entries(sharedConfigGroups)) {
    for (const [store, sectionKey] of Object.entries(group.sections)) {
      map[store] = { file, queue: group.queue, sectionKey }
    }
  }
  return map
})()

const rootArrayStores = {
  'hook-executions': 'hook-executions.json',
  'plugin-audit': 'plugin-audit.json',
}

export function getDataDir() {
  if (process.env.QUICKFORGE_DATA_DIR) return path.resolve(process.env.QUICKFORGE_DATA_DIR)
  return path.join(os.homedir(), '.quickforge')
}

export function assertStore(storeName) {
  if (!stores.has(storeName)) {
    const error = new Error(`Unknown storage store: ${storeName}`)
    error.statusCode = 404
    throw error
  }
}

export function assertSafePathSegment(segment) {
  if (!segment || segment === '.' || segment === '..' || /[\\/]/.test(segment)) {
    const error = new Error(`Invalid path segment: ${segment}`)
    error.statusCode = 400
    throw error
  }
}

/** Coerce a value into a plain object record for config stores. */
export function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

export function sessionBucket(value) {
  if (value?.scope === 'project' && value?.projectId) {
    return { scope: 'project', projectId: String(value.projectId) }
  }
  return { scope: 'global' }
}

export function getComparable(value, key) {
  if (!value || typeof value !== 'object') return undefined
  return key.split('.').reduce((current, part) => {
    if (!current || typeof current !== 'object') return undefined
    return current[part]
  }, value)
}

/**
 * Build an isolated storage runtime context bound to one data directory so
 * query-string module reloads in tests never share paths, caches, or queues.
 */
export function createStorageContext(baseDir = getDataDir()) {
  const dataDir = baseDir
  const configDir = path.join(dataDir, 'config')
  const storageDir = path.join(dataDir, 'storage')
  const cacheDir = path.join(dataDir, 'cache')
  const logsDir = path.join(dataDir, 'logs')
  const userCommandsDir = path.join(dataDir, 'commands')
  const userAgentsDir = path.join(dataDir, 'agents')
  const builtinAgentsDir = path.join(userAgentsDir, 'builtin')
  const tempAgentsDir = path.join(cacheDir, 'global', 'tmp', 'agents')

  const memoryDir = path.join(dataDir, 'memory')
  const memoryFilePath = path.join(memoryDir, 'MEMORY.md')
  const notesDir = path.join(memoryDir, 'notes')
  const experiencesDir = path.join(memoryDir, 'experiences')
  const snapshotsDir = path.join(memoryDir, 'snapshots')

  const quickForgeConfigFile = path.join(configDir, 'config.json')
  const configMigrationMarkerFile = path.join(configDir, '.layout-migrated')
  const splitMigrationMarkerFile = path.join(configDir, '.split-migrated')
  const projectsConfigFile = path.join(configDir, 'projects.json')
  const legacyStorageMigrationMarkerFile = path.join(storageDir, '.layout-migrated')

  const storeRevisions = new Map()
  const jsonFileCache = new Map()
  const writeQueues = new Map()

  function bumpStoreRevision(storeName) {
    storeRevisions.set(storeName, (storeRevisions.get(storeName) || 0) + 1)
  }

  function getStoreRevision(storeName) {
    return storeRevisions.get(storeName) || 0
  }

  function isRootArrayStore(storeName) {
    return Boolean(rootArrayStores[storeName])
  }

  function rootArrayStoreFilePath(storeName) {
    return path.join(storageDir, rootArrayStores[storeName])
  }

  function isConfigStore(storeName) {
    return Boolean(configStoreLocations[storeName])
  }

  function configStoreFilePath(storeName) {
    return path.join(configDir, configStoreLocations[storeName].file)
  }

  /** The memory root for a given data dir; tests derive it for a temporary one. */
  function memoryDirOf(targetDir = dataDir) {
    return path.join(targetDir, 'memory')
  }

  function legacyFlatStoreFile(storeName) {
    return path.join(storageDir, `${storeName}.json`)
  }

  function legacyNestedStoreFile(storeName) {
    const paths = {
      settings: ['config', 'settings.json'],
      'provider-keys': ['credentials', 'provider-keys.json'],
      'custom-providers': ['providers', 'custom-providers.json'],
    }
    return path.join(storageDir, ...paths[storeName])
  }

  function legacyFlatProjectConfigFile() {
    return path.join(storageDir, 'project.json')
  }

  function legacyNestedProjectConfigFile() {
    return path.join(storageDir, 'projects', 'project.json')
  }

  function sessionStoreFile(storeName, bucket) {
    if (bucket.scope === 'project') {
      assertSafePathSegment(bucket.projectId)
      return path.join(storageDir, 'conversations', 'projects', bucket.projectId, `${storeName}.json`)
    }
    return path.join(storageDir, 'conversations', 'global', `${storeName}.json`)
  }

  function sessionDataDir(bucket) {
    if (bucket.scope === 'project') {
      assertSafePathSegment(bucket.projectId)
      return path.join(storageDir, 'conversations', 'projects', bucket.projectId, 'sessions')
    }
    return path.join(storageDir, 'conversations', 'global', 'sessions')
  }

  function sessionDataFile(sessionId, bucket) {
    assertSafePathSegment(sessionId)
    return path.join(sessionDataDir(bucket), `${sessionId}.json`)
  }

  async function ensureJsonFile(file, defaultValue = {}) {
    await fs.mkdir(path.dirname(file), { recursive: true })
    if (!existsSync(file)) await fs.writeFile(file, `${JSON.stringify(defaultValue, null, 2)}\n`, 'utf8')
  }

  async function readJsonFile(file, defaultValue = {}) {
    try {
      const text = await fs.readFile(file, 'utf8')
      const json = text.trimStart()
      return json ? JSON.parse(json) : defaultValue
    } catch (error) {
      if (error?.code === 'ENOENT') return defaultValue
      throw error
    }
  }

  function invalidateJsonFileCache(file) {
    jsonFileCache.delete(file)
  }

  /**
   * Read a JSON file through the (mtime, size) cache, returning a deep copy so
   * callers can mutate the result freely.
   */
  async function readJsonFileCached(file, defaultValue = {}) {
    let stat
    try {
      stat = await fs.stat(file)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      invalidateJsonFileCache(file)
      return structuredClone(defaultValue)
    }
    const cached = jsonFileCache.get(file)
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return structuredClone(cached.value)
    }
    const text = await fs.readFile(file, 'utf8')
    const json = text.trimStart()
    const parsed = json ? JSON.parse(json) : defaultValue
    jsonFileCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, value: parsed })
    return structuredClone(parsed)
  }

  /** Atomically write JSON via temp file + rename with Windows lock retries. */
  async function writeJsonAtomic(file, data, compact = false) {
    await fs.mkdir(path.dirname(file), { recursive: true })
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    await fs.writeFile(tmp, `${JSON.stringify(data, null, compact ? undefined : 2)}\n`, 'utf8')
    const delays = [25, 50, 100]
    for (let attempt = 0; ; attempt += 1) {
      try {
        await fs.rename(tmp, file)
        invalidateJsonFileCache(file)
        return
      } catch (error) {
        if (attempt >= delays.length || !['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) {
          await fs.unlink(tmp).catch(() => undefined)
          throw error
        }
        await new Promise((resolve) => { setTimeout(resolve, delays[attempt]) })
      }
    }
  }

  /** Serialized FIFO write queue for config stores and JSON bucket stores. */
  function enqueueWrite(queueName, operation) {
    const previous = writeQueues.get(queueName) || Promise.resolve()
    const next = previous
      .catch(() => undefined)
      .then(operation)
    writeQueues.set(queueName, next)
    return next
  }

  async function ensureProjectCache(projectId) {
    const safeProjectId = String(projectId || '')
    assertSafePathSegment(safeProjectId)
    const projectCacheDir = path.join(cacheDir, 'projects', safeProjectId)
    const projectStorageDir = path.join(storageDir, 'conversations', 'projects', safeProjectId)

    await Promise.all([
      fs.mkdir(path.join(projectCacheDir, 'workspace', 'file-index'), { recursive: true }),
      fs.mkdir(path.join(projectCacheDir, 'workspace', 'grep'), { recursive: true }),
      fs.mkdir(path.join(projectCacheDir, 'llm', 'responses'), { recursive: true }),
      fs.mkdir(path.join(projectCacheDir, 'llm', 'reasoning'), { recursive: true }),
      fs.mkdir(path.join(projectCacheDir, 'assets'), { recursive: true }),
      fs.mkdir(path.join(projectCacheDir, 'tmp'), { recursive: true }),
      fs.mkdir(path.join(projectStorageDir, 'sessions'), { recursive: true }),
      ensureJsonFile(path.join(projectStorageDir, 'sessions-metadata.json')),
    ])

    return projectCacheDir
  }

  async function listProjectSessionFiles(storeName) {
    const projectsDir = path.join(storageDir, 'conversations', 'projects')
    let entries = []
    try {
      entries = await fs.readdir(projectsDir, { withFileTypes: true })
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }

    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(projectsDir, entry.name, `${storeName}.json`))
  }

  async function listProjectIds() {
    const projectsDir = path.join(storageDir, 'conversations', 'projects')
    let entries = []
    try {
      entries = await fs.readdir(projectsDir, { withFileTypes: true })
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }

    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name)
  }

  async function listSessionDataFiles(bucket) {
    const dir = sessionDataDir(bucket)
    let entries = []
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }

    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => path.join(dir, entry.name))
  }

  async function listSessionStoreFiles(storeName) {
    return [
      sessionStoreFile(storeName, { scope: 'global' }),
      ...(await listProjectSessionFiles(storeName)),
    ]
  }

  return {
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
    quickForgeConfigFile,
    configMigrationMarkerFile,
    splitMigrationMarkerFile,
    projectsConfigFile,
    legacyStorageMigrationMarkerFile,
    bumpStoreRevision,
    getStoreRevision,
    isRootArrayStore,
    rootArrayStoreFilePath,
    isConfigStore,
    configStoreFilePath,
    memoryDirOf,
    legacyFlatStoreFile,
    legacyNestedStoreFile,
    legacyFlatProjectConfigFile,
    legacyNestedProjectConfigFile,
    sessionStoreFile,
    sessionDataDir,
    sessionDataFile,
    ensureJsonFile,
    readJsonFile,
    readJsonFileCached,
    writeJsonAtomic,
    enqueueWrite,
    ensureProjectCache,
    listProjectSessionFiles,
    listProjectIds,
    listSessionDataFiles,
    listSessionStoreFiles,
  }
}
