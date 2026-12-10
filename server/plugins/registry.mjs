import path from 'node:path'
import { isPluginToolName, parseQuickForgePluginToolName } from './manifest.mjs'
import {
  getPluginKv,
  isPlainObject,
  setPluginKv,
  writePluginConfig,
  writePluginEnabled,
} from './store.mjs'
import { disposeHandlers, loadEnabledPlugins, publicUiEntry } from './discovery.mjs'
import {
  PLUGIN_UI_ACTION_MAX_CONCURRENCY,
  PLUGIN_UI_ACTION_TIMEOUT_MS,
  createPluginUiRuntime,
} from './ui-runtime.mjs'

export const DEFAULT_PLUGIN_TOOL_TIMEOUT_MS = 2 * 60 * 1000
export {
  PLUGIN_UI_ACTION_MAX_CONCURRENCY,
  PLUGIN_UI_ACTION_TIMEOUT_MS,
  getPluginKv,
  isPluginToolName,
  setPluginKv,
}

let cachedCatalog = null
let cachedCatalogKey = null
let catalogDirty = false
let refreshPromise = null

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

export async function refreshPlugins(projectContext = null) {
  const key = catalogKey(projectContext)
  if (!refreshPromise) {
    const previousCatalog = cachedCatalogKey === key ? cachedCatalog : null
    refreshPromise = loadEnabledPlugins(projectContext, previousCatalog).then(async (catalog) => {
      cachedCatalog = catalog
      cachedCatalogKey = key
      catalogDirty = false
      uiRuntime.invalidateUiSlotsSnapshot()
      await disposeHandlers(previousCatalog, new Set(catalog.handlers.values()))
      return catalog
    }).finally(() => {
      refreshPromise = null
    })
  }
  return refreshPromise
}

async function getCatalog(projectContext = null) {
  const key = catalogKey(projectContext)
  if (!cachedCatalog || cachedCatalogKey !== key || catalogDirty) return refreshPlugins(projectContext)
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

export async function getPluginStatus(projectContext = null) {
  const catalog = await getCatalog(projectContext)
  return {
    searchPaths: catalog.roots,
    errors: catalog.errors,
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
      settings: plugin.contributes.settings,
      ui: publicUiEntry(plugin.ui),
      config: plugin.config,
    })),
  }
}

export async function setPluginEnabled(name, enabled) {
  await writePluginEnabled(name, enabled)
  catalogDirty = true
}

export async function setPluginConfig(name, config) {
  await writePluginConfig(name, config)
  catalogDirty = true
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
