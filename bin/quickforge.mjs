#!/usr/bin/env node
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { cmdCheckUpdate, cmdUpdate, cmdVersion } from './lib/package-commands.mjs'
import { cmdLogs } from './lib/logs-command.mjs'
import {
  fetchHealth,
  formatHealth,
  getDataDir,
  getHealthUrl,
  getLogFile,
  getPidFile,
  getServiceUrl,
  isProcessRunning,
  removePid,
  resolveRunningService,
  sleep,
  terminateProcess,
  writePid,
} from './lib/service-runtime.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const serverScript = path.resolve(__dirname, '..', 'server', 'index.mjs')

const STARTUP_HEALTH_TIMEOUT_MS = 300000

async function waitForHealth({ expectedPid = null, previousBootId = null, requireChanged = false, timeoutMs = STARTUP_HEALTH_TIMEOUT_MS } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const health = await fetchHealth()
    if (health) {
      const pidMatches = !expectedPid || Number(health.pid) === Number(expectedPid)
      const bootChanged = !requireChanged || !previousBootId || health.bootId !== previousBootId
      if (pidMatches && bootChanged) return health
    }
    if (expectedPid && !isProcessRunning(expectedPid)) {
      await sleep(300)
      return null
    }
    await sleep(300)
  }
  return null
}

async function stopResolvedService(service) {
  if (!service?.pid) {
    console.log('QuickForge is not running.')
    return false
  }

  console.log(`Stopping QuickForge (PID ${service.pid}, source: ${service.source})...`)
  if (service.health) console.log(`Current service: ${formatHealth(service.health)}`)
  if (service.pidFilePid && service.pidFilePid !== service.pid) {
    console.log(`PID file points to ${service.pidFilePid}, but active service is PID ${service.pid}; using active service.`)
  }

  const stopped = await terminateProcess(service.pid)
  await removePid()

  if (!stopped) {
    throw new Error(`Timed out stopping QuickForge PID ${service.pid}.`)
  }

  const remaining = await fetchHealth()
  if (remaining?.pid) {
    console.log(`Warning: /api/health still responds after stop: ${formatHealth(remaining)}`)
  } else {
    console.log('QuickForge stopped.')
  }

  return true
}

async function cmdStop() {
  const service = await resolveRunningService()
  await stopResolvedService(service)
}

function lanModeEnabled() {
  return process.env.QUICKFORGE_SHARE_LAN !== '0'
}

function prepareEnvForCommand() {
  const env = { ...process.env }
  if (lanModeEnabled()) {
    env.QUICKFORGE_SHARE_LAN = '1'
    env.QUICKFORGE_ALLOW_REMOTE = '1'
    env.QUICKFORGE_HOST = env.QUICKFORGE_HOST || '0.0.0.0'
  }
  return env
}

async function startService({ previousBootId = null } = {}) {
  const existing = await resolveRunningService()
  if (existing.pid) {
    console.log(`QuickForge is already running (PID ${existing.pid}).`)
    if (existing.health) console.log(`Current service: ${formatHealth(existing.health)}`)
    if (existing.health?.pid && existing.pidFilePid !== existing.health.pid) {
      await writePid(existing.health.pid)
      console.log(`PID file updated: ${getPidFile()}`)
    }
    console.log('Use "quickforge stop" to stop it first, or "quickforge restart".')
    return existing.health
  }

  const serviceUrl = getServiceUrl()
  const healthUrl = getHealthUrl()
  const dataDir = getDataDir()
  const logFile = getLogFile()

  console.log(`Starting QuickForge on ${serviceUrl}...`)
  console.log(`Health check: ${healthUrl}`)

  const child = spawn(process.execPath, [serverScript], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: prepareEnvForCommand(),
  })

  let exitInfo = null
  child.once('exit', (code, signal) => {
    exitInfo = { code, signal }
  })

  await new Promise((resolve, reject) => {
    child.once('spawn', resolve)
    child.once('error', reject)
  })

  console.log(`Spawned server process (PID ${child.pid}). Waiting for service readiness...`)
  const health = await waitForHealth({ expectedPid: child.pid, previousBootId, requireChanged: Boolean(previousBootId) })

  if (!health) {
    const exitReason = exitInfo
      ? `process exited early (code ${exitInfo.code ?? 'null'}, signal ${exitInfo.signal ?? 'null'})`
      : 'health check timed out'

    if (!exitInfo && isProcessRunning(child.pid)) {
      console.log(`Startup ${exitReason}; stopping spawned PID ${child.pid}...`)
      await terminateProcess(child.pid)
    }

    await removePid()
    throw new Error(`QuickForge failed to start: ${exitReason}. Check log: ${logFile}`)
  }

  await writePid(health.pid)
  child.unref()

  console.log(`QuickForge started and verified (${formatHealth(health)}).`)
  console.log(`Open: ${serviceUrl}`)
  console.log(`Data: ${dataDir}`)
  console.log(`Config: ${path.join(dataDir, 'config', 'config.json')}`)
  console.log(`Storage: ${path.join(dataDir, 'storage')}`)
  console.log(`Cache: ${path.join(dataDir, 'cache')}`)
  console.log(`Logs: ${path.join(dataDir, 'logs')}`)
  console.log(`Current log: ${logFile}`)
  console.log('')
  console.log('Commands:')
  console.log('  quickforge stop     Stop the background service')
  console.log('  quickforge restart  Restart the background service')
  console.log('  quickforge status   Check if the service is running')
  console.log('  quickforge logs     Watch today\'s server log')

  return health
}

