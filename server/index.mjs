#!/usr/bin/env node
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { sendJson, sendError, requestErrorLogLevel } from './utils/response.mjs'
import { openBrowser } from './utils/platform.mjs'
import { ensureStorage, dataDir, configDir, storageDir, cacheDir, logsDir, migrateMemoryLayout, getMemoryLayoutMigration, createPhysicalSessionStateFsAdapter } from './storage.mjs'
import { migrateNotesSettingsKey } from './working-memory.mjs'
import { initializeSessionStateService, stopSessionStateService } from './session-state-service.mjs'
import { importSessionStateFromJson } from './session-state-import.mjs'
import { initializeShareService, stopShareService } from './share-service.mjs'
import { initializeLanAccessService, stopLanAccessService } from './lan-access-service.mjs'
import { recoverSessionStateRestorePlan } from './session-state-backup.mjs'
import { recoverShareRestorePlan } from './share-backup.mjs'
import { recoverLanAccessRestorePlan } from './lan-access-backup.mjs'
import { getNetworkProxyConfig, initializeNetworkProxy, refreshSystemProxy, updateNetworkProxyConfig } from './network-proxy.mjs'
import { setDefaultWorkspaceRoot, initializeActiveProject, readProjectConfig, getActiveProject, readTerminalShellSetting, updateTerminalShellSetting, readTerminalShellConfig, updateTerminalShellConfig } from './project-config.mjs'
import { getWorkspaceRoot } from './utils/workspace.mjs'
import { setRuntimeInfo } from './runtime-info.mjs'
import { handleStorageApi } from './routes/storage.mjs'
import { handleProjectApi } from './routes/project.mjs'
import { handleFilesystemApi, setActiveWorkspaceRootForFilesystem } from './routes/filesystem.mjs'
import { handleToolApi, handleGetTools } from './routes/tools.mjs'
import { handleInstructionsApi } from './routes/instructions.mjs'
import { handleMemoryApi } from './routes/memory.mjs'
import { handleDreamingApi } from './routes/dreaming.mjs'
import { startDreamingRunner, stopDreamingRunner } from './dreaming/runner.mjs'
import { handleWorkingMemoryApi } from './routes/working-memory.mjs'
import { handleSkillsApi } from './routes/skills.mjs'
import { ensureDefaultGlobalSkills } from './skills.mjs'
import { handleAgentApi } from './routes/agent.mjs'
import { handleAgentProfilesApi } from './routes/agent-profiles.mjs'
import { handleScheduledTasksApi } from './routes/scheduled-tasks.mjs'
import { recoverStaleScheduledTaskRuns, startScheduledTaskRunner, stopScheduledTaskRunner } from './scheduled-task-runner.mjs'
import { handleBotsApi } from './routes/bots.mjs'
import { startBotRunner, stopBotRunner } from './bot-runner.mjs'
import { startAutoArchiveRunner, stopAutoArchiveRunner } from './auto-archive.mjs'
import { startHookEngine, stopHookEngine } from './hooks/hook-engine.mjs'
import { handleBackupApi } from './routes/backup.mjs'
import { handleSystemApi } from './routes/system.mjs'
import { handleSharesApi } from './routes/shares.mjs'
import { handleSharedConversationApi } from './routes/shared-conversation.mjs'
import { handleSessionAssetsApi } from './routes/session-assets.mjs'
import { handleSessionViewApi } from './routes/session-view.mjs'
import { handleLanAccessApi, renderLanUnlockPage } from './routes/lan-access.mjs'
import { handleMcpApi } from './routes/mcp.mjs'
import { handlePluginsApi } from './routes/plugins.mjs'
import { handleHooksApi } from './routes/hooks.mjs'
import { handleWorkspaceApi, handleGitApi } from './routes/workspace.mjs'
import { handleTerminalApi, handleTerminalUpgrade } from './routes/terminal.mjs'
import { handleModelsApi } from './routes/models.mjs'
import { handleSideChatApi } from './routes/side-chat.mjs'
import { serveStatic } from './routes/static.mjs'
import { logger, flushLogger } from './utils/logger.mjs'
import { beginHttpRequest, endHttpRequest, getRuntimeDiagnosticsSnapshot, startRuntimeDiagnostics, stopRuntimeDiagnostics } from './runtime-diagnostics.mjs'
import { agentEvents } from './agent-session-events.mjs'
import { installProcessErrorHandlers } from './utils/process-error-guards.mjs'
import { getPackageInfo, checkForUpdates, getUpdateCheckState } from './utils/package-update.mjs'
import { installAiHttpLogger } from './ai-http-logger.mjs'
import { isLoopbackAddress, getLanUrls } from './utils/network.mjs'
import { parseCookies } from './share-store.mjs'
import { lanAccessCookieName, verifyLanAccessToken } from './lan-access-store.mjs'
import { shutdown as shutdownAgentManager, resetStaleTaskStatuses } from './agent-manager.mjs'
import { refreshMcpConnections, shutdownMcpConnections } from './mcp/registry.mjs'
import { shutdownTerminalSessions } from './terminal/terminal-manager.mjs'
import { closeSqliteStorage, getSqliteStorage, getSqliteStorageSummary, initializeSqliteStorage } from './sqlite/database.mjs'
import { recoverScheduledRunsRestorePlan } from './scheduled-runs-backup.mjs'
import { getSessionIndexDiagnostics, initializeSessionIndex } from './session-index-service.mjs'
import { createNodeProcessEnv } from './utils/process-env.mjs'
import { redactHostPathsForRemote } from './health-redaction.mjs'
import { isAuthenticatedAppClient } from './access-policy.mjs'
import { STARTUP_STATES, getStartupError, getStartupState, resolveMaintenanceGate, setStartupState, withStartupRecoveryGuidance } from './startup-state.mjs'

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
let restartInProgress = false
let updateInProgress = false
let shutdownPromise = null

