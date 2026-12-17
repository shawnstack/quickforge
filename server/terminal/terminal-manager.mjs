import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { readTerminalShellConfig, resolveTerminalShellProfile } from '../project-config.mjs'
import { logger } from '../utils/logger.mjs'
import { createRemotePtyAdapter } from './remote-pty-adapter.mjs'

const require = createRequire(import.meta.url)
const VENDOR_PTY_ENTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'vendor', 'node-pty', 'lib', 'index.js')
const PTY_UNAVAILABLE_MESSAGE = 'Terminal runtime is unavailable for this platform. Install node-pty to enable it.'
const MAX_SESSIONS = Math.max(1, Number(process.env.QUICKFORGE_MAX_TERMINALS || 6))
const TERMINAL_DISABLED = process.env.QUICKFORGE_TERMINAL === '0'
const DEFAULT_RECONNECT_GRACE_MS = 30 * 60 * 1000
const MIN_RECONNECT_GRACE_MS = 1000

/** 解析终端断连宽限时长；非法或非正值回退默认 30 分钟，防止 NaN 导致永不回收。 */
export function resolveTerminalReconnectGraceMs(raw = process.env.QUICKFORGE_TERMINAL_RECONNECT_MS) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_RECONNECT_GRACE_MS
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_RECONNECT_GRACE_MS
  return Math.max(MIN_RECONNECT_GRACE_MS, Math.trunc(parsed))
}

const RECONNECT_GRACE_MS = resolveTerminalReconnectGraceMs()
const MIN_COLS = 20
const MAX_COLS = 1000
const MIN_ROWS = 8
const MAX_ROWS = 500

const sessions = new Map()
let pendingCreates = 0
let cleanupTimer = null
let pty = null
let ptyLoadError = null

export function vendoredPtyEntryPath() {
  return VENDOR_PTY_ENTRY
}

// node-pty posix_spawns prebuilds/darwin-*/spawn-helper on macOS, and tarballs
// packed on Windows lose the executable bit; restore it best-effort at load.
function ensureVendoredSpawnHelperExecutable() {
  if (process.platform !== 'darwin') return
  const helper = path.join(path.dirname(VENDOR_PTY_ENTRY), '..', 'prebuilds', `darwin-${process.arch}`, 'spawn-helper')
  try {
    const stats = fs.statSync(helper)
    if (!(stats.mode & 0o111)) fs.chmodSync(helper, 0o755)
  } catch (error) {
    logger.warn('Failed to ensure vendored spawn-helper is executable', { helper, error: error?.message })
  }
}

function loadPty() {
  if (pty) return pty
  if (ptyLoadError) throw ptyLoadError

  try {
    pty = require(VENDOR_PTY_ENTRY)
    ensureVendoredSpawnHelperExecutable()
    return pty
  } catch (error) {
    logger.warn('Failed to load vendored node-pty runtime, falling back to node-pty package', {
      entry: VENDOR_PTY_ENTRY,
      error: error?.message,
    })
  }

  try {
    pty = require('node-pty')
    return pty
  } catch (error) {
    ptyLoadError = createError(PTY_UNAVAILABLE_MESSAGE, 503)
    ptyLoadError.cause = error
    throw ptyLoadError
  }
}

function detectShellSync() {
  if (process.env.QUICKFORGE_TERMINAL_SHELL) return process.env.QUICKFORGE_TERMINAL_SHELL
  if (process.platform === 'win32') return 'cmd.exe'
  return process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh')
}

async function detectShell(shellProfileId) {
  if (process.env.QUICKFORGE_TERMINAL_SHELL) return process.env.QUICKFORGE_TERMINAL_SHELL
  try {
    const profile = await resolveTerminalShellProfile(shellProfileId)
    if (profile?.command && profile.command !== 'auto') return profile.command
  } catch (error) {
    logger.warn('Failed to read terminal shell profile', { error: error?.message })
  }
  return detectShellSync()
}

function createError(message, statusCode = 500) {
  const error = new Error(message)
  error.statusCode = statusCode
  return error
}

function serializeSession(session) {
  return {
    id: session.id,
    name: session.name,
    projectId: session.projectId,
    cwd: session.cwd,
    shell: session.shell,
    cols: session.cols,
    rows: session.rows,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    exited: session.exited,
    exitCode: session.exitCode,
    signal: session.signal,
    ...(session.remote ? { remote: session.remote } : {}),
  }
}

function countActiveSessions() {
  let count = 0
  for (const session of sessions.values()) {
    if (!session.exited) count += 1
  }
  return count
}

