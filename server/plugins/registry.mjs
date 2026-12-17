import path from 'node:path'
import { isPluginToolName, parseQuickForgePluginToolName } from './manifest.mjs'
import {
  getPluginKv,
  isPlainObject,
  removePluginStoreEntries,
  setPluginKv,
  writePluginConfig,
  writePluginEnabled,
} from './store.mjs'
import {
  disposeHandlers,
  disposePluginHandler,
  loadEnabledPlugins,
  publicUiEntry,
  removePluginDirectory,
} from './discovery.mjs'
import {
  PLUGIN_UI_ACTION_MAX_CONCURRENCY,
  PLUGIN_UI_ACTION_TIMEOUT_MS,
  createPluginUiRuntime,
} from './ui-runtime.mjs'
import { bumpPluginsRevision, getPluginsRevision, getPluginsServerBootId } from './runtime-state.mjs'

export const DEFAULT_PLUGIN_TOOL_TIMEOUT_MS = 2 * 60 * 1000
export const MAX_CACHED_CATALOGS = 8
export {
  PLUGIN_UI_ACTION_MAX_CONCURRENCY,
  PLUGIN_UI_ACTION_TIMEOUT_MS,
  getPluginKv,
  getPluginsRevision,
  getPluginsServerBootId,
  isPluginToolName,
  setPluginKv,
}

const catalogCache = new Map()
const inFlightRefreshes = new Map()
let mutationVersion = 0
let shutdownVersion = 0

function catalogKey(projectContext = null) {
  return projectContext?.workspaceRoot ? path.resolve(projectContext.workspaceRoot) : ''
}

function touchCachedCatalog(key) {
  const entry = catalogCache.get(key)
  if (!entry) return null
  catalogCache.delete(key)
  catalogCache.set(key, entry)
  return entry
}

function setCachedCatalog(key, catalog, version) {
  const previousEntry = catalogCache.get(key) || null
  if (previousEntry) catalogCache.delete(key)
  catalogCache.set(key, { catalog, mutationVersion: version })
  const evicted = []
  while (catalogCache.size > MAX_CACHED_CATALOGS) {
    const oldestKey = catalogCache.keys().next().value
    if (oldestKey === undefined) break
    const oldestEntry = catalogCache.get(oldestKey)
    catalogCache.delete(oldestKey)
    if (oldestEntry) evicted.push(oldestEntry)
  }
  return { previousEntry, evicted }
}

function collectActiveHandlers() {
  const active = new Set()
  for (const entry of catalogCache.values()) {
    for (const handler of entry.catalog?.handlers?.values() || []) {
      active.add(handler)
    }
  }
  return active
}

function withTimeout(promise, timeoutMs, message, onTimeout, signal) {
  let timer
  let timedOut = false
  let abortHandler
  const guardedPromise = promise.catch((error) => {
    if (timedOut) return new Promise(() => {})
    throw error
  })
  const timeoutPromise = new Promise((_, reject) => {
    const rejectForAbort = () => {
      timedOut = true
      reject(new Error('Plugin tool call aborted'))
    }
    if (signal?.aborted) {
      rejectForAbort()
      return
    }
    if (signal) {
      abortHandler = rejectForAbort
      signal.addEventListener('abort', abortHandler, { once: true })
    }
    timer = setTimeout(() => {
      timedOut = true
      try {
        onTimeout?.()
      } finally {
        reject(new Error(message))
      }
    }, timeoutMs)
  })
  return Promise.race([guardedPromise, timeoutPromise]).finally(() => {
    clearTimeout(timer)
    if (abortHandler) signal?.removeEventListener('abort', abortHandler)
  })
}

function combineAbortSignals(parentSignal, timeoutSignal) {
  if (!parentSignal) return timeoutSignal
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([parentSignal, timeoutSignal])

  const controller = new AbortController()
  const abort = () => controller.abort()
  if (parentSignal.aborted || timeoutSignal.aborted) controller.abort()
  else {
    parentSignal.addEventListener('abort', abort, { once: true })
    timeoutSignal.addEventListener('abort', abort, { once: true })
  }
  return controller.signal
}

/** Loads a project's plugin catalog, updates the LRU cache, and disposes replaced or evicted handlers. */
async function runSingleRefresh(projectContext, key, { bumpRevision }) {
  let latestCatalog
  let shouldBump = bumpRevision
  let mutatedDuringLoad

  do {
    const startMutation = mutationVersion
    const startShutdown = shutdownVersion
    const priorCatalog = catalogCache.get(key)?.catalog || null
    const priorHandlers = new Set(priorCatalog?.handlers?.values() || [])
    const catalog = await loadEnabledPlugins(projectContext, priorCatalog)

    if (shutdownVersion !== startShutdown) {
      await disposeHandlers(catalog, priorHandlers)
      return catalog
    }

    const { previousEntry, evicted } = setCachedCatalog(key, catalog, startMutation)
    mutatedDuringLoad = mutationVersion !== startMutation
    if (shouldBump) {
      bumpPluginsRevision()
      shouldBump = false
    }
    uiRuntime.invalidateUiSlotsSnapshot()

    const retainedHandlers = collectActiveHandlers()
    if (previousEntry?.catalog && previousEntry.catalog !== catalog) {
      await disposeHandlers(previousEntry.catalog, retainedHandlers)
    }
    if (evicted.length > 0) {
      await Promise.allSettled(evicted.map((entry) => disposeHandlers(entry.catalog, collectActiveHandlers())))
    }

    latestCatalog = catalog
    if (shutdownVersion !== startShutdown) {
      return latestCatalog
    }
  } while (mutatedDuringLoad)

  return latestCatalog
}