// Register process-level error guards as early as possible so a crash during
// module top-level evaluation or the awaited startup phase is still logged
// before exit (this server runs detached with stdio ignored). stopQuickForgeServer
// is a hoisted function declaration and shutdownRuntime is defensive about
// services that never started (closeHttpServer is safe on a server that never
// listened), so an early fatal error during startup is handled cleanly.
installProcessErrorHandlers({ onFatalError: () => stopQuickForgeServer() })

setDefaultWorkspaceRoot(process.env.QUICKFORGE_WORKSPACE_DIR || path.join(dataDir, 'workspace'))

function getRestartSupport() {
  return { supported: true, reason: null }
}

async function getSystemStatus({ isLocalRequest = true, remoteAuthorized = false } = {}) {
  const config = await readProjectConfig()
  const restartSupport = getRestartSupport()
  const packageInfo = await getPackageInfo(projectRoot)
  const restartAllowed = isAuthenticatedAppClient({ isLocalRequest, remoteAuthorized })
  const restartSupported = restartAllowed && restartSupport.supported
  const status = {
    ok: true,
    mode: isDev ? 'development' : 'production',
    pid: process.pid,
    bootId,
    startedAt,
    version: packageInfo.version,
    package: packageInfo,
    isLocalRequest,
    capabilities: {
      restart: restartSupported,
      openLocalApps: isLocalRequest,
      terminal: isLocalRequest,
    },
    restartSupported,
    restartUnsupportedReason: restartAllowed ? restartSupport.reason : 'Restart requires an authenticated client',
    dataDir,
    configDir,
    storageDir,
    cacheDir,
    logsDir,
    sqlite: getSqliteStorageSummary(),
    sessionIndex: getSessionIndexDiagnostics(),
    workspaceRoot: getWorkspaceRoot(),
    host,
    port,
    shareLanEnabled,
    lanUrls: getLanUrls(port),
    project: getActiveProject(config),
  }
  // `/api/health` 在局域网免密路径里（`isLanAccessBootstrapPath`），本机绝对路径不能跟着出门；
  // 判据、实测与消费面核查见 `server/health-redaction.mjs` 头注释。
  return redactHostPathsForRemote(status)
}

function spawnRestartSupervisor() {
  return new Promise((resolve, reject) => {
    // projectRoot lives inside app.asar in packaged desktop builds, so it cannot
    // be used as a child process cwd (spawn fails with ENOENT). Pass the real
    // working directory of this process instead.
    const childCwd = process.cwd()
    const child = spawn(process.execPath, [
      restartSupervisorScript,
      String(process.pid),
      serverScript,
      childCwd,
      ...process.argv.slice(2),
    ], {
      cwd: childCwd,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      shell: false,
      env: createNodeProcessEnv(process.env, {
        QUICKFORGE_NO_OPEN: '1',
      }),
    })

    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve(child.pid)
    })
  })
}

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
    stopScheduledTaskRunner()
    stopBotRunner()
    stopAutoArchiveRunner()
    stopDreamingRunner()
    stopHookEngine()
    stopRuntimeDiagnostics()
    stopVite()
    await shutdownAgentManager()
    await shutdownMcpConnections()
    shutdownTerminalSessions()
    await closeHttpServer()
  } finally {
    stopSessionStateService()
    stopShareService()
    stopLanAccessService()
    await closeSqliteStorage()
  }
}

