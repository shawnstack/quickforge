import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { dataDir } from '../storage.mjs'
import { logger } from '../utils/logger.mjs'
import { loadPlugin } from './loader.mjs'
import { uiPermissionForSlot } from './ui-schema.mjs'
import { normalizePluginManifest, quickForgePluginToolName } from './manifest.mjs'
import { isPlainObject, readPluginStore } from './store.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const bundledPluginDir = path.resolve(__dirname, '..', '..', 'plugins')
const globalPluginDir = path.join(dataDir, 'plugins')
const legacyGlobalPluginDir = path.join(os.homedir(), '.agents', 'plugins')

function normalizeComparablePath(targetPath) {
  const resolved = path.resolve(targetPath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function isStrictChildPath(parentDir, childPath) {
  const relative = path.relative(normalizeComparablePath(parentDir), normalizeComparablePath(childPath))
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative)
}

export function isBundledPluginRoot(sourceRoot) {
  if (!sourceRoot) return false
  return normalizeComparablePath(sourceRoot) === normalizeComparablePath(bundledPluginDir)
}

async function exists(filePath) {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

async function readJsonFile(filePath) {
  const text = await fs.readFile(filePath, 'utf8')
  return JSON.parse(text.trimStart())
}

async function listPluginDirs(root) {
  let entries
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  return entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(root, entry.name))
}

function contributionSummary(contribution) {
  return {
    path: contribution.path,
    resolvedPath: contribution.resolvedPath,
  }
}

// Derives slot permissions from the slots a plugin actually contributes so
// manifest permissions stay aligned with declared UI contributions.
function buildUiEntry(manifest) {
  const ui = manifest.contributes.ui
  if (!ui) return null
  const permissions = []
  for (const slotName of Object.keys(ui.slots)) {
    const permission = uiPermissionForSlot(slotName)
    if (permission && !permissions.includes(permission)) permissions.push(permission)
  }
  return {
    slots: ui.slots,
    actions: ui.actions,
    panels: ui.panels,
    permissions,
    digest: manifest.uiDigest,
    warnings: Array.isArray(ui.warnings) ? ui.warnings : [],
  }
}

export function publicUiEntry(ui) {
  if (!ui) return null
  return {
    slots: Object.keys(ui.slots),
    actions: ui.actions,
    panels: ui.panels.map((panel) => ({ id: panel.id, title: panel.title, entry: panel.entry, width: panel.width })),
    permissions: ui.permissions,
    digest: ui.digest,
    warnings: ui.warnings,
  }
}

async function discoverManifests(projectContext) {
  const roots = [bundledPluginDir, globalPluginDir, legacyGlobalPluginDir]
  if (projectContext?.workspaceRoot) roots.push(path.join(projectContext.workspaceRoot, '.quickforge', 'plugins'))

  const manifests = new Map()
  const errors = []
  for (const root of roots) {
    const dirs = await listPluginDirs(root)
    for (const dir of dirs) {
      const manifestPath = path.join(dir, 'plugin.json')
      if (!(await exists(manifestPath))) continue
      try {
        const manifest = normalizePluginManifest(await readJsonFile(manifestPath), dir)
        if (!manifests.has(manifest.name) || root !== legacyGlobalPluginDir) {
          manifests.set(manifest.name, { manifest, sourceRoot: root })
        }
      } catch (error) {
        errors.push({ dir, sourceRoot: root, error: error?.message || 'Failed to read plugin manifest' })
      }
    }
  }
  return { manifests, errors, roots }
}

export async function loadEnabledPlugins(projectContext, previousCatalog = null) {
  const store = await readPluginStore()
  const { manifests, errors, roots } = await discoverManifests(projectContext)
  const plugins = []
  const handlers = new Map()

  for (const { manifest, sourceRoot } of manifests.values()) {
    const enabled = store.enabled[manifest.name] === true || (manifest.enabledByDefault && store.enabled[manifest.name] !== false)
    const config = isPlainObject(store.config[manifest.name]) ? store.config[manifest.name] : {}
    const entry = {
      ...manifest,
      enabled,
      config,
      sourceRoot,
      bundled: isBundledPluginRoot(sourceRoot),
      status: enabled ? 'loaded' : 'disabled',
      error: null,
      tools: manifest.contributes.tools.map((tool) => ({
        ...tool,
        quickForgeName: quickForgePluginToolName(manifest.name, tool.name),
      })),
      skills: manifest.contributes.skills.map(contributionSummary),
      commands: manifest.contributes.commands.map(contributionSummary),
      features: manifest.contributes.features,
      ui: buildUiEntry(manifest),
    }

    const needsInstance = entry.tools.length > 0 || Boolean(entry.ui)
    if (enabled && needsInstance) {
      try {
        const loaded = await loadPlugin(manifest, { config, projectContext })
        handlers.set(manifest.name, loaded)
      } catch (error) {
        logger.error(`Failed to load plugin ${manifest.name}:`, error)
        const previousPlugin = previousCatalog?.plugins?.find((plugin) => plugin.name === manifest.name)
        const previousHandler = previousCatalog?.handlers?.get(manifest.name)
        if (previousPlugin?.enabled && previousPlugin.status === 'loaded' && previousHandler) {
          handlers.set(manifest.name, previousHandler)
          entry.status = 'loaded'
          entry.error = error?.message || 'Failed to reload plugin; using previous instance'
        } else {
          entry.status = 'error'
          entry.error = error?.message || 'Failed to load plugin'
        }
      }
    }

    plugins.push(entry)
  }

  plugins.sort((a, b) => a.name.localeCompare(b.name))
  return { plugins, handlers, errors, roots }
}

export async function disposePluginHandler(catalog, name) {
  const handler = catalog?.handlers?.get(name)
  if (!handler) return
  catalog.handlers.delete(name)
  if (typeof handler.dispose !== 'function') return
  try {
    await handler.dispose()
  } catch (error) {
    logger.warn(`Failed to dispose plugin ${name}:`, error)
  }
}

// Deletes a non-bundled plugin directory after confirming it stays inside its search root.
export async function removePluginDirectory(plugin) {
  if (!plugin?.dir || !plugin?.sourceRoot) {
    const error = new Error('Plugin directory is missing')
    error.statusCode = 400
    throw error
  }
  if (plugin.bundled || isBundledPluginRoot(plugin.sourceRoot)) {
    const error = new Error(`Built-in plugin cannot be deleted: ${plugin.name}`)
    error.statusCode = 409
    throw error
  }

  const resolvedRoot = path.resolve(plugin.sourceRoot)
  const resolvedDir = path.resolve(plugin.dir)
  if (!isStrictChildPath(resolvedRoot, resolvedDir)) {
    const error = new Error(`Refusing to delete plugin directory outside search root: ${plugin.name}`)
    error.statusCode = 400
    throw error
  }

  let stats
  try {
    stats = await fs.lstat(resolvedDir)
  } catch (error) {
    if (error?.code === 'ENOENT') return
    throw error
  }

  const realRoot = await fs.realpath(resolvedRoot)
  if (stats.isSymbolicLink()) {
    const realParent = await fs.realpath(path.dirname(resolvedDir))
    const sameAsRoot = normalizeComparablePath(realParent) === normalizeComparablePath(realRoot)
    if (!sameAsRoot && !isStrictChildPath(realRoot, realParent)) {
      const error = new Error(`Refusing to delete plugin symlink outside search root: ${plugin.name}`)
      error.statusCode = 400
      throw error
    }
  } else {
    const realDir = await fs.realpath(resolvedDir)
    if (!isStrictChildPath(realRoot, realDir)) {
      const error = new Error(`Refusing to delete plugin target outside search root: ${plugin.name}`)
      error.statusCode = 400
      throw error
    }
  }

  await fs.rm(resolvedDir, { recursive: true, force: true })
}

export async function disposeHandlers(catalog, retainedHandlers = new Set()) {
  if (!catalog?.handlers) return
  await Promise.allSettled(Array.from(catalog.handlers.entries(), async ([name, handler]) => {
    if (retainedHandlers.has(handler) || typeof handler?.dispose !== 'function') return
    try {
      await handler.dispose()
    } catch (error) {
      logger.warn(`Failed to dispose plugin ${name}:`, error)
    }
  }))
}