export async function refreshPlugins(projectContext = null, { bumpRevision = true } = {}) {
  const key = catalogKey(projectContext)
  while (true) {
    const existing = inFlightRefreshes.get(key)
    if (!existing) break
    const sameVersion = existing.startMutationVersion === mutationVersion
    if (sameVersion && (!bumpRevision || existing.bumpRevision)) {
      return existing.promise
    }
    await existing.promise.catch(() => {})
  }

  const current = {
    key,
    startMutationVersion: mutationVersion,
    bumpRevision: Boolean(bumpRevision),
    promise: null,
  }
  const promise = (async () => {
    try {
      return await runSingleRefresh(projectContext, key, { bumpRevision })
    } finally {
      if (inFlightRefreshes.get(key) === current) inFlightRefreshes.delete(key)
    }
  })()
  current.promise = promise
  inFlightRefreshes.set(key, current)
  return promise
}

/** Disposes all cached plugin handlers and waits for in-flight refreshes during shutdown. */
export async function shutdownPlugins() {
  shutdownVersion += 1
  const activeRefreshes = Array.from(inFlightRefreshes.values())
  const cachedEntries = Array.from(catalogCache.values())
  catalogCache.clear()
  uiRuntime.invalidateUiSlotsSnapshot()
  await Promise.allSettled(cachedEntries.map((entry) => disposeHandlers(entry.catalog)))
  if (activeRefreshes.length > 0) {
    await Promise.allSettled(activeRefreshes.map((entry) => entry.promise))
  }
}

async function getCatalog(projectContext = null) {
  const key = catalogKey(projectContext)
  while (true) {
    const existing = inFlightRefreshes.get(key)
    if (existing) {
      if (existing.startMutationVersion === mutationVersion) {
        return existing.promise
      }
      await existing.promise.catch(() => {})
      continue
    }
    const cached = touchCachedCatalog(key)
    if (cached && cached.mutationVersion === mutationVersion) {
      return cached.catalog
    }
    return refreshPlugins(projectContext, { bumpRevision: false })
  }
}

const uiRuntime = createPluginUiRuntime({ getCatalog, catalogKey })

export const { readPluginAsset, getUiSnapshot, dispatchUiAction } = uiRuntime

function enabledLoadedPlugins(catalog) {
  return catalog.plugins.filter((plugin) => plugin.enabled && plugin.status === 'loaded')
}

export async function getEnabledPluginSkillSources(projectContext = null) {
  const catalog = await getCatalog(projectContext)
  return enabledLoadedPlugins(catalog).flatMap((plugin) => plugin.skills.map((skill) => ({
    pluginName: plugin.name,
    source: `plugin:${plugin.name}`,
    dir: skill.resolvedPath,
    path: skill.path,
  })))
}

export async function getEnabledPluginCommandSources(projectContext = null) {
  const catalog = await getCatalog(projectContext)
  return enabledLoadedPlugins(catalog).flatMap((plugin) => plugin.commands.map((command) => ({
    pluginName: plugin.name,
    source: `plugin:${plugin.name}`,
    path: command.resolvedPath,
    relativePath: command.path,
  })))
}

function collectEnabledFeatures(catalog) {
  const features = new Set()
  for (const plugin of enabledLoadedPlugins(catalog)) {
    for (const feature of plugin.features || []) {
      features.add(feature)
    }
  }
  return Array.from(features).sort()
}

export async function getEnabledPluginFeatures(projectContext = null) {
  const catalog = await getCatalog(projectContext)
  return collectEnabledFeatures(catalog)
}

export async function isPluginFeatureEnabled(featureName, projectContext = null) {
  const features = await getEnabledPluginFeatures(projectContext)
  return features.includes(featureName)
}

