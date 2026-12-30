#!/usr/bin/env node
import { createServer } from 'node:http'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { sendError, requestErrorLogLevel, parseRequestUrl } from './utils/response.mjs'
import { openBrowser } from './utils/platform.mjs'
import { ensureStorage, dataDir, logsDir } from './storage.mjs'
import { setDefaultWorkspaceRoot, initializeActiveProject } from './project-config.mjs'
import { getWorkspaceRoot } from './utils/workspace.mjs'
import { setRuntimeInfo } from './runtime-info.mjs'
import { handleStorageApi } from './routes/storage.mjs'
import { handleProjectApi } from './routes/project.mjs'
import { handleFilesystemApi, setActiveWorkspaceRootForFilesystem } from './routes/filesystem.mjs'
import { handleToolApi, handleGetTools } from './routes/tools.mjs'
import { handleInstructionsApi } from './routes/instructions.mjs'
import { handleMemoryApi } from './routes/memory.mjs'
import { handleDreamingApi } from './routes/dreaming.mjs'
import { handleWorkingMemoryApi } from './routes/working-memory.mjs'
import { handleSkillsApi } from './routes/skills.mjs'
import { handleAgentApi } from './routes/agent.mjs'
import { handleAgentProfilesApi } from './routes/agent-profiles.mjs'
import { handleScheduledTasksApi } from './routes/scheduled-tasks.mjs'
import { startScheduledTaskRunner } from './scheduled-task-runner.mjs'
import { handleBotsApi } from './routes/bots.mjs'
import { handleBackupApi } from './routes/backup.mjs'
import { handleSharesApi } from './routes/shares.mjs'
import { handleSharedConversationApi } from './routes/shared-conversation.mjs'
import { handleSessionAssetsApi } from './routes/session-assets.mjs'
import { handleSessionViewApi } from './routes/session-view.mjs'
import { handleLanAccessApi } from './routes/lan-access.mjs'
import { handleLanProxyApi } from './lan-proxy.mjs'
import { initializeLanPairingService } from './lan-pairing-service.mjs'
import { getPackageInfo } from './utils/package-update.mjs'
import { handleMcpApi } from './routes/mcp.mjs'
import { handlePluginsApi } from './routes/plugins.mjs'
import { handleHooksApi } from './routes/hooks.mjs'
import { handleSshApi } from './routes/ssh.mjs'
import { handleWorkspaceApi, handleGitApi } from './routes/workspace.mjs'
import { handleTerminalApi } from './routes/terminal.mjs'
import { handleBrowserApi } from './routes/browser.mjs'
import { configureBrowserHost } from './browser/index.mjs'
import { handleModelsApi } from './routes/models.mjs'
import { handleSideChatApi } from './routes/side-chat.mjs'
import { handleInspectorStateApi } from './routes/inspector-state.mjs'
import { logger, flushLogger } from './utils/logger.mjs'
import { beginHttpRequest, endHttpRequest } from './runtime-diagnostics.mjs'
import { installProcessErrorHandlers } from './utils/process-error-guards.mjs'
import { getLanUrls } from './utils/network.mjs'
import { resetStaleTaskStatuses } from './agent-manager.mjs'
import { refreshMcpConnections } from './mcp/registry.mjs'
import { closeSqliteStorage, getSqliteStorageSummary, initializeSqliteStorage } from './sqlite/database.mjs'
import { initializeSessionIndex } from './session-index-service.mjs'
import { STARTUP_STATES, getStartupState, resolveMaintenanceGate, setStartupState, withStartupRecoveryGuidance } from './startup-state.mjs'
import { createProcessSupervisors, createViteController } from './bootstrap/process-supervisors.mjs'
import { countActiveSockets, countGlobalStreams, createHttpAccessPolicy, isStreamingResponse } from './bootstrap/http-access.mjs'
import {
  buildSystemStatus,
  createSystemRouteHandlers,
  runCoreStorageServicesBootstrap,
  runMemoryMigrations,
  startAuxiliaryServices,
  stopRuntimeServices,
  stopStorageServices,
  timedStartupStep,
} from './bootstrap/startup-services.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const projectRoot = path.resolve(__dirname, '..')
const serverScript = path.join(__dirname, 'index.mjs')
const restartSupervisorScript = path.join(__dirname, 'restart-supervisor.mjs')
const updateSupervisorScript = path.join(__dirname, 'update-supervisor.mjs')
const bootId = randomUUID()
const startedAt = new Date().toISOString()

