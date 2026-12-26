import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { readMcpServers } from './config.mjs'
import {
  createMcpToolName,
  parseMcpToolName,
  sanitizeMcpToolName,
} from './tool-name.mjs'
import { getBrowserHost } from '../browser/index.mjs'
import { BROWSER_MCP_SERVER_NAME, createBrowserInMemoryTransport } from '../browser/mcp-tools.mjs'
import { logger } from '../utils/logger.mjs'
import { browserCallMeta } from './browser-call-context.mjs'

const CONNECT_TIMEOUT_MS = 15_000
const CALL_TIMEOUT_MS = 120_000
const MAX_TEXT_LENGTH = 60_000
const RETRY_ERROR_AFTER_MS = 30_000

const connections = new Map()
const serverGenerations = new Map()
let globalGeneration = 0
let refreshPromise = null
let refreshRequested = false
let pendingRefreshOptions = { reconnectDisconnected: false }

const toolsetChangeListeners = new Set()
let lastToolsetSignature = null

function getServerGeneration(name) {
  return serverGenerations.get(name) || 0
}

function bumpServerGeneration(name) {
  const next = getServerGeneration(name) + 1
  serverGenerations.set(name, next)
  return next
}

function withCapturedStderr(error, capturedStderr) {
  const stderr = capturedStderr || (typeof error?.stderr === 'string' ? error.stderr : '')
  if (!stderr) return error
  if (error && typeof error === 'object') {
    try {
      error.stderr = stderr
      return error
    } catch {
      return Object.assign(new Error(error.message || 'Failed to connect MCP server', { cause: error }), { stderr })
    }
  }
  return Object.assign(new Error(String(error || 'Failed to connect MCP server')), { stderr })
}

function buildErrorConnection(config, error) {
  return {
    config,
    client: null,
    transport: null,
    status: 'error',
    error: error?.message || 'Failed to connect MCP server',
    tools: [],
    connectedAt: null,
    stderr: typeof error?.stderr === 'string' ? truncateText(error.stderr, 4000) : '',
    lastAttemptAt: Date.now(),
  }
}

async function connectServerOrError(config, action = 'connect') {
  try {
    return await connectServer(config)
  } catch (error) {
    logger.error(`Failed to ${action} MCP server ${config.name}:`, error)
    return buildErrorConnection(config, error)
  }
}

/** 剥离内置 browser 的内存鉴权头，避免凭据经状态接口明文泄露。 */
function sanitizeServerForStatus(server) {
  if (server?.name !== BROWSER_MCP_SERVER_NAME) return server
  const sanitized = { ...server, env: {} }
  delete sanitized.headers
  return sanitized
}

async function replaceConnection(name, nextConnection) {
  const previous = connections.get(name)
  if (previous === nextConnection) return
  if (nextConnection) connections.set(name, nextConnection)
  else connections.delete(name)
  if (previous) await closeConnection(previous)
}

function isPlainObject(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function withTimeout(promise, timeoutMs, message, onTimeout) {
  let timer
  let timedOut = false
  const guardedPromise = promise.catch((error) => {
    if (timedOut) return new Promise(() => {})
    throw error
  })
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(async () => {
      timedOut = true
      try {
        await onTimeout?.()
      } finally {
        reject(new Error(message))
      }
    }, timeoutMs)
  })
  return Promise.race([guardedPromise, timeoutPromise]).finally(() => clearTimeout(timer))
}

function truncateText(value, max = MAX_TEXT_LENGTH) {
  const text = String(value ?? '')
  return text.length > max ? `${text.slice(0, max)}\n\n[truncated ${text.length - max} characters]` : text
}

function resolveEnvValue(value) {
  const text = String(value ?? '')
  const match = text.match(/^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/)
  return match ? (process.env[match[1]] || '') : text
}

function resolveEnv(env = {}) {
  const result = { ...process.env }
  for (const [key, value] of Object.entries(env || {})) result[key] = resolveEnvValue(value)
  return result
}

function resolveHeaders(env = {}) {
  const headers = {}
  for (const [key, value] of Object.entries(env || {})) {
    const resolved = resolveEnvValue(value)
    if (resolved) headers[key] = resolved
  }
  return headers
}

function createTransport(config) {
  if (config.name === BROWSER_MCP_SERVER_NAME) {
    return createBrowserInMemoryTransport(({ browserSessionId } = {}) => getBrowserHost(browserSessionId))
  }
  if (config.transport === 'stdio') {
    return new StdioClientTransport({
      command: config.command,
      args: config.args,
      cwd: config.cwd || undefined,
      env: resolveEnv(config.env),
      stderr: 'pipe',
    })
  }

  const requestInit = { headers: resolveHeaders(config.env) }
  if (config.transport === 'sse') return new SSEClientTransport(new URL(config.url), { requestInit })
  if (config.transport === 'http') return new StreamableHTTPClientTransport(new URL(config.url), { requestInit })

  throw new Error(`Unsupported MCP transport: ${config.transport}`)
}