export async function getPluginStatus(projectContext = null) {
  const catalog = await getCatalog(projectContext)
  return {
    searchPaths: catalog.roots,
    errors: catalog.errors,
    pluginsRevision: getPluginsRevision(),
    serverBootId: getPluginsServerBootId(),
    enabledFeatures: collectEnabledFeatures(catalog),
    plugins: catalog.plugins.map((plugin) => ({
      name: plugin.name,
      displayName: plugin.displayName,
      version: plugin.version,
      description: plugin.description,
      apiVersion: plugin.apiVersion,
      quickforgeVersion: plugin.quickforgeVersion,
      enabledByDefault: plugin.enabledByDefault,
      dir: plugin.dir,
      sourceRoot: plugin.sourceRoot,
      bundled: Boolean(plugin.bundled),
      enabled: plugin.enabled,
      status: plugin.status,
      error: plugin.error,
      permissions: plugin.permissions,
      tools: plugin.tools.map((tool) => ({
        name: tool.name,
        quickForgeName: tool.quickForgeName,
        label: tool.label,
        description: tool.description,
      })),
      skills: plugin.skills.map((skill) => ({ path: skill.path })),
      commands: plugin.commands.map((command) => ({ path: command.path })),
      features: plugin.features || [],
      settings: plugin.contributes.settings,
      ui: publicUiEntry(plugin.ui),
      config: plugin.config,
    })),
  }
}

export async function setPluginEnabled(name, enabled) {
  await writePluginEnabled(name, enabled)
  mutationVersion += 1
  bumpPluginsRevision()
  uiRuntime.invalidateUiSlotsSnapshot()
}

export async function setPluginConfig(name, config) {
  await writePluginConfig(name, config)
  mutationVersion += 1
  bumpPluginsRevision()
  uiRuntime.invalidateUiSlotsSnapshot()
}

export async function deletePlugin(name, projectContext = null) {
  let catalog = await getCatalog(projectContext)
  let plugin = catalog.plugins.find((item) => item.name === name)
  if (!plugin) {
    catalog = await refreshPlugins(projectContext, { bumpRevision: false })
    plugin = catalog.plugins.find((item) => item.name === name)
  }
  if (!plugin) {
    const error = new Error(`Unknown plugin: ${name}`)
    error.statusCode = 404
    throw error
  }
  if (plugin.bundled) {
    const error = new Error(`Built-in plugin cannot be deleted: ${name}`)
    error.statusCode = 409
    throw error
  }

  await disposePluginHandler(catalog, name)
  await removePluginDirectory(plugin)
  mutationVersion += 1
  const nextCatalog = await refreshPlugins(projectContext, { bumpRevision: true })
  if (!nextCatalog.plugins.some((item) => item.name === name)) {
    await removePluginStoreEntries(name)
  }
  return { deleted: true, name, dir: plugin.dir }
}

export async function createPluginToolDefinitions(projectContext = null) {
  const catalog = await getCatalog(projectContext)
  const definitions = []
  for (const plugin of catalog.plugins) {
    if (!plugin.enabled || plugin.status !== 'loaded') continue
    for (const tool of plugin.tools) {
      definitions.push({
        name: tool.quickForgeName,
        label: tool.label,
        description: `[Plugin:${plugin.name}] ${tool.description || tool.name}`,
        parameters: tool.parameters,
        executionMode: tool.executionMode,
        plugin: { name: plugin.name, toolName: tool.name },
      })
    }
  }
  return definitions
}

export async function callPluginTool(toolName, params = {}, toolContext = {}) {
  const parsed = parseQuickForgePluginToolName(toolName)
  if (!parsed) {
    const error = new Error(`Invalid plugin tool name: ${toolName}`)
    error.statusCode = 400
    throw error
  }

  const catalog = await getCatalog(toolContext)
  const plugin = catalog.plugins.find((item) => item.name === parsed.pluginName)
  if (!plugin || !plugin.enabled || plugin.status !== 'loaded') {
    const error = new Error(`Plugin is not loaded: ${parsed.pluginName}`)
    error.statusCode = 503
    throw error
  }

  const tool = plugin.tools.find((item) => item.name === parsed.toolName || item.quickForgeName === toolName)
  if (!tool) {
    const error = new Error(`Unknown plugin tool: ${toolName}`)
    error.statusCode = 404
    throw error
  }

  const handler = catalog.handlers.get(parsed.pluginName)
  if (!handler) {
    const error = new Error(`Missing plugin handler: ${parsed.pluginName}`)
    error.statusCode = 503
    throw error
  }

  const timeoutController = new AbortController()
  const signal = combineAbortSignals(toolContext.signal, timeoutController.signal)
  const result = await withTimeout(
    Promise.resolve().then(() => handler.callTool(tool.name, params, {
      ...toolContext,
      signal,
      plugin: { name: plugin.name, dir: plugin.dir, config: plugin.config },
    })),
    DEFAULT_PLUGIN_TOOL_TIMEOUT_MS,
    `Plugin tool ${toolName} timed out after ${DEFAULT_PLUGIN_TOOL_TIMEOUT_MS}ms`,
    () => timeoutController.abort(),
    toolContext.signal,
  )

  return {
    isError: Boolean(result.isError),
    content: result.content,
    details: {
      ...(isPlainObject(result.details) ? result.details : {}),
      plugin: true,
      pluginName: plugin.name,
      tool: tool.name,
    },
  }
}