const isDev = process.argv.includes('--dev')
const shareLanEnabled = process.env.QUICKFORGE_SHARE_LAN !== '0'
const host = process.env.QUICKFORGE_HOST || '0.0.0.0'
if (!['127.0.0.1', 'localhost'].includes(host) && process.env.QUICKFORGE_ALLOW_REMOTE !== '1' && !shareLanEnabled) {
  throw new Error('Remote binding is disabled by default. Set QUICKFORGE_ALLOW_REMOTE=1 or keep QUICKFORGE_SHARE_LAN enabled to allow it.')
}
const port = Number(process.env.QUICKFORGE_PORT || (isDev ? 32176 : 5176))
const vitePort = Number(process.env.QUICKFORGE_VITE_PORT || 5176)
let shutdownPromise = null

installProcessErrorHandlers({ onFatalError: () => stopQuickForgeServer() })

setDefaultWorkspaceRoot(process.env.QUICKFORGE_WORKSPACE_DIR || path.join(dataDir, 'workspace'))

const { startVite, stopVite } = createViteController({ projectRoot, port, vitePort })
const { getRestartSupport, requestRestart, updateQuickForge } = createProcessSupervisors({
  projectRoot,
  serverScript,
  restartSupervisorScript,
  updateSupervisorScript,
  dataDir,
  logsDir,
  bootId,
  stopQuickForgeServer,
})
const httpAccess = createHttpAccessPolicy({ host, port, vitePort, shareLanEnabled })

async function getSystemStatus(requestContext = {}) {
  return buildSystemStatus({
    ...requestContext,
    isDev,
    bootId,
    startedAt,
    projectRoot,
    host,
    port,
    shareLanEnabled,
    getRestartSupport,
    getSqliteFields: () => ({ sqlite: getSqliteStorageSummary() }),
  })
}

const { handleHealthRoute, handleDiagnosticsRoute, handleSystemRoute } = createSystemRouteHandlers({
  projectRoot,
  host,
  port,
  vitePort,
  isDev,
  requestRestart,
  updateQuickForge,
  getSystemStatus,
  countActiveSockets: () => countActiveSockets(server),
  countGlobalStreams,
})

function closeHttpServer() {
  return new Promise((resolve) => {
    const forceTimer = setTimeout(() => {
      server.closeAllConnections?.()
      resolve()
    }, 1500)

    server.close(() => {
      clearTimeout(forceTimer)
      resolve()
    })
    server.closeIdleConnections?.()
  })
}

async function shutdownRuntime() {
  try {
    await stopRuntimeServices({ stopVite })
    await closeHttpServer()
  } finally {
    stopStorageServices()
    await closeSqliteStorage()
  }
}

// 幂等停止 QuickForge HTTP 服务与后台存储组件，供信号处理与嵌入式调用方复用。
export function stopQuickForgeServer() {
  if (!shutdownPromise) shutdownPromise = shutdownRuntime()
  return shutdownPromise
}