function resultContentToText(result) {
  if (Array.isArray(result?.content)) {
    return result.content.map((item) => {
      if (item?.type === 'text') return item.text || ''
      if (item?.type === 'image') return `[image: ${item.mimeType || 'unknown mime'}]`
      if (item?.type === 'audio') return `[audio: ${item.mimeType || 'unknown mime'}]`
      if (item?.type === 'resource') {
        const resource = item.resource || {}
        if (typeof resource.text === 'string') return `[resource: ${resource.uri || 'unknown'}]\n${resource.text}`
        return `[resource: ${resource.uri || 'unknown'}]`
      }
      if (item?.type === 'resource_link') return `[resource link: ${item.uri || item.name || 'unknown'}]`
      return JSON.stringify(item)
    }).join('\n')
  }
  if (Object.prototype.hasOwnProperty.call(result || {}, 'toolResult')) return JSON.stringify(result.toolResult, null, 2)
  if (result?.structuredContent) return JSON.stringify(result.structuredContent, null, 2)
  return JSON.stringify(result, null, 2)
}

function isWindowsDesktopPreset(config) {
  return config.builtin && config.name === 'windows-mcp' && config.command === 'uvx'
}

async function connectServer(config) {
  const client = new Client({ name: 'quickforge', version: '1.0.0' }, { capabilities: {} })
  const transport = createTransport(config)

  const connection = {
    config,
    client,
    transport,
    status: 'connecting',
    error: null,
    tools: [],
    connectedAt: null,
    lastAttemptAt: Date.now(),
    stderr: '',
  }

  transport.stderr?.on?.('data', (chunk) => {
    connection.stderr = truncateText(connection.stderr + chunk.toString(), 4000)
  })
  transport.onclose = () => {
    if (connection.status !== 'error') connection.status = 'disconnected'
  }
  transport.onerror = (error) => {
    connection.status = 'error'
    connection.error = error?.message || 'MCP transport error'
  }

  const connectTimeout = isWindowsDesktopPreset(config) ? 120_000 : CONNECT_TIMEOUT_MS
  try {
    await withTimeout(
      client.connect(transport, { timeout: connectTimeout }),
      connectTimeout,
      `MCP server ${config.name} connection timed out`,
    )
    const listed = await withTimeout(
      client.listTools(undefined, { timeout: CONNECT_TIMEOUT_MS }),
      CONNECT_TIMEOUT_MS,
      `MCP server ${config.name} tool discovery timed out`,
    )
    connection.tools = Array.isArray(listed?.tools) ? listed.tools : []
    connection.status = 'connected'
    connection.connectedAt = new Date().toISOString()
    return connection
  } catch (error) {
    connection.status = 'error'
    connection.error = error?.message || 'Failed to connect MCP server'
    await closeConnection(connection)
    throw withCapturedStderr(error, connection.stderr)
  }
}

async function closeConnection(connection) {
  try {
    await connection?.transport?.close?.()
  } catch {
    // ignore close errors
  }
}

function configFingerprint(config) {
  return JSON.stringify({
    enabled: config?.enabled,
    transport: config?.transport,
    url: config?.url || '',
    command: config?.command,
    args: config?.args || [],
    cwd: config?.cwd || '',
    env: config?.env || {},
  })
}

function isSameConfig(left, right) {
  return configFingerprint(left) === configFingerprint(right)
}

