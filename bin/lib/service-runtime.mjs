import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { serverLogFilePath } from '../../server/log-file-name.mjs'

export function getDataDir() {
  if (process.env.QUICKFORGE_DATA_DIR) return path.resolve(process.env.QUICKFORGE_DATA_DIR)
  return path.join(os.homedir(), '.quickforge')
}

export function getPidFile() {
  return path.join(getDataDir(), 'quickforge.pid')
}

export async function readPid() {
  try {
    const text = await fs.readFile(getPidFile(), 'utf8')
    return Number(text.trim()) || null
  } catch {
    return null
  }
}

export async function writePid(pid) {
  const pidFile = getPidFile()
  await fs.mkdir(path.dirname(pidFile), { recursive: true })
  await fs.writeFile(pidFile, String(pid), 'utf8')
}

export async function removePid() {
  try {
    await fs.unlink(getPidFile())
  } catch {
    return
  }
}

export function isProcessRunning(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export function getLogFile() {
  return serverLogFilePath(path.join(getDataDir(), 'logs'))
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function getPort() {
  return String(process.env.QUICKFORGE_PORT || '5176')
}

export function getDisplayHost() {
  const host = process.env.QUICKFORGE_HOST || '0.0.0.0'
  return host === '0.0.0.0' ? '<LAN-IP>' : host
}

export function getProbeHost() {
  const host = process.env.QUICKFORGE_HOST || '127.0.0.1'
  if (host === '0.0.0.0' || host === '::') return '127.0.0.1'
  return host
}

export function getHealthUrl() {
  return `http://${getProbeHost()}:${getPort()}/api/health`
}

export function getServiceUrl() {
  return `http://${getDisplayHost()}:${getPort()}`
}

export function formatHealth(health) {
  if (!health) return 'unavailable'
  const parts = []
  if (health.pid) parts.push(`PID ${health.pid}`)
  if (health.bootId) parts.push(`bootId ${health.bootId}`)
  if (health.startedAt) parts.push(`started ${health.startedAt}`)
  if (health.mode) parts.push(`mode ${health.mode}`)
  return parts.join(', ') || 'available'
}

export async function fetchHealth(timeoutMs = 800) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  timeout.unref?.()

  try {
    const response = await fetch(getHealthUrl(), {
      headers: { accept: 'application/json' },
      signal: controller.signal,
    })
    if (!response.ok) return null
    const payload = await response.json()
    if (!payload || payload.ok !== true || !payload.pid) return null
    return payload
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}

export async function waitForProcessExit(pid, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!isProcessRunning(pid)) return true
    await sleep(250)
  }
  return !isProcessRunning(pid)
}

/**
 * Resolve the currently active QuickForge service by probing /api/health first and falling back to the PID file.
 */
export async function resolveRunningService() {
  const pidFilePid = await readPid()
  const pidFileAlive = pidFilePid ? isProcessRunning(pidFilePid) : false
  if (pidFilePid && !pidFileAlive) {
    console.log(`Found stale PID file (${pidFilePid}); cleaning it up.`)
    await removePid()
  }

  const health = await fetchHealth()
  if (health?.pid && isProcessRunning(Number(health.pid))) {
    return {
      pid: Number(health.pid),
      source: 'health',
      health,
      pidFilePid,
      pidFileAlive,
    }
  }

  if (pidFileAlive) {
    return {
      pid: pidFilePid,
      source: 'pid-file',
      health: null,
      pidFilePid,
      pidFileAlive,
    }
  }

  return {
    pid: null,
    source: 'none',
    health: null,
    pidFilePid,
    pidFileAlive,
  }
}

/**
 * Gracefully stop a process with SIGTERM and escalate to SIGKILL if it does not exit in time.
 */
export async function terminateProcess(pid) {
  if (!pid || !isProcessRunning(pid)) return true

  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    void 0
  }

  if (await waitForProcessExit(pid, 10000)) return true

  console.log(`PID ${pid} did not exit after SIGTERM; forcing stop...`)
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    void 0
  }

  return waitForProcessExit(pid, 5000)
}
