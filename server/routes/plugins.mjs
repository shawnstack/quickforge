import { sendJson, readJsonBody, decodeSegment } from '../utils/response.mjs'
import { isAuthenticatedAppClient } from '../access-policy.mjs'
import { refreshAllSessionTools } from '../agent-manager.mjs'
import { agentEvents } from '../agent-session-events.mjs'
import { projectContextFromId, readProjectConfig } from '../project-config.mjs'
import { listPluginAudit } from '../plugins/audit.mjs'
import {
  deletePlugin,
  dispatchUiAction,
  getEnabledPluginFeatures,
  getPluginKv,
  getPluginsRevision,
  getPluginsServerBootId,
  getPluginStatus,
  getUiSnapshot,
  readPluginAsset,
  refreshPlugins,
  setPluginConfig,
  setPluginEnabled,
  setPluginKv,
} from '../plugins/registry.mjs'

async function activeProjectContext() {
  const config = await readProjectConfig()
  const activeProject = config.projects.find((project) => project.id === config.activeProjectId) || config.projects[0]
  if (!activeProject?.id) return null
  return projectContextFromId(activeProject.id)
}

async function refreshPluginsAndAgentTools({ projectContext = null, refreshCatalog = true } = {}) {
  const resolvedContext = projectContext ?? await activeProjectContext()
  if (refreshCatalog) await refreshPlugins(resolvedContext)
  const refreshedSessions = await refreshAllSessionTools()
  const status = await getPluginStatus(resolvedContext)
  agentEvents.emit('agent_event', {
    type: 'plugins_changed',
    enabledFeatures: status.enabledFeatures,
    pluginsRevision: status.pluginsRevision,
    serverBootId: status.serverBootId || getPluginsServerBootId(),
  })
  return { ...status, refreshedSessions }
}

function assertAppClient(context) {
  if (isAuthenticatedAppClient({
    isLocalRequest: context?.isLocalRequest,
    remoteAuthorized: context?.remoteAuthorized,
  })) return
  const error = new Error('Plugin UI actions are only available to authenticated app clients')
  error.statusCode = 403
  throw error
}

export async function handlePluginsApi(req, res, url, context = {}) {
  const parts = url.pathname.split('/').filter(Boolean)
  const projectContext = () => activeProjectContext()

  if (req.method === 'GET' && url.pathname === '/api/plugins') {
    sendJson(res, 200, await getPluginStatus(await projectContext()))
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/plugins/reload') {
    sendJson(res, 200, await refreshPluginsAndAgentTools())
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/plugins/ui') {
    sendJson(res, 200, await getUiSnapshot(await projectContext()))
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/plugins/features') {
    const enabledFeatures = await getEnabledPluginFeatures(await projectContext())
    sendJson(res, 200, {
      enabledFeatures,
      pluginsRevision: getPluginsRevision(),
      serverBootId: getPluginsServerBootId(),
    })
    return
  }

  if (req.method === 'GET' && url.pathname === '/api/plugins/audit') {
    const plugin = url.searchParams.get('plugin') || ''
    const requestedLimit = Number(url.searchParams.get('limit'))
    const limit = Number.isFinite(requestedLimit) && requestedLimit > 0 ? requestedLimit : 50
    sendJson(res, 200, { entries: await listPluginAudit({ plugin, limit }) })
    return
  }

  if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'plugins' && parts[2] && parts[3] === 'ui') {
    assertAppClient(context)
    const name = decodeSegment(parts[2])
    const body = await readJsonBody(req, 256 * 1024)
    const result = await dispatchUiAction(name, body || {}, await projectContext())
    sendJson(res, 200, result || {})
    return
  }

  if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'plugins' && parts[2] && parts[3] === 'kv') {
    assertAppClient(context)
    const name = decodeSegment(parts[2])
    sendJson(res, 200, { value: await getPluginKv(name) })
    return
  }

  if (req.method === 'PUT' && parts[0] === 'api' && parts[1] === 'plugins' && parts[2] && parts[3] === 'kv') {
    assertAppClient(context)
    const name = decodeSegment(parts[2])
    const body = await readJsonBody(req, 128 * 1024)
    const patch = body?.patch || body || {}
    sendJson(res, 200, { value: await setPluginKv(name, patch) })
    return
  }

  if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'plugins' && parts[2] && parts[3] === 'assets') {
    const name = decodeSegment(parts[2])
    const relativePath = parts.slice(4).map((segment) => decodeSegment(segment)).join('/')
    const asset = await readPluginAsset(name, relativePath, await projectContext())
    const headers = {
      'content-type': asset.contentType,
      'cache-control': 'no-store',
      'content-length': asset.data.length,
      'x-content-type-options': 'nosniff',
    }
    if (asset.contentType.startsWith('text/html')) {
      headers['content-security-policy'] = 'sandbox allow-scripts'
    }
    res.writeHead(200, headers)
    res.end(asset.data)
    return
  }

  if (req.method === 'GET' && parts[0] === 'api' && parts[1] === 'plugins' && parts[2]) {
    const name = decodeSegment(parts[2])
    const status = await getPluginStatus(await projectContext())
    const plugin = status.plugins.find((item) => item.name === name)
    if (!plugin) {
      const error = new Error(`Unknown plugin: ${name}`)
      error.statusCode = 404
      throw error
    }
    sendJson(res, 200, { ...status, plugin })
    return
  }

  if (req.method === 'PUT' && parts[0] === 'api' && parts[1] === 'plugins' && parts[2] && parts[3] === 'enabled') {
    const body = await readJsonBody(req)
    await setPluginEnabled(decodeSegment(parts[2]), body?.enabled === true)
    sendJson(res, 200, await refreshPluginsAndAgentTools())
    return
  }

  if (req.method === 'PUT' && parts[0] === 'api' && parts[1] === 'plugins' && parts[2] && parts[3] === 'config') {
    const body = await readJsonBody(req)
    await setPluginConfig(decodeSegment(parts[2]), body?.config || body || {})
    sendJson(res, 200, await refreshPluginsAndAgentTools())
    return
  }

  if (req.method === 'DELETE' && parts.length === 3 && parts[0] === 'api' && parts[1] === 'plugins' && parts[2]) {
    assertAppClient(context)
    const currentContext = await projectContext()
    await deletePlugin(decodeSegment(parts[2]), currentContext)
    sendJson(res, 200, await refreshPluginsAndAgentTools({ projectContext: currentContext, refreshCatalog: false }))
    return
  }

  const error = new Error('Not found')
  error.statusCode = 404
  throw error
}
