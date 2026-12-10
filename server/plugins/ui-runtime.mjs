import { promises as fs } from 'node:fs'
import path from 'node:path'
import { logger } from '../utils/logger.mjs'
import { DEFAULT_UI_ACTION_TIMEOUT_MS } from './loader.mjs'
import { recordPluginAudit } from './audit.mjs'
import {
  isUiSlotName,
  isValidUiActionName,
  normalizeUiNodes,
  normalizeUiPayload,
  pluginUiError,
  uiPermissionForSlot,
} from './ui-schema.mjs'
import { getPluginKv, isPlainObject, readPluginKvMap, setPluginKv } from './store.mjs'

export const PLUGIN_UI_ACTION_TIMEOUT_MS = DEFAULT_UI_ACTION_TIMEOUT_MS
export const PLUGIN_UI_ACTION_MAX_CONCURRENCY = 4
const UI_SLOT_SNAPSHOT_TTL_MS = 2000

const PLUGIN_ASSET_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.woff2', 'font/woff2'],
])

function panelAssetUrl(pluginName, entry) {
  const encoded = String(entry || '').split('/').map((segment) => encodeURIComponent(segment)).join('/')
  return `/api/plugins/${encodeURIComponent(pluginName)}/assets/${encoded}`
}

async function computeUiSlots(catalog) {
  const slots = {}

  for (const plugin of catalog.plugins) {
    if (!plugin.enabled || plugin.status !== 'loaded' || !plugin.ui) continue
    const handler = catalog.handlers.get(plugin.name)
    const contributed = {}

    for (const [slotName, staticNodes] of Object.entries(plugin.ui.slots)) {
      contributed[slotName] = staticNodes
      if (typeof handler?.getSlots !== 'function') continue
      try {
        const dynamicNodes = await handler.getSlots(slotName, {})
        if (dynamicNodes !== undefined) {
          contributed[slotName] = normalizeUiNodes(dynamicNodes, { pluginName: plugin.name, slot: slotName }).nodes
        }
      } catch (error) {
        logger.warn(`Plugin ${plugin.name} getSlots(${slotName}) failed; keeping static nodes:`, error)
      }
    }

    for (const [slotName, nodes] of Object.entries(contributed)) {
      if (!isUiSlotName(slotName) || !Array.isArray(nodes) || nodes.length === 0) continue
      if (!slots[slotName]) slots[slotName] = []
      slots[slotName].push({ plugin: plugin.name, nodes })
    }
  }

  return slots
}

/**
 * Creates isolated plugin UI runtime state (slot snapshot cache and action
 * concurrency tracking) bound to the registry's catalog lookup.
 */