async function refreshConnections(options = {}) {
  const { reconnectDisconnected = false } = options
  const startGlobalGen = globalGeneration
  const servers = await readMcpServers()
  if (globalGeneration !== startGlobalGen) return connections

  const enabled = new Map(servers.filter((server) => server.enabled).map((server) => [server.name, server]))
  const snapshotGenerations = new Map([...connections.keys()].map((name) => [name, getServerGeneration(name)]))

  const staleConnections = []
  for (const [name, connection] of [...connections.entries()]) {
    const nextConfig = enabled.get(name)
    if (!nextConfig || !isSameConfig(connection.config, nextConfig)) {
      snapshotGenerations.set(name, bumpServerGeneration(name))
      connections.delete(name)
      staleConnections.push(connection)
    }
  }
  if (staleConnections.length > 0) await Promise.all(staleConnections.map(closeConnection))
  if (globalGeneration !== startGlobalGen) return connections

  const refreshed = await Promise.all([...enabled.values()].map(async (config) => {
    const existing = connections.get(config.name)
    if (existing) {
      const retryError = existing.status === 'error' && Date.now() - (existing.lastAttemptAt || 0) >= RETRY_ERROR_AFTER_MS
      const shouldReconnect = retryError || (reconnectDisconnected && existing.status === 'disconnected')
      if (!shouldReconnect) {
        return { name: config.name, connection: existing, generation: getServerGeneration(config.name), reused: true }
      }
      const generation = bumpServerGeneration(config.name)
      await replaceConnection(config.name, null)
      return { name: config.name, connection: await connectServerOrError(config), generation, reused: false }
    }
    const generation = bumpServerGeneration(config.name)
    return { name: config.name, connection: await connectServerOrError(config), generation, reused: false }
  }))

  if (globalGeneration !== startGlobalGen) {
    await Promise.all(refreshed.filter((item) => !item.reused).map((item) => closeConnection(item.connection)))
    return connections
  }

  const nextConnections = new Map()
  const obsoleteConnections = []

  for (const item of refreshed) {
    if (getServerGeneration(item.name) !== item.generation) {
      if (!item.reused) obsoleteConnections.push(item.connection)
      const newer = connections.get(item.name)
      if (newer) nextConnections.set(item.name, newer)
      continue
    }
    const current = connections.get(item.name)
    if (current && current !== item.connection) obsoleteConnections.push(current)
    nextConnections.set(item.name, item.connection)
  }

  for (const [name, connection] of connections) {
    if (nextConnections.has(name)) continue
    const snapshotGen = snapshotGenerations.get(name)
    if (snapshotGen === undefined || getServerGeneration(name) !== snapshotGen) nextConnections.set(name, connection)
    else obsoleteConnections.push(connection)
  }

  connections.clear()
  for (const [name, connection] of nextConnections) connections.set(name, connection)
  if (obsoleteConnections.length > 0) await Promise.all(obsoleteConnections.map(closeConnection))
  notifyToolsetChanged()
  return connections
}

export async function refreshMcpConnections(options = {}) {
  refreshRequested = true
  if (options.reconnectDisconnected) pendingRefreshOptions.reconnectDisconnected = true
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        while (refreshRequested) {
          const nextOptions = { reconnectDisconnected: pendingRefreshOptions.reconnectDisconnected }
          refreshRequested = false
          pendingRefreshOptions = { reconnectDisconnected: false }
          await refreshConnections(nextOptions)
        }
        return connections
      } finally {
        refreshPromise = null
        if (refreshRequested) {
          refreshRequested = false
          pendingRefreshOptions = { reconnectDisconnected: false }
        }
      }
    })()
  }
  return refreshPromise
}

export async function reconnectMcpServer(name) {
  const normalizedName = String(name || '').trim()
  const startGlobalGen = globalGeneration
  const generation = bumpServerGeneration(normalizedName)
  await replaceConnection(normalizedName, null)

  const servers = await readMcpServers()
  const config = servers.find((server) => server.name === normalizedName)
  if (!config) {
    const error = new Error(`MCP server not found: ${normalizedName}`)
    error.statusCode = 404
    throw error
  }
  if (!config.enabled) {
    const error = new Error(`MCP server is disabled: ${normalizedName}`)
    error.statusCode = 400
    throw error
  }

  const nextConnection = await connectServerOrError(config, 'reconnect')
  if (globalGeneration !== startGlobalGen || getServerGeneration(config.name) !== generation) {
    await closeConnection(nextConnection)
    return connections
  }
  await replaceConnection(config.name, nextConnection)
  notifyToolsetChanged()
  return connections
}

export async function getMcpStatus() {
  await refreshMcpConnections()
  const servers = await readMcpServers()
  return servers.map((server) => {
    const connection = connections.get(server.name)
    return {
      ...sanitizeServerForStatus(server),
      command: server.transport === 'stdio' ? server.command : '',
      args: server.transport === 'stdio' ? server.args : [],
      cwd: server.transport === 'stdio' ? server.cwd : '',
      status: server.enabled ? (connection?.status || 'disconnected') : 'disabled',
      error: connection?.error || null,
      connectedAt: connection?.connectedAt || null,
      toolCount: connection?.tools?.length || 0,
      tools: (connection?.tools || []).map((tool) => ({
        name: tool.name,
        quickForgeName: createMcpToolName(server.name, tool.name),
        description: tool.description || '',
      })),
      stderr: connection?.status === 'error' ? connection?.stderr || '' : '',
    }
  })
}

