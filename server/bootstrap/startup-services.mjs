import { sendJson } from '../utils/response.mjs'
import {
  dataDir,
  configDir,
  storageDir,
  cacheDir,
  logsDir,
  migrateMemoryLayout,
  getMemoryLayoutMigration,
  createPhysicalSessionStateFsAdapter,
} from '../storage.mjs'
import { migrateNotesSettingsKey } from '../working-memory.mjs'
import { initializeSessionStateService, stopSessionStateService } from '../session-state-service.mjs'
import { importSessionStateFromJson } from '../session-state-import.mjs'
import { initializeShareService, stopShareService } from '../share-service.mjs'
import { initializeLanAccessService, stopLanAccessService } from '../lan-access-service.mjs'
import { initializeLanPairingService, stopLanPairingService } from '../lan-pairing-service.mjs'
import { recoverSessionStateRestorePlan } from '../session-state-backup.mjs'
import { recoverShareRestorePlan } from '../share-backup.mjs'
import { recoverLanAccessRestorePlan } from '../lan-access-backup.mjs'
import { getNetworkProxyConfig, initializeNetworkProxy, refreshSystemProxy, updateNetworkProxyConfig } from '../network-proxy.mjs'
import {
  readProjectConfig,
  getActiveProject,
  readTerminalShellSetting,
  updateTerminalShellSetting,
  readTerminalShellConfig,
  updateTerminalShellConfig,
} from '../project-config.mjs'
import { getWorkspaceRoot } from '../utils/workspace.mjs'
import { startDreamingRunner, stopDreamingRunner } from '../dreaming/runner.mjs'
import { ensureDefaultGlobalSkills } from '../skills.mjs'
import { recoverStaleScheduledTaskRuns, stopScheduledTaskRunner } from '../scheduled-task-runner.mjs'
import { startBotRunner, stopBotRunner } from '../bot-runner.mjs'
import { startAutoArchiveRunner, stopAutoArchiveRunner } from '../auto-archive.mjs'
import { startHookEngine, stopHookEngine } from '../hooks/hook-engine.mjs'
import { handleSystemApi } from '../routes/system.mjs'
import { logger } from '../utils/logger.mjs'
import { getRuntimeDiagnosticsSnapshot, startRuntimeDiagnostics, stopRuntimeDiagnostics } from '../runtime-diagnostics.mjs'
import { getPackageInfo, getUpdateCheckState } from '../utils/package-update.mjs'
import { installAiHttpLogger } from '../ai-http-logger.mjs'
import { readNextIntentsSettings } from '../next-intents/settings.mjs'
import { getLanUrls } from '../utils/network.mjs'
import { shutdown as shutdownAgentManager } from '../agent-manager.mjs'
import { shutdownMcpConnections } from '../mcp/registry.mjs'
import { shutdownPlugins } from '../plugins/registry.mjs'
import { shutdownTerminalSessions } from '../terminal/terminal-manager.mjs'
import { shutdownBrowserHost } from '../browser/index.mjs'
import { sshConnectionManager } from '../ssh/connection-manager.mjs'
import { getSqliteStorage } from '../sqlite/database.mjs'
import { recoverScheduledRunsRestorePlan } from '../scheduled-runs-backup.mjs'
import { getSessionIndexDiagnostics } from '../session-index-service.mjs'
import { redactHostPathsForRemote } from '../health-redaction.mjs'
import { isAuthenticatedAppClient } from '../access-policy.mjs'
import { STARTUP_STATES, getStartupError, getStartupState } from '../startup-state.mjs'

const STARTUP_STEP_SLOW_MS = 500