export function createPluginUiRuntime({ getCatalog, catalogKey }) {
  const uiActionConcurrency = new Map()
  let cachedUiSlotsSnapshot = null

  function invalidateUiSlotsSnapshot() {
    cachedUiSlotsSnapshot = null
  }

  async function cachedUiSlots(catalog, key) {
    const now = Date.now()
    if (
      cachedUiSlotsSnapshot
      && cachedUiSlotsSnapshot.key === key
      && now - cachedUiSlotsSnapshot.at < UI_SLOT_SNAPSHOT_TTL_MS
    ) {
      return cachedUiSlotsSnapshot.slots
    }
    const slots = await computeUiSlots(catalog)
    cachedUiSlotsSnapshot = { key, at: now, slots }
    return slots
  }

  async function readPluginAsset(name, relativePath, projectContext = null) {
    const catalog = await getCatalog(projectContext)
    const plugin = catalog.plugins.find((item) => item.name === name)
    const notFound = () => {
      const error = new Error(`Unknown plugin asset: ${name}`)
      error.statusCode = 404
      return error
    }
    if (!plugin || !plugin.enabled || plugin.status !== 'loaded') throw notFound()
    if (!plugin.ui || plugin.ui.panels.length === 0) throw notFound()

    const cleaned = String(relativePath || '').replace(/\\/g, '/')
    if (!cleaned || cleaned.includes('\0') || path.isAbsolute(cleaned)) {
      const error = new Error('Invalid plugin asset path')
      error.statusCode = 400
      throw error
    }

    const resolved = path.resolve(plugin.dir, cleaned)
    const relative = path.relative(plugin.dir, resolved)
    if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
      const error = new Error('Plugin asset path is outside the plugin directory')
      error.statusCode = 400
      throw error
    }

    const contentType = PLUGIN_ASSET_TYPES.get(path.extname(resolved).toLowerCase())
    if (!contentType) throw notFound()

    try {
      return { data: await fs.readFile(resolved), contentType }
    } catch {
      throw notFound()
    }
  }

  async function getUiSnapshot(projectContext = null) {
    const catalog = await getCatalog(projectContext)
    const slots = await cachedUiSlots(catalog, catalogKey(projectContext))
    const kvMap = await readPluginKvMap()
    const plugins = []

    for (const plugin of catalog.plugins) {
      if (!plugin.enabled || plugin.status !== 'loaded' || !plugin.ui) continue
      plugins.push({
        name: plugin.name,
        actions: plugin.ui.actions,
        permissions: plugin.ui.permissions,
        panels: plugin.ui.panels.map((panel) => ({
          id: panel.id,
          title: panel.title,
          width: panel.width,
          url: panelAssetUrl(plugin.name, panel.entry),
        })),
        state: isPlainObject(kvMap[plugin.name]) ? kvMap[plugin.name] : {},
      })
    }

    return { slots, plugins }
  }

  async function dispatchUiAction(name, body = {}, options = {}) {
    const catalog = await getCatalog(options)
    const plugin = catalog.plugins.find((item) => item.name === name)
    if (!plugin || !plugin.enabled || plugin.status !== 'loaded') {
      const error = new Error(`Plugin is not loaded: ${name}`)
      error.statusCode = 503
      throw error
    }

    const ui = plugin.ui
    if (!ui) throw pluginUiError(`Plugin ${name} does not contribute any UI.`)

    const slot = typeof body?.slot === 'string' ? body.slot : ''
    if (!isUiSlotName(slot)) throw pluginUiError(`Unknown UI slot: ${slot || '(empty)'}.`)

    const action = typeof body?.action === 'string' ? body.action : ''
    if (!isValidUiActionName(action)) throw pluginUiError('Invalid UI action name.')

    if (!ui.actions.includes(action)) {
      await recordPluginAudit({ plugin: name, slot, action, outcome: 'rejected', reason: 'action not declared in contributes.ui.actions' })
      throw pluginUiError(`Plugin ${name} did not declare UI action "${action}".`)
    }

    if (!ui.slots[slot]) {
      throw pluginUiError(`Plugin ${name} does not contribute slot "${slot}".`)
    }

    const permission = uiPermissionForSlot(slot)
    if (permission && !plugin.permissions.includes(permission)) {
      await recordPluginAudit({ plugin: name, slot, action, outcome: 'denied', reason: `missing permission ${permission}` })
      const error = new Error(`Plugin ${name} is missing permission ${permission} required by slot ${slot}.`)
      error.statusCode = 403
      throw error
    }

    const payload = normalizeUiPayload(body?.payload, name)
    const props = isPlainObject(body?.props) ? body.props : {}

    const running = uiActionConcurrency.get(name) || 0
    if (running >= PLUGIN_UI_ACTION_MAX_CONCURRENCY) {
      await recordPluginAudit({ plugin: name, slot, action, outcome: 'throttled', reason: 'concurrency limit reached' })
      const error = new Error(`Plugin ${name} UI actions are limited to ${PLUGIN_UI_ACTION_MAX_CONCURRENCY} concurrent calls.`)
      error.statusCode = 429
      throw error
    }

    uiActionConcurrency.set(name, running + 1)
    const startedAt = Date.now()
    try {
      const handler = catalog.handlers.get(name)
      const kv = await getPluginKv(name)
      let result = {}
      if (typeof handler?.handleUiAction === 'function') {
        result = await handler.handleUiAction(action, payload, {
          slot,
          props,
          kv,
          plugin: { name: plugin.name, dir: plugin.dir, config: plugin.config },
        })
      }

      const response = {}
      if (isPlainObject(result)) {
        if (result.state !== undefined) {
          response.state = await setPluginKv(name, result.state)
        }
        if (isPlainObject(result.slots)) {
          const nextSlots = {}
          for (const [slotName, nodes] of Object.entries(result.slots)) {
            if (!isUiSlotName(slotName)) continue
            try {
              nextSlots[slotName] = normalizeUiNodes(nodes, { pluginName: name, slot: slotName }).nodes
            } catch (error) {
              logger.warn(`Plugin ${name} returned invalid nodes for ${slotName}; dropping:`, error)
            }
          }
          if (Object.keys(nextSlots).length > 0) response.slots = nextSlots
        }
        if (isPlainObject(result.toast) && typeof result.toast.message === 'string') {
          const level = ['info', 'success', 'warning', 'error'].includes(result.toast.level) ? result.toast.level : 'info'
          response.toast = { level, message: result.toast.message.slice(0, 300) }
        }
      }

      invalidateUiSlotsSnapshot()
      await recordPluginAudit({ plugin: name, slot, action, outcome: 'ok', durationMs: Date.now() - startedAt })
      return response
    } catch (error) {
      const timedOut = /timed out/i.test(error?.message || '')
      await recordPluginAudit({
        plugin: name,
        slot,
        action,
        outcome: timedOut ? 'timeout' : 'error',
        reason: error?.message,
        durationMs: Date.now() - startedAt,
      })
      if (!error.statusCode) error.statusCode = timedOut ? 504 : 500
      throw error
    } finally {
      uiActionConcurrency.set(name, Math.max(0, (uiActionConcurrency.get(name) || 1) - 1))
    }
  }

  return {
    invalidateUiSlotsSnapshot,
    readPluginAsset,
    getUiSnapshot,
    dispatchUiAction,
  }
}