export async function createMcpToolDefinitions(options = {}) {
  const { waitForConnections = true } = options
  if (waitForConnections) {
    await refreshMcpConnections()
  } else {
    refreshMcpConnections({ reconnectDisconnected: true }).catch((error) => {
      logger.warn(`Background MCP connection refresh failed: ${error?.message || error}`)
    })
  }
  const definitions = []
  for (const [serverName, connection] of connections) {
    if (connection.status !== 'connected') continue
    const guidance = isWindowsDesktopPreset(connection.config)
      ? 'Use Snapshot(use_vision=false) for desktop text. Stop on user takeover. Call ControlStatus(release=true) when done. '
      : ''
    for (const tool of connection.tools || []) {
      definitions.push({
        name: createMcpToolName(serverName, tool.name),
        label: tool.title || tool.name,
        description: `[MCP:${serverName}] ${guidance}${tool.description || tool.name}`,
        parameters: isPlainObject(tool.inputSchema) ? tool.inputSchema : { type: 'object', properties: {} },
        mcp: { serverName, toolName: tool.name },
        annotations: isPlainObject(tool.annotations) ? tool.annotations : undefined,
      })
    }
  }
  return definitions
}

export function isMcpToolName(name) {
  return Boolean(parseMcpToolName(name))
}

/**
 * 读取 MCP 工具的 `annotations.readOnlyHint` 声明。
 *
 * 审批层用它豁免只读工具（读页面、截图）的逐次确认：这些动作不改世界，而浏览器
 * 任务天然是「快照→点击→快照→输入」的连续调用，逐次弹窗会让用户直接关掉审批。
 * 声明缺失或服务未连接时一律按「非只读」处理，宁可多问一次。
 */
export function isReadOnlyMcpTool(name) {
  const parsed = parseMcpToolName(name)
  if (!parsed) return false
  const connection = connections.get(parsed.serverName)
  if (!connection || connection.status !== 'connected') return false
  const tool = (connection.tools || []).find((item) => sanitizeMcpToolName(item.name) === parsed.toolName || item.name === parsed.toolName)
  return tool?.annotations?.readOnlyHint === true
}

function computeToolsetSignature() {
  const entries = []
  for (const [serverName, connection] of connections) {
    if (connection.status !== 'connected') continue
    for (const tool of connection.tools || []) entries.push(`${serverName}::${tool.name}`)
  }
  return entries.sort().join('|')
}

function notifyToolsetChanged() {
  const signature = computeToolsetSignature()
  const changed = signature !== lastToolsetSignature
  lastToolsetSignature = signature
  if (!changed || toolsetChangeListeners.size === 0) return
  for (const listener of toolsetChangeListeners) {
    try {
      listener()
    } catch (error) {
      logger.warn('MCP toolset change listener failed:', error)
    }
  }
}

/**
 * Subscribe to MCP toolset changes. The callback is invoked (without
 * arguments) after a refresh completes only when the set of connected
 * server tools changed. Returns an unsubscribe function.
 */
export function subscribeMcpToolsetChanged(callback) {
  toolsetChangeListeners.add(callback)
  return () => {
    toolsetChangeListeners.delete(callback)
  }
}

export async function callMcpTool(toolName, params = {}, context = {}) {
  await refreshMcpConnections()
  const parsed = parseMcpToolName(toolName)
  if (!parsed) {
    const error = new Error(`Invalid MCP tool name: ${toolName}`)
    error.statusCode = 400
    throw error
  }
  const connection = connections.get(parsed.serverName)
  if (!connection || connection.status !== 'connected' || !connection.client) {
    const error = new Error(`MCP server is not connected: ${parsed.serverName}`)
    error.statusCode = 503
    throw error
  }
  const tool = (connection.tools || []).find((item) => sanitizeMcpToolName(item.name) === parsed.toolName || item.name === parsed.toolName)
  if (!tool) {
    const error = new Error(`Unknown MCP tool: ${toolName}`)
    error.statusCode = 404
    throw error
  }
  const controller = new AbortController()
  const result = await withTimeout(
    connection.client.callTool(
      {
        name: tool.name,
        arguments: params || {},
        ...((browserCallMeta(parsed.serverName, context)) ? { _meta: browserCallMeta(parsed.serverName, context) } : {}),
      },
      undefined,
      { signal: controller.signal, timeout: CALL_TIMEOUT_MS },
    ),
    CALL_TIMEOUT_MS,
    `MCP tool ${toolName} timed out`,
    async () => {
      controller.abort()
      if (connections.get(parsed.serverName) === connection) {
        bumpServerGeneration(parsed.serverName)
        connections.delete(parsed.serverName)
      }
      connection.status = 'error'
      connection.error = `MCP tool ${toolName} timed out`
      await Promise.race([
        closeConnection(connection),
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ])
    },
  )
  return {
    isError: Boolean(result?.isError),
    content: truncateText(resultContentToText(result)),
    details: {
      mcp: true,
      server: parsed.serverName,
      tool: tool.name,
      structuredContent: result?.structuredContent,
    },
  }
}

export async function shutdownMcpConnections() {
  globalGeneration += 1
  refreshRequested = false
  pendingRefreshOptions = { reconnectDisconnected: false }
  const current = [...connections.values()]
  connections.clear()
  serverGenerations.clear()
  await Promise.all(current.map(closeConnection))
}
