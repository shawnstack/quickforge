import { existsSync, promises as fs } from 'node:fs'
import path from 'node:path'

function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

export function defaultProjectConfig() {
  return {
    activeProjectId: null,
    globalSkills: [],
    projects: [],
  }
}

function defaultConfig() {
  return {
    layoutVersion: 1,
    updatedAt: new Date().toISOString(),
    app: {
      settings: {},
    },
    providers: {
      customProviders: {},
    },
    credentials: {
      providerKeys: {},
    },
    extensions: {
      plugins: {},
    },
    projects: defaultProjectConfig(),
  }
}

function normalizeStringArray(value) {
  if (!Array.isArray(value)) return []
  const result = []
  const seen = new Set()
  for (const item of value) {
    if (typeof item !== 'string') continue
    const text = item.trim()
    if (!text || seen.has(text)) continue
    seen.add(text)
    result.push(text)
  }
  return result
}

export function normalizeProjectConfig(value) {
  const base = defaultProjectConfig()
  if (!value || typeof value !== 'object') return base
  const projects = Array.isArray(value.projects)
    ? value.projects.map((project) => ({
      ...project,
      skills: normalizeStringArray(project?.skills),
    }))
    : base.projects
  return {
    activeProjectId: typeof value.activeProjectId === 'string' ? value.activeProjectId : base.activeProjectId,
    globalSkills: normalizeStringArray(value.globalSkills),
    projects,
  }
}

function normalizeConfig(value) {
  const base = defaultConfig()
  const input = value && typeof value === 'object' ? value : {}

  return {
    ...input,
    layoutVersion: Number(input.layoutVersion || base.layoutVersion),
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : base.updatedAt,
    app: {
      ...(input.app && typeof input.app === 'object' ? input.app : {}),
      settings:
        input.app?.settings && typeof input.app.settings === 'object'
          ? input.app.settings
          : base.app.settings,
    },
    providers: {
      ...(input.providers && typeof input.providers === 'object' ? input.providers : {}),
      customProviders:
        input.providers?.customProviders && typeof input.providers.customProviders === 'object'
          ? input.providers.customProviders
          : base.providers.customProviders,
    },
    credentials: {
      ...(input.credentials && typeof input.credentials === 'object' ? input.credentials : {}),
      providerKeys:
        input.credentials?.providerKeys && typeof input.credentials.providerKeys === 'object'
          ? input.credentials.providerKeys
          : base.credentials.providerKeys,
    },
    extensions: {
      ...(input.extensions && typeof input.extensions === 'object' ? input.extensions : {}),
      plugins:
        input.extensions?.plugins && typeof input.extensions.plugins === 'object'
          ? input.extensions.plugins
          : base.extensions.plugins,
    },
    projects: normalizeProjectConfig(input.projects),
  }
}

const legacyConfigSectionReaders = {
  settings: (config) => asRecord(config.app?.settings),
  mcp: (config) => ({ mcpServers: Array.isArray(config.app?.settings?.mcpServers) ? config.app.settings.mcpServers : [] }),
  plugins: (config) => asRecord(config.extensions?.plugins),
  'provider-keys': (config) => asRecord(config.credentials?.providerKeys),
  'custom-providers': (config) => asRecord(config.providers?.customProviders),
}

/**
 * Create config, project-config, and legacy layout migration operations bound
 * to a storage runtime context.
 */