// 按优先级分发全部 HTTP API 路由，保持窄路径早于通配路由匹配。
async function handleApi(req, res, url, requestContext = {}) {
  const pathname = url.pathname
  const parts = pathname.split('/').filter(Boolean)

  if (pathname === '/api/shares' || pathname.startsWith('/api/shares/')) {
    await handleSharesApi(req, res, url, { ...requestContext, port })
    return
  }

  if (pathname.startsWith('/api/shared/')) {
    await handleSharedConversationApi(req, res, url, requestContext)
    return
  }

  if (pathname.startsWith('/api/session-assets/')) {
    await handleSessionAssetsApi(req, res, url)
    return
  }

  if (pathname.startsWith('/api/sessions/')) {
    await handleSessionViewApi(req, res, url)
    return
  }

  if (pathname === '/api/side-chat/stream' || pathname === '/api/side-chat/history') {
    await handleSideChatApi(req, res, url, requestContext)
    return
  }

  if (pathname === '/api/inspector-state') {
    await handleInspectorStateApi(req, res, url)
    return
  }

  if (pathname.startsWith('/api/lan-proxy/')) {
    await handleLanProxyApi(req, res, url, {
      isLocalRequest: requestContext.isLocalRequest === true,
    })
    return
  }

  if (pathname.startsWith('/api/lan-access/')) {
    await handleLanAccessApi(req, res, url, {
      port,
      isLocalRequest: requestContext.isLocalRequest === true,
    })
    return
  }

  if (req.method === 'GET' && pathname === '/api/health') {
    await handleHealthRoute(res, requestContext)
    return
  }

  if (req.method === 'GET' && pathname === '/api/diagnostics') {
    await handleDiagnosticsRoute(res, requestContext)
    return
  }

  if (req.method === 'GET' && pathname === '/api/project/commands') {
    await handleProjectApi(req, res, url, requestContext)
    return
  }

  if (req.method === 'GET' && pathname === '/api/instructions') {
    await handleInstructionsApi(req, res, url)
    return
  }

  if (pathname === '/api/memory') {
    await handleMemoryApi(req, res)
    return
  }

  if (pathname === '/api/dreaming' || pathname.startsWith('/api/dreaming/')) {
    await handleDreamingApi(req, res, url, { requestContext })
    return
  }

  if (pathname === '/api/working-memory' || pathname.startsWith('/api/working-memory/')) {
    await handleWorkingMemoryApi(req, res, { url, requestContext })
    return
  }

  if (pathname === '/api/agent-profiles' || pathname.startsWith('/api/agent-profiles/')) {
    await handleAgentProfilesApi(req, res, url, requestContext)
    return
  }

  if (
    pathname === '/api/models/catalog'
    || pathname === '/api/models/test-connection'
    || pathname === '/api/models/provider-discover'
  ) {
    await handleModelsApi(req, res, url, requestContext)
    return
  }

  if (pathname === '/api/skills' || pathname.startsWith('/api/skills/')) {
    await handleSkillsApi(req, res, url)
    return
  }

  if (pathname === '/api/mcp' || pathname.startsWith('/api/mcp/')) {
    await handleMcpApi(req, res, url)
    return
  }

  if (pathname === '/api/plugins' || pathname.startsWith('/api/plugins/')) {
    await handlePluginsApi(req, res, url, requestContext)
    return
  }

  if (pathname === '/api/project' || pathname.startsWith('/api/project/')) {
    await handleProjectApi(req, res, url, requestContext)
    return
  }

  if (pathname === '/api/workspace/children' || pathname === '/api/workspace/search' || pathname === '/api/workspace/mention-children' || pathname === '/api/workspace/file' || pathname === '/api/workspace/resolve-path' || pathname === '/api/workspace/open-external' || pathname === '/api/workspace/presentation-download' || pathname.startsWith('/api/workspace/preview/')) {
    await handleWorkspaceApi(req, res, url, requestContext)
    return
  }

  if (pathname.startsWith('/api/git/')) {
    await handleGitApi(req, res, url, requestContext)
    return
  }

  if (pathname === '/api/filesystem' || pathname.startsWith('/api/filesystem/')) {
    await handleFilesystemApi(req, res, url, requestContext)
    return
  }

  if (req.method === 'GET' && pathname === '/api/tools') {
    await handleGetTools(req, res)
    return
  }

  if (pathname.startsWith('/api/tools/') || (parts[0] === 'api' && parts[1] === 'projects' && parts[3] === 'tools')) {
    await handleToolApi(req, res, url)
    return
  }

  if (parts[0] === 'api' && parts[1] === 'agents') {
    await handleAgentApi(req, res, url, requestContext)
    return
  }

  if (pathname === '/api/scheduled-tasks' || pathname.startsWith('/api/scheduled-tasks/')) {
    await handleScheduledTasksApi(req, res, url, requestContext)
    return
  }

  if (pathname === '/api/bots' || pathname.startsWith('/api/bots/')) {
    await handleBotsApi(req, res, url, requestContext)
    return
  }

  if (pathname === '/api/backup/export' || pathname === '/api/backup/import' || pathname === '/api/backup/inspect' || pathname === '/api/backup/inspect-file') {
    await handleBackupApi(req, res, url, requestContext)
    return
  }

  if (pathname === '/api/system/restart' || pathname === '/api/system/network' || pathname === '/api/system/network-proxy' || pathname === '/api/system/network-proxy/refresh' || pathname === '/api/system/terminal-shell' || pathname === '/api/system/about' || pathname === '/api/system/update/check' || pathname === '/api/system/update' || pathname === '/api/system/pasted-file-paths') {
    await handleSystemRoute(req, res, url, requestContext)
    return
  }

  if (pathname === '/api/terminal/capabilities' || pathname === '/api/terminal/sessions' || pathname.startsWith('/api/terminal/sessions/')) {
    await handleTerminalApi(req, res, url, {
      isLocalRequest: requestContext.isLocalRequest === true,
    })
    return
  }

  if (pathname === '/api/browser' || pathname.startsWith('/api/browser/')) {
    await handleBrowserApi(req, res, url)
    return
  }

  if (pathname === '/api/hooks' || pathname.startsWith('/api/hooks/')) {
    await handleHooksApi(req, res, url, requestContext)
    return
  }

  if (pathname === '/api/ssh' || pathname.startsWith('/api/ssh/')) {
    await handleSshApi(req, res, url, requestContext)
    return
  }

  if (parts[0] === 'api' && parts[1] === 'storage') {
    await handleStorageApi(req, res, url, requestContext)
    return
  }

  const error = new Error('Not found')
  error.statusCode = 404
  throw error
}