export function stopQuickForgeServer() {
  if (!shutdownPromise) shutdownPromise = shutdownRuntime()
  return shutdownPromise
}

async function performRestart() {
  logger.info('Restart requested from settings UI.')
  const supervisorPid = await spawnRestartSupervisor()
  logger.info(`Restart supervisor started (PID ${supervisorPid}).`)

  await stopQuickForgeServer()
  process.exit(0)
}

async function requestRestart() {
  if (restartInProgress) {
    const error = new Error('Restart already in progress')
    error.statusCode = 423
    throw error
  }

  const restartSupport = getRestartSupport()
  if (!restartSupport.supported) {
    const error = new Error(restartSupport.reason || 'Restart is not supported')
    error.statusCode = 409
    throw error
  }

  restartInProgress = true
  setTimeout(() => {
    void performRestart().catch((error) => {
      logger.error('Failed to restart QuickForge:', error)
      restartInProgress = false
    })
  }, 100)

  return { ok: true, restarting: true, bootId }
}

function updateLogFile() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').replace('Z', '')
  return path.join(logsDir, `update-${stamp}.log`)
}

function spawnUpdateSupervisor(update) {
  const logFile = updateLogFile()
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      updateSupervisorScript,
      String(process.pid),
      update.name,
      update.latestVersion,
      serverScript,
      process.cwd(),
      logFile,
      ...process.argv.slice(2),
    ], {
      cwd: dataDir,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      shell: false,
      env: createNodeProcessEnv(process.env, {
        QUICKFORGE_NO_OPEN: '1',
      }),
    })

    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve({ pid: child.pid, logFile })
    })
  })
}

async function shutdownForUpdate() {
  logger.info('Shutting down QuickForge for external updater.')
  await stopQuickForgeServer()
  flushLogger()
  process.exit(0)
}

async function updateQuickForge() {
  if (updateInProgress) {
    const error = new Error('Update already in progress')
    error.statusCode = 423
    throw error
  }

  updateInProgress = true
  try {
    const update = await checkForUpdates(projectRoot)
    if (!update.updateAvailable) {
      updateInProgress = false
      return { ...update, ok: true, updated: false }
    }

    logger.info(`Starting external QuickForge updater from ${update.currentVersion} to ${update.latestVersion}.`)
    const supervisor = await spawnUpdateSupervisor(update)
    logger.info(`Update supervisor started (PID ${supervisor.pid}). Log: ${supervisor.logFile}`)

    setTimeout(() => {
      void shutdownForUpdate().catch((error) => {
        logger.error('Failed to shut down for QuickForge update:', error)
        updateInProgress = false
      })
    }, 100)

    return {
      ...update,
      ok: true,
      updated: false,
      updateStarted: true,
      restarting: true,
      updaterPid: supervisor.pid,
      logFile: supervisor.logFile,
      bootId,
    }
  } catch (error) {
    updateInProgress = false
    throw error
  }
}