function parseFiniteDimension(raw, min, max) {
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    throw createError('Terminal cols and rows must be finite numbers', 400)
  }
  if (typeof raw === 'string' && raw.trim() === '') {
    throw createError('Terminal cols and rows must be finite numbers', 400)
  }
  const numeric = Number(raw)
  if (!Number.isFinite(numeric)) {
    throw createError('Terminal cols and rows must be finite numbers', 400)
  }
  return Math.min(max, Math.max(min, Math.trunc(numeric)))
}

function resolveInitialDimension(raw, min, max, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback
  return parseFiniteDimension(raw, min, max)
}

function send(client, message) {
  if (client.readyState === client.OPEN) {
    client.send(JSON.stringify(message), (error) => {
      if (error) logger.warn('Failed to send terminal websocket message', { error: error?.message })
    })
  }
}

function broadcast(session, message) {
  for (const client of session.clients) send(client, message)
}

function scheduleCleanup() {
  if (cleanupTimer) return
  cleanupTimer = setInterval(() => {
    const now = Date.now()
    for (const session of sessions.values()) {
      const disconnectedTooLong = session.clients.size === 0 && now - session.disconnectedAt > RECONNECT_GRACE_MS
      if (session.exited || disconnectedTooLong) {
        destroyTerminalSession(session.id)
      }
    }
    if (sessions.size === 0) {
      clearInterval(cleanupTimer)
      cleanupTimer = null
    }
  }, 60 * 1000)
  cleanupTimer.unref?.()
}

export async function terminalCapabilities() {
  const config = await readTerminalShellConfig()
  const configuredShell = process.env.QUICKFORGE_TERMINAL_SHELL
    ? process.env.QUICKFORGE_TERMINAL_SHELL
    : config.terminalShell
  const shell = await detectShell()
  const terminalAvailable = !TERMINAL_DISABLED && (() => {
    try {
      loadPty()
      return true
    } catch {
      return false
    }
  })()

  return {
    enabled: terminalAvailable,
    localOnly: true,
    maxSessions: MAX_SESSIONS,
    shell: terminalAvailable ? shell : null,
    configuredShell: configuredShell || 'auto',
    terminalShellProfiles: config.profiles,
    defaultTerminalShellProfileId: config.defaultProfileId,
    terminalShellOverride: Boolean(process.env.QUICKFORGE_TERMINAL_SHELL),
    reason: TERMINAL_DISABLED
      ? 'Terminal is disabled by QUICKFORGE_TERMINAL=0.'
      : (terminalAvailable ? null : PTY_UNAVAILABLE_MESSAGE),
  }
}

export function listTerminalSessions(projectId) {
  return [...sessions.values()]
    .filter((session) => !projectId || session.projectId === projectId)
    .map(serializeSession)
}

export async function createTerminalSession({ cwd, projectId = null, name, cols = 120, rows = 30, shellProfileId, shellProfileName, remoteBackend = null, remote = null }) {
  if (TERMINAL_DISABLED) throw createError('Terminal is disabled', 403)
  const safeCols = resolveInitialDimension(cols, MIN_COLS, MAX_COLS, 120)
  const safeRows = resolveInitialDimension(rows, MIN_ROWS, MAX_ROWS, 30)
  if (countActiveSessions() + pendingCreates >= MAX_SESSIONS) {
    throw createError(`Maximum terminal sessions reached (${MAX_SESSIONS})`, 429)
  }

  pendingCreates += 1
  try {
    const id = randomUUID()
    const now = new Date().toISOString()
    let shell
    let ptyProcess
    let defaultName
    if (remoteBackend?.isRemote) {
      ptyProcess = await createRemotePtyAdapter(remoteBackend, { cwd, cols: safeCols, rows: safeRows })
      shell = ptyProcess.shell
      defaultName = `SSH: ${remote?.hostName || remoteBackend.hostId}`
    } else {
      const profile = await resolveTerminalShellProfile(shellProfileId)
      shell = await detectShell(profile?.id)
      const ptyModule = loadPty()
      const profileName = typeof shellProfileName === 'string' && shellProfileName.trim() ? shellProfileName.trim() : profile?.name || ''
      defaultName = profileName || `Terminal ${sessions.size + 1}`
      ptyProcess = ptyModule.spawn(shell, [], {
        name: 'xterm-256color',
        cols: safeCols,
        rows: safeRows,
        cwd,
        env: {
          ...process.env,
          TERM: 'xterm-256color',
          COLORTERM: 'truecolor',
          QUICKFORGE_TERMINAL: '1',
        },
      })
    }

    const session = {
      id,
      name: String(name || defaultName),
      projectId,
      cwd,
      shell,
      remote: remote || null,
      pty: ptyProcess,
      clients: new Set(),
      cols: safeCols,
      rows: safeRows,
      createdAt: now,
      updatedAt: now,
      touchedAt: Date.now(),
      disconnectedAt: Date.now(),
      exited: false,
      exitCode: null,
      signal: null,
    }

    ptyProcess.onData((data) => {
      session.touchedAt = Date.now()
      session.updatedAt = new Date().toISOString()
      broadcast(session, { type: 'output', data })
    })

    ptyProcess.onExit(({ exitCode, signal }) => {
      session.exited = true
      session.exitCode = exitCode
      session.signal = signal
      session.updatedAt = new Date().toISOString()
      broadcast(session, { type: 'exit', exitCode, signal })
    })

    sessions.set(id, session)
    scheduleCleanup()
    return serializeSession(session)
  } finally {
    pendingCreates = Math.max(0, pendingCreates - 1)
  }
}