const server = createServer(async (req, res) => {
  const reqId = randomUUID().slice(0, 8)
  const reqLogger = logger.child({ reqId })
  const requestStartedAt = Date.now()
  const diagHandle = beginHttpRequest({ method: req.method, path: req.url })
  res.on('finish', () => {
    const durationMs = Date.now() - requestStartedAt
    reqLogger.info(`${req.method} ${req.url} ${res.statusCode}`, { method: req.method, url: req.url, status: res.statusCode, durationMs })
    endHttpRequest(diagHandle, { status: res.statusCode, streaming: isStreamingResponse(res) })
  })
  res.on('close', () => {
    endHttpRequest(diagHandle, { status: res.statusCode, streaming: isStreamingResponse(res), aborted: !res.writableEnded })
  })

  const remoteAddress = req.socket.remoteAddress
  if (!httpAccess.isAllowedRequestHost(req)) {
    res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: 'Forbidden host' }))
    return
  }

  if (httpAccess.applyCorsAndPreflight(req, res)) return

  try {
    const url = parseRequestUrl(req.url, req.headers.host || `${host}:${port}`)
    const { isRemoteRequest, remoteAuthorized, blocked } = await httpAccess.authorizeRequest(req, res, url, remoteAddress)
    if (blocked) return

    if (url.pathname.startsWith('/api/')) {
      const gate = resolveMaintenanceGate(req.method, url.pathname)
      if (gate) {
        res.writeHead(gate.status, {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'retry-after': '5',
        })
        res.end(JSON.stringify({ ok: false, maintenance: true, state: gate.state }))
        return
      }
      await handleApi(req, res, url, {
        isLocalRequest: !isRemoteRequest,
        remoteAddress,
        remoteAuthorized,
      })
      return
    }

    await httpAccess.handleNonApiRequest(req, res, url, { isRemoteRequest, remoteAuthorized, isDev })
  } catch (error) {
    if (requestErrorLogLevel(error) === 'error') {
      reqLogger.error(error.message || 'Request error', { stack: error.stack })
    } else {
      reqLogger.warn(error.message || 'Request error', { status: error.statusCode, code: error.errorCode || error.code })
    }
    sendError(res, error)
  }
})

