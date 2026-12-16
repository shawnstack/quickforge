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
import { bumpPluginsRevision, getPluginsRevision } from './runtime-state.mjs'

export const DEFAULT_PLUGIN_TOOL_TIMEOUT_MS = 2 * 60 * 1000
export {
  PLUGIN_UI_ACTION_MAX_CONCURRENCY,
  PLUGIN_UI_ACTION_TIMEOUT_MS,
  getPluginKv,
  getPluginsRevision,
  isPluginToolName,
  setPluginKv,
}

let cachedCatalog = null
let cachedCatalogKey = null
let catalogDirty = false
let mutationVersion = 0
let shutdownVersion = 0
let inFlightRefresh = null

function catalogKey(projectContext = null) {
  return projectContext?.workspaceRoot ? path.resolve(projectContext.workspaceRoot) : ''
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

// 按目标项目串行加载插件目录，释放被替换项目的旧 handler 并在途变更时自动续刷。
async function runSingleRefresh(projectContext, key, { bumpRevision }) {
  let latestCatalog
  let shouldBump = bumpRevision
  let mutatedDuringLoad

  do {
    const startMutation = mutationVersion
    const startShutdown = shutdownVersion
    const priorCatalog = cachedCatalog
    const fallbackCatalog = cachedCatalogKey === key ? priorCatalog : null
    const priorHandlers = new Set(priorCatalog?.handlers?.values() || [])
    const catalog = await loadEnabledPlugins(projectContext, fallbackCatalog)

    if (shutdownVersion !== startShutdown) {
      await disposeHandlers(catalog, priorHandlers)
      return catalog
    }

    const previousCatalog = cachedCatalog
    cachedCatalog = catalog
    cachedCatalogKey = key
    mutatedDuringLoad = mutationVersion !== startMutation
    if (!mutatedDuringLoad) {
      catalogDirty = false
    }
    if (shouldBump) {
      bumpPluginsRevision()
      shouldBump = false
    }
    uiRuntime.invalidateUiSlotsSnapshot()
    await disposeHandlers(previousCatalog, new Set(catalog.handlers.values()))
    latestCatalog = catalog
    if (shutdownVersion !== startShutdown) {
      return latestCatalog
    }
  } while (mutatedDuringLoad)

  return latestCatalog
}

export async function refreshPlugins(projectContext = null, { bumpRevision = true } = {}) {
  const key = catalogKey(projectContext)
  while (inFlightRefresh) {
    const sameTarget = inFlightRefresh.key === key && inFlightRefresh.startMutationVersion === mutationVersion
    if (sameTarget && (!bumpRevision || inFlightRefresh.bumpRevision)) {
      return inFlightRefresh.promise
    }
    await inFlightRefresh.promise.catch(() => {})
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
      if (inFlightRefresh === current) inFlightRefresh = null
    }
  })()
  current.promise = promise
  inFlightRefresh = current
  return promise
}

// 停机时释放当前已加载的全部插件 handler 并清空目录缓存。
export async function shutdownPlugins() {
  shutdownVersion += 1
  const activeRefresh = inFlightRefresh
  const currentCatalog = cachedCatalog
  cachedCatalog = null
  cachedCatalogKey = null
  catalogDirty = false
  uiRuntime.invalidateUiSlotsSnapshot()
  await disposeHandlers(currentCatalog)
  if (activeRefresh) {
    await activeRefresh.promise.catch(() => {})
  }
}

async function getCatalog(projectContext = null) {
  const key = catalogKey(projectContext)
  while (inFlightRefresh) {
    if (inFlightRefresh.key === key && inFlightRefresh.startMutationVersion === mutationVersion) {
      return inFlightRefresh.promise
    }
    await inFlightRefresh.promise.catch(() => {})
  }
  if (!cachedCatalog || cachedCatalogKey !== key || catalogDirty) {
    return refreshPlugins(projectContext, { bumpRevision: false })
  }
  return cachedCatalog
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
  catalogDirty = true
  bumpPluginsRevision()
}

export async function setPluginConfig(name, config) {
  await writePluginConfig(name, config)
  mutationVersion += 1
  catalogDirty = true
  bumpPluginsRevision()
}

// Deletes a non-bundled plugin from disk, disposes its live instance, and clears stale store entries.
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
  catalogDirty = true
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