// --- Route dispatching ---
async function handleApi(req, res, url, requestContext = {}) {
  const pathname = url.pathname
  const parts = pathname.split('/').filter(Boolean)

  // Conversation share routes (management + public LAN access)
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

  // Read-only session view: never restores an agent runtime (see the route).
  if (pathname.startsWith('/api/sessions/')) {
    await handleSessionViewApi(req, res, url)
    return
  }

  if (pathname === '/api/side-chat/stream') {
    await handleSideChatApi(req, res, url, requestContext)
    return
  }

  if (pathname.startsWith('/api/lan-access/')) {
    await handleLanAccessApi(req, res, url, {
      port,
      isLocalRequest: requestContext.isLocalRequest === true,
    })
    return
  }

  // Health check
  if (req.method === 'GET' && pathname === '/api/health') {
    const startupState = getStartupState()
    if (startupState === STARTUP_STATES.FAILED) {
      // Startup failed but the process stays alive: waitForQuickForge keeps
      // polling (payload.ok is false) until its timeout, preserving the
      // "startup failed" semantics for CLI/Desktop.
      sendJson(res, 200, { ok: false, startupError: getStartupError() })
      return
    }
    if (startupState === STARTUP_STATES.STARTING) {
      // Startup chain still running: keep the existing fields (pid, sqlite
      // summary, ...) so clients can bind early, plus maintenance:true for the
      // UI. Fall back to the minimal shape if the full status is not readable.
      try {
        sendJson(res, 200, { maintenance: true, ...(await getSystemStatus(requestContext)) })
        return
      } catch {
        sendJson(res, 200, { ok: true, maintenance: true })
        return
      }
    }
    sendJson(res, 200, await getSystemStatus(requestContext))
    return
  }

  // Runtime diagnostics (local-only)
  if (req.method === 'GET' && pathname === '/api/diagnostics') {
    if (requestContext.isLocalRequest !== true) {
      const error = new Error('Diagnostics are only available to local clients')
      error.statusCode = 403
      throw error
    }
    const snapshot = await getRuntimeDiagnosticsSnapshot({ sockets: await countActiveSockets() })
    sendJson(res, 200, { ...snapshot, sse: { globalStreams: countGlobalStreams() } })
    return
  }

  if (req.method === 'GET' && pathname === '/api/project/commands') {
    await handleProjectApi(req, res, url, requestContext)
    return
  }

  // Instructions
  if (req.method === 'GET' && pathname === '/api/instructions') {
    await handleInstructionsApi(req, res, url)
    return
  }

  // Global user memory
  if (pathname === '/api/memory') {
    await handleMemoryApi(req, res)
    return
  }

  // Dreaming long-term memory (background consolidation + experience store)
  if (pathname === '/api/dreaming' || pathname.startsWith('/api/dreaming/')) {
    await handleDreamingApi(req, res, url)
    return
  }

  // Working memory (beta)
  if (pathname === '/api/working-memory' || pathname.startsWith('/api/working-memory/')) {
    await handleWorkingMemoryApi(req, res, { url })
    return
  }

  // Agent profiles
  if (pathname === '/api/agent-profiles' || pathname.startsWith('/api/agent-profiles/')) {
    await handleAgentProfilesApi(req, res, url, requestContext)
    return
  }

  // Custom model management (model connection test, provider-level model discovery)
  if (
    pathname === '/api/models/catalog' ||
    pathname === '/api/models/test-connection' ||
    pathname === '/api/models/provider-discover'
  ) {
    await handleModelsApi(req, res, url, requestContext)
    return
  }

  // Skills
  if (pathname === '/api/skills' || pathname.startsWith('/api/skills/')) {
    await handleSkillsApi(req, res, url)
    return
  }

  // MCP servers
  if (pathname === '/api/mcp' || pathname.startsWith('/api/mcp/')) {
    await handleMcpApi(req, res, url)
    return
  }

  // Plugins
  if (pathname === '/api/plugins' || pathname.startsWith('/api/plugins/')) {
    await handlePluginsApi(req, res, url, requestContext)
    return
  }

  // Project routes
  if (pathname === '/api/project' || pathname.startsWith('/api/project/')) {
    await handleProjectApi(req, res, url, requestContext)
    return
  }

  // Project workspace inspector routes
  if (pathname === '/api/workspace/children' || pathname === '/api/workspace/search' || pathname === '/api/workspace/mention-children' || pathname === '/api/workspace/file' || pathname === '/api/workspace/resolve-path' || pathname === '/api/workspace/open-external' || pathname === '/api/workspace/presentation-download' || pathname.startsWith('/api/workspace/preview/')) {
    await handleWorkspaceApi(req, res, url, requestContext)
    return
  }

  if (pathname.startsWith('/api/git/')) {
    await handleGitApi(req, res, url, requestContext)
    return
  }

  // Filesystem routes
  if (pathname === '/api/filesystem' || pathname.startsWith('/api/filesystem/')) {
    await handleFilesystemApi(req, res, url)
    return
  }

  // Tool definitions (canonical)
  if (req.method === 'GET' && pathname === '/api/tools') {
    await handleGetTools(req, res)
    return
  }

  // Tool routes
  if (pathname.startsWith('/api/tools/') || (parts[0] === 'api' && parts[1] === 'projects' && parts[3] === 'tools')) {
    await handleToolApi(req, res, url)
    return
  }

  // Agent routes
  if (parts[0] === 'api' && parts[1] === 'agents') {
    await handleAgentApi(req, res, url, requestContext)
    return
  }

  // Scheduled task routes
  if (pathname === '/api/scheduled-tasks' || pathname.startsWith('/api/scheduled-tasks/')) {
    await handleScheduledTasksApi(req, res, url, requestContext)
    return
  }

  // Bot routes（一个 bot = 一条记录 + 独占目录 + 一条持久会话）
  if (pathname === '/api/bots' || pathname.startsWith('/api/bots/')) {
    await handleBotsApi(req, res, url, requestContext)
    return
  }

  // Backup / import-export routes
  if (pathname === '/api/backup/export' || pathname === '/api/backup/import' || pathname === '/api/backup/inspect' || pathname === '/api/backup/inspect-file') {
    await handleBackupApi(req, res, url, requestContext)
    return
  }

  // System routes
  if (pathname === '/api/system/restart' || pathname === '/api/system/network' || pathname === '/api/system/network-proxy' || pathname === '/api/system/network-proxy/refresh' || pathname === '/api/system/terminal-shell' || pathname === '/api/system/about' || pathname === '/api/system/update/check' || pathname === '/api/system/update' || pathname === '/api/system/pasted-file-paths') {
    await handleSystemApi(req, res, url, {
      requestRestart,
      getPackageInfo: () => getPackageInfo(projectRoot),
      getUpdateCheckState: (force) => getUpdateCheckState(projectRoot, { force }),
      updateQuickForge,
      isLocalRequest: requestContext.isLocalRequest === true,
      remoteAuthorized: requestContext.remoteAuthorized === true,
      getTerminalShellSetting: readTerminalShellSetting,
      updateTerminalShellSetting,
      getTerminalShellConfig: readTerminalShellConfig,
      updateTerminalShellConfig,
      getNetworkProxyConfig,
      updateNetworkProxyConfig,
      refreshSystemProxy,
      host,
      port,
      vitePort: isDev ? vitePort : undefined,
      remoteEnabled: host !== '127.0.0.1' && host !== 'localhost',
    })
    return
  }

  // Terminal routes (local-only; real shell access)
  if (pathname === '/api/terminal/capabilities' || pathname === '/api/terminal/sessions' || pathname.startsWith('/api/terminal/sessions/')) {
    await handleTerminalApi(req, res, url, {
      isLocalRequest: requestContext.isLocalRequest === true,
    })
    return
  }

  // Hooks routes
  if (pathname === '/api/hooks' || pathname.startsWith('/api/hooks/')) {
    await handleHooksApi(req, res, url, requestContext)
    return
  }

  // Storage routes (catch-all)
  if (parts[0] === 'api' && parts[1] === 'storage') {
    await handleStorageApi(req, res, url, requestContext)
    return
  }

  const error = new Error('Not found')
  error.statusCode = 404
  throw error
}