// 校验有限整数尺寸后再通知 PTY 并更新会话状态，避免非法参数污染 cols/rows。
export function resizeTerminalSession(sessionId, cols, rows) {
  const session = sessions.get(sessionId)
  if (!session) throw createError('Terminal session not found', 404)
  if (session.exited) throw createError('Terminal session has exited', 410)
  const nextCols = parseFiniteDimension(cols, MIN_COLS, MAX_COLS)
  const nextRows = parseFiniteDimension(rows, MIN_ROWS, MAX_ROWS)
  session.pty.resize(nextCols, nextRows)
  session.cols = nextCols
  session.rows = nextRows
  session.touchedAt = Date.now()
  session.updatedAt = new Date().toISOString()
  return serializeSession(session)
}

export function attachTerminalClient(sessionId, client) {
  const session = sessions.get(sessionId)
  if (!session) throw createError('Terminal session not found', 404)

  session.clients.add(client)
  session.touchedAt = Date.now()
  session.updatedAt = new Date().toISOString()
  send(client, { type: 'ready', session: serializeSession(session) })

  client.on('message', (raw) => {
    try {
      const message = JSON.parse(raw.toString('utf8'))
      session.touchedAt = Date.now()
      session.updatedAt = new Date().toISOString()

      if (message.type === 'input' && typeof message.data === 'string' && !session.exited) {
        session.pty.write(message.data)
      } else if (message.type === 'resize' && !session.exited) {
        resizeTerminalSession(session.id, message.cols, message.rows)
      } else if (message.type === 'ping') {
        send(client, { type: 'pong' })
      }
    } catch (error) {
      send(client, { type: 'error', message: error instanceof Error ? error.message : 'Invalid terminal message' })
    }
  })

  client.on('error', (error) => {
    logger.warn('Terminal websocket client error', { sessionId, error: error?.message })
    session.clients.delete(client)
    session.disconnectedAt = Date.now()
  })

  client.on('close', () => {
    session.clients.delete(client)
    session.disconnectedAt = Date.now()
  })

  if (session.exited) {
    send(client, { type: 'exit', exitCode: session.exitCode, signal: session.signal })
  }
}

export function writeTerminalInput(sessionId, data) {
  const session = sessions.get(sessionId)
  if (!session) throw createError('Terminal session not found', 404)
  if (session.exited) throw createError('Terminal session has exited', 410)
  if (typeof data !== 'string') throw createError('Terminal input must be a string', 400)

  session.touchedAt = Date.now()
  session.updatedAt = new Date().toISOString()
  session.pty.write(data)
  return serializeSession(session)
}

export function destroyTerminalSession(sessionId) {
  const session = sessions.get(sessionId)
  if (!session) return false
  sessions.delete(sessionId)
  for (const client of session.clients) {
    try { client.close() } catch { /* ignore */ }
  }
  try {
    if (!session.exited) session.pty.kill()
  } catch (error) {
    logger.warn('Failed to kill terminal session', { sessionId, error: error?.message })
  }
  return true
}

export function destroyTerminalSessionsForCwd(targetCwd) {
  if (!targetCwd || typeof targetCwd !== 'string') return 0
  const resolvedTarget = path.resolve(targetCwd)
  const normTarget = process.platform === 'win32' ? resolvedTarget.toLowerCase() : resolvedTarget
  const prefix = normTarget.endsWith(path.sep) ? normTarget : `${normTarget}${path.sep}`
  let destroyed = 0
  for (const [id, session] of [...sessions.entries()]) {
    if (!session?.cwd) continue
    const resolvedCwd = path.resolve(session.cwd)
    const normCwd = process.platform === 'win32' ? resolvedCwd.toLowerCase() : resolvedCwd
    if (normCwd === normTarget || normCwd.startsWith(prefix)) {
      if (destroyTerminalSession(id)) destroyed += 1
    }
  }
  return destroyed
}

export function shutdownTerminalSessions() {
  if (cleanupTimer) {
    clearInterval(cleanupTimer)
    cleanupTimer = null
  }
  for (const sessionId of [...sessions.keys()]) destroyTerminalSession(sessionId)
}

export async function platformInfo() {
  return { platform: os.platform(), shell: await detectShell() }
}