// 记录耗时超过阈值的启动阶段，便于定位慢启动。
export async function timedStartupStep(label, fn) {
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

// 执行记忆目录与笔记配置键的启动前迁移，并记录迁移摘要。
export async function runMemoryMigrations() {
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
}

async function importLegacySessionStateIfEmpty() {
  const { createSessionStateRepository } = await import('../sqlite/session-state-repository.mjs')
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
}

// 在会话索引建立前恢复事务计划、初始化存储服务、默认技能和网络代理。
export async function runCoreStorageServicesBootstrap() {
  await timedStartupStep('scheduled-runs-restore-plan', () => recoverScheduledRunsRestorePlan())
  await timedStartupStep('stale-scheduled-task-runs', () => recoverStaleScheduledTaskRuns())
  await timedStartupStep('session-state-service', () => initializeSessionStateService())
  await timedStartupStep('session-state-import', () => importLegacySessionStateIfEmpty())
  await timedStartupStep('session-state-restore-plan', () => recoverSessionStateRestorePlan())
  await timedStartupStep('share-service', () => initializeShareService())
  await timedStartupStep('share-restore-plan', () => recoverShareRestorePlan())
  await timedStartupStep('lan-access-service', () => initializeLanAccessService())
  await timedStartupStep('lan-pairing-service', () => initializeLanPairingService())
  await timedStartupStep('lan-access-restore-plan', () => recoverLanAccessRestorePlan())
  await timedStartupStep('default-global-skills', () => ensureDefaultGlobalSkills())
  await timedStartupStep('network-proxy', () => initializeNetworkProxy())
  await timedStartupStep('next-intents-settings', () => readNextIntentsSettings())
  installAiHttpLogger()
}

// 在定时任务调度器之后启动其余后台守护与诊断服务。
export async function startAuxiliaryServices() {
  startBotRunner()
  startAutoArchiveRunner()
  startDreamingRunner()
  await timedStartupStep('hook-engine', () => startHookEngine())
  startRuntimeDiagnostics()
}

// 按依赖顺序停止后台调度、子进程、Agent 与终端等运行时组件。
export async function stopRuntimeServices({ stopVite }) {
  stopScheduledTaskRunner()
  stopBotRunner()
  stopAutoArchiveRunner()
  stopDreamingRunner()
  stopHookEngine()
  stopRuntimeDiagnostics()
  stopVite()
  await shutdownAgentManager()
  await shutdownMcpConnections()
  await shutdownBrowserHost()
  await shutdownPlugins()
  shutdownTerminalSessions()
  await sshConnectionManager.shutdownAll()
}

// 关闭 SQLite 之前先释放各存储服务的定时刷新器。
export function stopStorageServices() {
  stopSessionStateService()
  stopShareService()
  stopLanPairingService()
  stopLanAccessService()
}

// 组装并按远端权限脱敏的系统健康快照。
export async function buildSystemStatus({
  isDev,
  bootId,
  startedAt,
  projectRoot,
  host,
  port,
  shareLanEnabled,
  getRestartSupport,
  getSqliteFields,
  isLocalRequest = true,
  remoteAuthorized = false,
}) {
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
    ...getSqliteFields(),
    sessionIndex: getSessionIndexDiagnostics(),
    workspaceRoot: getWorkspaceRoot(),
    host,
    port,
    shareLanEnabled,
    lanUrls: getLanUrls(port),
    project: getActiveProject(config),
  }
  return redactHostPathsForRemote(status)
}

// 构建健康检查、本地诊断及系统设置路由处理器。
export function createSystemRouteHandlers({
  projectRoot,
  host,
  port,
  vitePort,
  isDev,
  requestRestart,
  updateQuickForge,
  getSystemStatus,
  countActiveSockets,
  countGlobalStreams,
}) {
  async function handleHealthRoute(res, requestContext) {
    const startupState = getStartupState()
    if (startupState === STARTUP_STATES.FAILED) {
      sendJson(res, 200, { ok: false, startupError: getStartupError() })
      return
    }
    if (startupState === STARTUP_STATES.STARTING) {
      try {
        sendJson(res, 200, { maintenance: true, ...(await getSystemStatus(requestContext)) })
        return
      } catch {
        sendJson(res, 200, { ok: true, maintenance: true })
        return
      }
    }
    sendJson(res, 200, await getSystemStatus(requestContext))
  }

  async function handleDiagnosticsRoute(res, requestContext) {
    if (requestContext.isLocalRequest !== true) {
      const error = new Error('Diagnostics are only available to local clients')
      error.statusCode = 403
      throw error
    }
    const snapshot = await getRuntimeDiagnosticsSnapshot({ sockets: await countActiveSockets() })
    sendJson(res, 200, { ...snapshot, sse: { globalStreams: countGlobalStreams() } })
  }

  async function handleSystemRoute(req, res, url, requestContext) {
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
  }

  return {
    handleHealthRoute,
    handleDiagnosticsRoute,
    handleSystemRoute,
  }
}