// --- Vite dev server ---
let viteChild = null

function startVite() {
  const viteCli = path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js')
  viteChild = spawn(process.execPath, [viteCli, '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'], {
    cwd: projectRoot,
    stdio: 'inherit',
    shell: false,
    env: { ...process.env, QUICKFORGE_SERVER_PORT: String(port) },
  })
  viteChild.on('error', (error) => {
    logger.error('Failed to start Vite dev server:', error)
    process.exitCode = 1
  })
  viteChild.on('exit', (code) => {
    if (code && code !== 0) process.exitCode = code
  })
}

function stopVite() {
  if (viteChild) {
    viteChild.kill('SIGTERM')
    viteChild = null
  }
}

function isAllowedCorsOrigin(origin) {
  try {
    const parsed = new URL(origin)
    if (!['http:', 'https:'].includes(parsed.protocol)) return false
    if (!['localhost', '127.0.0.1'].includes(parsed.hostname)) return false
    const originPort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80')
    return originPort === String(port) || originPort === String(vitePort)
  } catch {
    return false
  }
}

function parseHostHeader(value) {
  if (!value) return null
  try {
    const parsed = new URL(`http://${value}`)
    return { hostname: parsed.hostname, port: parsed.port }
  } catch {
    return null
  }
}

function isAllowedHostHeader(value) {
  const parsed = parseHostHeader(value)
  if (!parsed) return false
  const allowedHosts = new Set(['localhost', '127.0.0.1', host])
  if (process.env.QUICKFORGE_ALLOW_REMOTE === '1' || shareLanEnabled) {
    allowedHosts.add('0.0.0.0')
    allowedHosts.add(parsed.hostname)
  }
  const expectedPort = String(port)
  const hostPort = parsed.port || '80'
  return allowedHosts.has(parsed.hostname) && hostPort === expectedPort
}