export function createConfigStorage(ctx, { configStoreLocations, ensureStorage }) {
  const {
    configDir,
    quickForgeConfigFile,
    configMigrationMarkerFile,
    splitMigrationMarkerFile,
    projectsConfigFile,
    legacyStorageMigrationMarkerFile,
    configStoreFilePath,
    legacyFlatStoreFile,
    legacyNestedStoreFile,
    legacyFlatProjectConfigFile,
    legacyNestedProjectConfigFile,
    sessionStoreFile,
    readJsonFile,
    readJsonFileCached,
    writeJsonAtomic,
    enqueueWrite,
  } = ctx

  async function readConfigFile() {
    return normalizeConfig(await readJsonFile(quickForgeConfigFile, defaultConfig()))
  }

  /** Persist intermediate layoutVersion 1 config during unified migration only. */
  async function writeConfigFile(config) {
    const next = normalizeConfig(config)
    next.layoutVersion = 1
    next.updatedAt = new Date().toISOString()
    await writeJsonAtomic(quickForgeConfigFile, next)
  }

  /**
   * Read a config store from its split file, falling back to legacy config.json
   * if the split migration has not finished yet.
   */
  async function readConfigStore(storeName) {
    const loc = configStoreLocations[storeName]
    const file = configStoreFilePath(storeName)

    if (existsSync(file)) {
      const content = await readJsonFileCached(file, {})
      if (loc.sectionKey) return asRecord(content?.[loc.sectionKey])
      return asRecord(content)
    }

    if (!existsSync(splitMigrationMarkerFile)) {
      const reader = legacyConfigSectionReaders[storeName]
      if (reader) return reader(await readConfigFile())
    }

    return {}
  }

  /** Write a config store inside its write queue while preserving sibling sections. */
  async function writeConfigStore(storeName, data) {
    const loc = configStoreLocations[storeName]
    const file = configStoreFilePath(storeName)
    if (loc.sectionKey) {
      const content = await readJsonFile(file, {})
      content[loc.sectionKey] = data && typeof data === 'object' && !Array.isArray(data) ? data : {}
      await writeJsonAtomic(file, content)
      return
    }
    await writeJsonAtomic(file, data && typeof data === 'object' && !Array.isArray(data) ? data : {})
  }

  /** Migrate ancient flat storage/*.json session files into the global JSON bucket. */
  async function migrateLegacySessionStore(storeName) {
    const file = legacyFlatStoreFile(storeName)
    if (!existsSync(file)) return

    const legacy = await readJsonFile(file, {})
    const current = await readJsonFile(sessionStoreFile(storeName, { scope: 'global' }), {})
    const merged = { ...legacy, ...current }
    await writeJsonAtomic(sessionStoreFile(storeName, { scope: 'global' }), merged)
  }

  async function migrateUnifiedConfig() {
    if (existsSync(configMigrationMarkerFile)) return

    const current = await readConfigFile()
    const flatSettings = await readJsonFile(legacyFlatStoreFile('settings'), {})
    const nestedSettings = await readJsonFile(legacyNestedStoreFile('settings'), {})
    const flatProviderKeys = await readJsonFile(legacyFlatStoreFile('provider-keys'), {})
    const nestedProviderKeys = await readJsonFile(legacyNestedStoreFile('provider-keys'), {})
    const flatCustomProviders = await readJsonFile(legacyFlatStoreFile('custom-providers'), {})
    const nestedCustomProviders = await readJsonFile(legacyNestedStoreFile('custom-providers'), {})
    const flatProjects = normalizeProjectConfig(await readJsonFile(legacyFlatProjectConfigFile(), defaultProjectConfig()))
    const nestedProjects = normalizeProjectConfig(await readJsonFile(legacyNestedProjectConfigFile(), defaultProjectConfig()))

    current.app.settings = {
      ...flatSettings,
      ...nestedSettings,
      ...current.app.settings,
    }
    current.credentials.providerKeys = {
      ...flatProviderKeys,
      ...nestedProviderKeys,
      ...current.credentials.providerKeys,
    }
    current.providers.customProviders = {
      ...flatCustomProviders,
      ...nestedCustomProviders,
      ...current.providers.customProviders,
    }

    if (current.projects.projects.length === 0) {
      current.projects = nestedProjects.projects.length > 0 ? nestedProjects : flatProjects
    }

    await writeConfigFile(current)

    if (!existsSync(legacyStorageMigrationMarkerFile)) {
      await migrateLegacySessionStore('sessions-metadata')
      await fs.mkdir(path.dirname(legacyStorageMigrationMarkerFile), { recursive: true })
      await fs.writeFile(legacyStorageMigrationMarkerFile, `${new Date().toISOString()}\n`, 'utf8')
    }

    await fs.mkdir(path.dirname(configMigrationMarkerFile), { recursive: true })
    await fs.writeFile(configMigrationMarkerFile, `${new Date().toISOString()}\n`, 'utf8')
  }

  /** Split legacy unified config.json into per-store files resumptively. */
  async function migrateSplitConfig() {
    if (existsSync(splitMigrationMarkerFile)) return

    if (!existsSync(quickForgeConfigFile)) {
      await fs.writeFile(splitMigrationMarkerFile, `${new Date().toISOString()}\n`, 'utf8')
      return
    }

    const config = await readConfigFile()

    if (!existsSync(path.join(configDir, 'settings.json'))) {
      const oldSettings = config.app?.settings && typeof config.app.settings === 'object'
        ? { ...config.app.settings }
        : {}
      delete oldSettings.mcpServers
      await writeJsonAtomic(path.join(configDir, 'settings.json'), oldSettings)
    }

    if (!existsSync(path.join(configDir, 'mcp-servers.json'))) {
      const mcpServers = config.app?.settings?.mcpServers
      await writeJsonAtomic(path.join(configDir, 'mcp-servers.json'), {
        mcpServers: Array.isArray(mcpServers) ? mcpServers : [],
      })
    }

    if (!existsSync(path.join(configDir, 'providers.json'))) {
      const customProviders = config.providers?.customProviders && typeof config.providers.customProviders === 'object'
        ? config.providers.customProviders
        : {}
      const providerKeys = config.credentials?.providerKeys && typeof config.credentials.providerKeys === 'object'
        ? config.credentials.providerKeys
        : {}
      await writeJsonAtomic(path.join(configDir, 'providers.json'), { customProviders, providerKeys })
    }

    if (!existsSync(path.join(configDir, 'plugins.json'))) {
      const plugins = config.extensions?.plugins && typeof config.extensions.plugins === 'object'
        ? config.extensions.plugins
        : {}
      await writeJsonAtomic(path.join(configDir, 'plugins.json'), plugins)
    }

    if (!existsSync(projectsConfigFile)) {
      await writeJsonAtomic(projectsConfigFile, normalizeProjectConfig(config.projects))
    }

    await writeJsonAtomic(quickForgeConfigFile, { layoutVersion: 2, migratedAt: new Date().toISOString() })

    await fs.writeFile(splitMigrationMarkerFile, `${new Date().toISOString()}\n`, 'utf8')
  }

  async function readProjectConfigData() {
    await ensureStorage()
    return normalizeProjectConfig(await readJsonFileCached(projectsConfigFile, defaultProjectConfig()))
  }

  async function writeProjectConfigData(projectConfig) {
    return enqueueWrite('projects', async () => {
      await ensureStorage()
      await writeJsonAtomic(projectsConfigFile, normalizeProjectConfig(projectConfig))
    })
  }

  /** Atomically read-modify-write the project config within its write queue. */
  async function atomicProjectConfigUpdate(updateFn) {
    return enqueueWrite('projects', async () => {
      await ensureStorage()
      const projectConfig = normalizeProjectConfig(await readJsonFile(projectsConfigFile, defaultProjectConfig()))
      const updated = updateFn(projectConfig)
      await writeJsonAtomic(projectsConfigFile, normalizeProjectConfig(updated))
      return updated
    })
  }

  return {
    readConfigStore,
    writeConfigStore,
    migrateUnifiedConfig,
    migrateSplitConfig,
    readProjectConfigData,
    writeProjectConfigData,
    atomicProjectConfigUpdate,
  }
}