server.on('upgrade', httpAccess.handleUpgrade)

try {
  await ensureStorage()
  await runMemoryMigrations()
  await initializeSqliteStorage({ dataDir })
} catch (error) {
  logger.error('QuickForge startup failed', { errorName: error?.name || 'Error', errorMessage: error?.message, stack: error?.stack })
  flushLogger()
  setStartupState(STARTUP_STATES.FAILED, withStartupRecoveryGuidance(error?.message))
}

async function runStartupInitialization() {
  await runCoreStorageServicesBootstrap()
  await timedStartupStep('reset-stale-task-statuses', () => resetStaleTaskStatuses())
  await timedStartupStep('session-index', () => initializeSessionIndex())
  await timedStartupStep('active-project', () => initializeActiveProject())
  setActiveWorkspaceRootForFilesystem(getWorkspaceRoot())
  startScheduledTaskRunner()
  await startAuxiliaryServices()
}

if (getStartupState() !== STARTUP_STATES.FAILED) {
  void runStartupInitialization().then(() => {
    setStartupState(STARTUP_STATES.READY)
    logger.info('QuickForge startup initialization complete.')
  }).catch((error) => {
    logger.error('QuickForge startup failed', { errorName: error?.name || 'Error', errorMessage: error?.message, stack: error?.stack })
    flushLogger()
    setStartupState(STARTUP_STATES.FAILED, withStartupRecoveryGuidance(error?.message))
  })
}

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    logger.error(`Port ${port} is already in use. QuickForge could not start.`)
    logger.error('Hint: stop the running instance with "quickforge stop" or "quickforge restart", or use a different port with QUICKFORGE_PORT=<port>.')
  } else {
    logger.error(`QuickForge failed to listen on ${host}:${port}: ${error.message}`)
  }
  flushLogger()
  process.exit(1)
})

server.listen(port, host, () => {
  const address = server.address()
  const boundPort = typeof address === 'object' && address ? address.port : port
  setRuntimeInfo({ host, port: boundPort })
  void getPackageInfo(projectRoot)
    .then((pkg) => initializeLanPairingService({ port: boundPort, version: pkg?.version ? `v${pkg.version}` : '' }))
    .catch(() => initializeLanPairingService({ port: boundPort }))
  configureBrowserHost({ blockedPorts: isDev ? [boundPort, vitePort] : [boundPort] })
  logger.info(`QuickForge local API: http://${host}:${boundPort}`)
  if (shareLanEnabled) {
    const lanUrls = getLanUrls(boundPort)
    logger.info(`QuickForge LAN sharing is enabled. Share pages are available at: ${lanUrls.length ? lanUrls.join(', ') : `http://<your-lan-ip>:${boundPort}`}`)
    logger.info('Remote non-share API routes are restricted while QUICKFORGE_SHARE_LAN=1.')
  }
  logger.info(`QuickForge data dir: ${dataDir}`)
  logger.info(`QuickForge project: ${getWorkspaceRoot()}`)

  refreshMcpConnections().catch((error) => {
    logger.warn(`MCP connection warmup failed: ${error?.message || error}`)
  })

  if (isDev) {
    startVite()
    setTimeout(() => openBrowser(`http://localhost:${vitePort}`), 1000)
  } else if (shareLanEnabled) {
    openBrowser(`http://localhost:${boundPort}`)
  } else {
    openBrowser(`http://localhost:${boundPort}`)
  }
})

async function gracefulShutdown(signal) {
  logger.info(`Received ${signal}, shutting down gracefully...`)
  await stopQuickForgeServer()
  flushLogger()
  process.exit(0)
}

function handleShutdownSignal(signal) {
  void gracefulShutdown(signal).catch((error) => {
    logger.error('Graceful shutdown failed:', error)
    flushLogger()
    process.exit(1)
  })
}

process.on('SIGINT', handleShutdownSignal)
process.on('SIGTERM', handleShutdownSignal)