function isAllowedRequestHost(req) {
  return isAllowedHostHeader(req.headers.host)
}

function isLanAccessBootstrapPath(pathname) {
  return pathname === '/api/health'
    || pathname === '/api/lan-access/status'
    || pathname === '/api/lan-access/unlock'
}

function isStaticAssetPath(pathname) {
  return pathname.startsWith('/assets/')
    || pathname.startsWith('/downloads/')
    || pathname === '/favicon.svg'
    || pathname === '/vite.svg'
    || pathname === '/manifest.webmanifest'
}

function isSharePath(pathname) {
  return pathname.startsWith('/share/')
    || pathname.startsWith('/api/shared/')
}

async function isAuthorizedRemoteRequest(req) {
  const token = parseCookies(req.headers.cookie).get(lanAccessCookieName())
  return verifyLanAccessToken(token)
}

function sendLanAuthRequired(res) {
  res.writeHead(401, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify({ error: 'LAN authentication required' }))
}

// Active TCP connections held by the HTTP server (null when unsupported).
function countActiveSockets() {
  if (typeof server.getConnections !== 'function') return null
  return new Promise((resolve) => {
    server.getConnections((error, count) => {
      if (error) resolve(null)
      else resolve(count)
    })
  })
}

// Global SSE listeners (null when the event bus is unavailable).
function countGlobalStreams() {
  try { return agentEvents.listenerCount('agent_event') } catch { return null }
}

// SSE / NDJSON responses stay open by design; exclude them from slow-request stats.
function isStreamingResponse(res) {
  try {
    const contentType = res.getHeader('content-type')
    if (!contentType) return false
    const value = String(contentType).toLowerCase()
    return value.includes('text/event-stream') || value.includes('application/x-ndjson')
  } catch {
    return false
  }
}

// --- Bootstrap ---
const server = createServer(async (req, res) => {
  const reqId = randomUUID().slice(0, 8)
  const reqLogger = logger.child({ reqId })
  const startedAt = Date.now()
  const diagHandle = beginHttpRequest({ method: req.method, path: req.url })
  res.on('finish', () => {
    const durationMs = Date.now() - startedAt
    reqLogger.info(`${req.method} ${req.url} ${res.statusCode}`, { method: req.method, url: req.url, status: res.statusCode, durationMs })
    endHttpRequest(diagHandle, { status: res.statusCode, streaming: isStreamingResponse(res) })
  })
  res.on('close', () => {
    endHttpRequest(diagHandle, { status: res.statusCode, streaming: isStreamingResponse(res), aborted: !res.writableEnded })
  })

  const remoteAddress = req.socket.remoteAddress
  if (!isAllowedRequestHost(req)) {
    res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: 'Forbidden host' }))
    return
  }

  // Allow direct browser connections to the API server (e.g. SSE from dev mode
  // where the Vite proxy on :5176 would otherwise consume HTTP/1.1 connections).
  const origin = req.headers.origin
  if (origin && isAllowedCorsOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'content-type, x-quickforge-action')
    res.setHeader('Access-Control-Max-Age', '86400')
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(origin && !isAllowedCorsOrigin(origin) ? 403 : 204)
    res.end()
    return
  }
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || `${host}:${port}`}`)
    const isRemoteRequest = !isLoopbackAddress(remoteAddress)
    const remoteAuthorized = isRemoteRequest ? await isAuthorizedRemoteRequest(req) : true

    if (isRemoteRequest && !remoteAuthorized && !isLanAccessBootstrapPath(url.pathname) && !isSharePath(url.pathname) && !isStaticAssetPath(url.pathname)) {
      if (url.pathname.startsWith('/api/')) {
        sendLanAuthRequired(res)
      } else {
        renderLanUnlockPage(res)
      }
      return
    }

    if (
      url.pathname.startsWith('/api/') &&
      isRemoteRequest &&
      !remoteAuthorized &&
      !(url.pathname.startsWith('/api/shared/') || url.pathname === '/api/health' || url.pathname.startsWith('/api/lan-access/'))
    ) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'Remote API access is limited to shared conversation endpoints.' }))
      return
    }

    if (url.pathname.startsWith('/api/')) {
      // Startup maintenance gate: while the background startup chain runs (or
      // failed), refuse every business API except the whitelisted readiness
      // endpoints. Non-/api paths (static assets, /share/) stay ungated so the
      // frontend can load and show migration progress.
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

    if (url.pathname.startsWith('/share/')) {
      await serveStatic(req, res, url)
      return
    }

    if (isStaticAssetPath(url.pathname)) {
      await serveStatic(req, res, url)
      return
    }

    if (isRemoteRequest && !remoteAuthorized) {
      res.writeHead(403, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'Remote access is limited to shared conversation links.' }))
      return
    }

    if (isDev) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(`QuickForge local API server is running. Open the Vite app at http://127.0.0.1:${vitePort}`)
      return
    }

    await serveStatic(req, res, url)
  } catch (error) {
    // 4xx 走 WARN：客户端/协议错不该冒充「服务端出事了」——否则 ERROR 计数会被
    // 租约冲突、空 body 这类常态噪音占满，而我每跳第一眼看的就是这个数
    // （decisions §42）。5xx（含拿不到 statusCode 的异常）仍记 ERROR 并保留 stack。
    if (requestErrorLogLevel(error) === 'error') {
      reqLogger.error(error.message || 'Request error', { stack: error.stack })
    } else {
      reqLogger.warn(error.message || 'Request error', { status: error.statusCode, code: error.errorCode || error.code })
    }
    sendError(res, error)
  }
})