async function cmdStart() {
  await startService()
}

async function cmdRestart() {
  console.log('Restarting QuickForge...')
  const before = await fetchHealth()
  if (before) {
    console.log(`Before restart: ${formatHealth(before)}`)
  } else {
    console.log('Before restart: no healthy service responded.')
  }

  const service = await resolveRunningService()
  if (service.pid) {
    await stopResolvedService(service)
    await sleep(500)
  } else {
    console.log('No running QuickForge service found; starting a new one.')
  }

  const after = await startService({ previousBootId: before?.bootId || null })
  if (!after) return

  const pidChanged = !before?.pid || Number(after.pid) !== Number(before.pid)
  const bootChanged = !before?.bootId || after.bootId !== before.bootId

  if (pidChanged || bootChanged) {
    console.log(`Restart verified: ${formatHealth(after)}`)
  } else {
    console.log('Warning: service responded after restart, but PID/bootId did not change.')
    process.exitCode = 1
  }
}

async function cmdStatus() {
  const service = await resolveRunningService()
  if (service.health) {
    console.log(`QuickForge is running (${formatHealth(service.health)}).`)
    console.log(`URL: ${getServiceUrl()}`)
    console.log(`Health: ${getHealthUrl()}`)
    console.log(`Log: ${getLogFile()}`)
    if (service.pidFilePid !== service.health.pid) {
      await writePid(service.health.pid)
      console.log(`PID file repaired: ${getPidFile()}`)
    }
    console.log('Watch: quickforge logs')
    return
  }

  if (service.pid) {
    console.log(`QuickForge process is running (PID ${service.pid}), but /api/health is not reachable.`)
    console.log(`Health: ${getHealthUrl()}`)
    console.log(`Log: ${getLogFile()}`)
    return
  }

  console.log('QuickForge is not running.')
}

async function cmdAcp() {
  const { runQuickForgeAcpStdio } = await import('../server/acp/server.mjs')
  await runQuickForgeAcpStdio()
}

function printHelp() {
  console.log('QuickForge CLI')
  console.log('')
  console.log('Usage:')
  console.log('  quickforge              Start as background service (default)')
  console.log('  quickforge start        Start as background service')
  console.log('  quickforge lan          Start LAN sharing mode (binds 0.0.0.0, restricts remote APIs)')
  console.log('  quickforge stop         Stop the background service')
  console.log('  quickforge restart      Restart the background service')
  console.log('  quickforge status       Check if the service is running')
  console.log('  quickforge logs         Watch today\'s server log')
  console.log('  quickforge acp          Run QuickForge as an ACP Agent over stdio')
  console.log('  quickforge version      Show installed version')
  console.log('  quickforge --version    Show installed version')
  console.log('  quickforge check-update Check npm for newer version')
  console.log('  quickforge update       Install the latest version from npm')
  console.log('')
  console.log('Config:')
  console.log('  QUICKFORGE_PORT=5176         Server port')
  console.log('  QUICKFORGE_HOST=0.0.0.0      Bind address; set QUICKFORGE_HOST=127.0.0.1 and QUICKFORGE_SHARE_LAN=0 for local-only mode')
  console.log('  QUICKFORGE_SHARE_LAN=1       Enable LAN sharing mode and restrict remote non-share APIs (default)')
  console.log('  QUICKFORGE_ALLOW_REMOTE=1    Allow explicit remote binding')
  console.log('  QUICKFORGE_DATA_DIR=/path    Data storage directory')
  console.log('  QUICKFORGE_NO_OPEN=1         Don\'t auto-open browser')
}

async function main() {
  const command = process.argv[2] || 'start'

  switch (command) {
    case 'start':
      await cmdStart()
      break
    case 'lan':
    case '--lan':
      await cmdStart()
      break
    case 'stop':
      await cmdStop()
      break
    case 'restart':
      await cmdRestart()
      break
    case 'status':
      await cmdStatus()
      break
    case 'logs':
      await cmdLogs()
      break
    case 'acp':
      await cmdAcp()
      break
    case '--version':
    case '-v':
    case 'version':
      await cmdVersion()
      break
    case 'check-update':
      await cmdCheckUpdate()
      break
    case 'update':
      await cmdUpdate()
      break
    case '--help':
    case '-h':
    case 'help':
      printHelp()
      break
    default:
      console.log(`Unknown command: ${command}`)
      console.log('Use "quickforge --help" for usage.')
      break
  }
}

main().catch((err) => {
  console.error('QuickForge error:', err.message)
  process.exit(1)
})
