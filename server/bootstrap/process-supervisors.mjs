import { spawn } from 'node:child_process'
import path from 'node:path'
import { logger, flushLogger } from '../utils/logger.mjs'
import { checkForUpdates } from '../utils/package-update.mjs'
import { createNodeProcessEnv } from '../utils/process-env.mjs'

// 管理开发模式下伴随启动的 Vite 前端进程。
export function createViteController({ projectRoot, port, vitePort }) {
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

  return { startVite, stopVite }
}

// 管理重启与外部自动更新的守护子进程及防并发状态。
export function createProcessSupervisors({
  projectRoot,
  serverScript,
  restartSupervisorScript,
  updateSupervisorScript,
  dataDir,
  logsDir,
  bootId,
  stopQuickForgeServer,
}) {
  let restartInProgress = false
  let updateInProgress = false

  function getRestartSupport() {
    return { supported: true, reason: null }
  }

  function spawnRestartSupervisor() {
    return new Promise((resolve, reject) => {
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

  return {
    getRestartSupport,
    requestRestart,
    updateQuickForge,
  }
}