function writeAndDestroySocket(socket, statusLine) {
  socket.on('error', () => {})
  if (!socket.destroyed) {
    try { socket.write(`${statusLine}\r\n\r\n`) } catch { /* ignore */ }
  }
  socket.destroy()
}

server.on('upgrade', (req, socket, head) => {
  if (!isAllowedRequestHost(req)) {
    writeAndDestroySocket(socket, 'HTTP/1.1 403 Forbidden')
    return
  }

  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || `${host}:${port}`}`)
    if (url.pathname.startsWith('/api/terminal/sessions/')) {
      handleTerminalUpgrade(req, socket, head, url, {
        isLocalRequest: isLoopbackAddress(req.socket.remoteAddress),
      })
      return
    }
    writeAndDestroySocket(socket, 'HTTP/1.1 404 Not Found')
  } catch {
    writeAndDestroySocket(socket, 'HTTP/1.1 400 Bad Request')
  }
})

// --- Startup chain (listen early + gate while initializing) ---
// Storage + SQLite initialization stay in front of listen (the maintenance
// gate relies on the database). The remaining initialization chain runs in the
// background behind the gate while /api/health already answers and the
// frontend page is served, so the UI can show its startup splash.
//
// Fail-closed semantics changed from "abort the process" to "stay alive and
// refuse business APIs": on failure the startup state becomes 'failed',
// /api/health answers {ok:false, startupError} (waitForQuickForge keeps
// polling until its timeout, preserving the "startup failed" result) and
// every non-whitelisted /api/* route keeps answering 503 maintenance until
// the operator intervenes (fix data / restart).
try {
  await ensureStorage()
  // Memory lives under memory/; older installs are moved once, at startup only.
  // Deliberately not part of ensureStorage(): that helper always resolves the
  // real data dir, so tests injecting another one would migrate the live layout.
  await migrateMemoryLayout()
  if (await migrateNotesSettingsKey()) logger.warn('Notes settings moved to the notes-settings key')
  const memoryLayout = getMemoryLayoutMigration()
  if (memoryLayout) {
    logger.warn('Memory moved into memory/', {
      moved: memoryLayout.moved,
      conflicts: memoryLayout.conflicts,
      backupPath: memoryLayout.backupDir,
    })
  }
  await initializeSqliteStorage({ dataDir })
} catch (error) {
  logger.error('QuickForge startup failed', { errorName: error?.name || 'Error', errorMessage: error?.message, stack: error?.stack })
  flushLogger()
  setStartupState(STARTUP_STATES.FAILED, withStartupRecoveryGuidance(error?.message))
}

// Startup-chain step timing: logs any single initialization step that takes
// >= 500ms with its duration, so slow steps on real machines (AV scanning,
// large libraries, network calls) surface directly in server logs instead of
// hiding inside the listen→complete gap.
const STARTUP_STEP_SLOW_MS = 500
async function timedStartupStep(label, fn) {
  const start = Date.now()
  try {
    return await fn()
  } finally {
    const durationMs = Date.now() - start
    if (durationMs >= STARTUP_STEP_SLOW_MS) {
      logger.info('Startup step slow', { startupStep: label, durationMs })
    }
  }
}

async function runStartupInitialization() {
  await timedStartupStep('scheduled-runs-restore-plan', () => recoverScheduledRunsRestorePlan())
  await timedStartupStep('stale-scheduled-task-runs', () => recoverStaleScheduledTaskRuns())
  // Session state (storage v2): SQLite is authoritative by construction. The
  // only startup work is the one-shot JSON import — when the v2 store is empty
  // and legacy JSON session files exist, importSessionStateFromJson re-imports
  // them (idempotent, per-session transactions, WAL checkpoint at the end);
  // otherwise the store is ready as-is. The import runs inside the startup
  // window, so /api/* stays gated until it completes.
  await timedStartupStep('session-state-service', () => initializeSessionStateService())
  await timedStartupStep('session-state-import', async () => {
    const { createSessionStateRepository } = await import('./sqlite/session-state-repository.mjs')
    const repository = createSessionStateRepository(getSqliteStorage())
    if (repository.count() > 0) return
    const adapter = createPhysicalSessionStateFsAdapter()
    let hasJsonSessions = false
    for await (const bucket of adapter.listBuckets()) {
      for await (const sessionId of adapter.listSessionFiles(bucket)) {
        if (sessionId) {
          hasJsonSessions = true
          break
        }
      }
      if (hasJsonSessions) break
    }
    if (!hasJsonSessions) return
    logger.info('Session state JSON import starting (empty SQLite store, legacy files detected)', { domain: 'session-state' })
    const { imported, skipped } = await importSessionStateFromJson({ logger })
    logger.info('Session state JSON import finished', { domain: 'session-state', imported, skipped })
  })
  await timedStartupStep('session-state-restore-plan', () => recoverSessionStateRestorePlan())
  // Share / LAN access storage: SQLite is the single authoritative store.
  // Startup only initializes the service handles and recovers an interrupted
  // restore plan (roll-forward/rollback).
  await timedStartupStep('share-service', () => initializeShareService())
  await timedStartupStep('share-restore-plan', () => recoverShareRestorePlan())
  await timedStartupStep('lan-access-service', () => initializeLanAccessService())
  await timedStartupStep('lan-access-restore-plan', () => recoverLanAccessRestorePlan())
  await timedStartupStep('default-global-skills', () => ensureDefaultGlobalSkills())
  await timedStartupStep('network-proxy', () => initializeNetworkProxy())
  installAiHttpLogger()
  await timedStartupStep('reset-stale-task-statuses', () => resetStaleTaskStatuses())
  await timedStartupStep('session-index', () => initializeSessionIndex())
  await timedStartupStep('active-project', () => initializeActiveProject())
  setActiveWorkspaceRootForFilesystem(getWorkspaceRoot())
  startScheduledTaskRunner()
  startBotRunner()
  startAutoArchiveRunner()
  startDreamingRunner()
  await timedStartupStep('hook-engine', () => startHookEngine())
  startRuntimeDiagnostics()
}

if (getStartupState() !== STARTUP_STATES.FAILED) {
  // Fire-and-forget: never blocks listen; the promise always settles and the
  // handlers below flip the startup state for the gate and health endpoint.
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
  // Handle listen errors (most commonly EADDRINUSE). Without this, Node would
  // throw an uncaught exception and crash with only a raw stack trace in the log.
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
  // 让 run_command 子进程知道「本地 API 在哪」，见 server/runtime-info.mjs。
  setRuntimeInfo({ host, port: boundPort })
  logger.info(`QuickForge local API: http://${host}:${boundPort}`)
  if (shareLanEnabled) {
    const lanUrls = getLanUrls(boundPort)
    logger.info(`QuickForge LAN sharing is enabled. Share pages are available at: ${lanUrls.length ? lanUrls.join(', ') : `http://<your-lan-ip>:${boundPort}`}`)
    logger.info('Remote non-share API routes are restricted while QUICKFORGE_SHARE_LAN=1.')
  }
  logger.info(`QuickForge data dir: ${dataDir}`)
  logger.info(`QuickForge project: ${getWorkspaceRoot()}`)

  // MCP warmup: fire-and-forget so the first /restore or tool listing reuses
  // warm connections instead of paying MCP connect latency. No MCP config
  // makes the refresh a natural no-op; it never blocks startup.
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

// Graceful shutdown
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
