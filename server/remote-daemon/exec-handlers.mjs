import { spawn } from 'node:child_process'
import { createWriteStream, promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { RPC_ERROR_CODES, createRpcError } from './protocol.mjs'

const MAX_BUFFER_BYTES = 512 * 1024
const TERMINATE_GRACE_MS = 3000
const REMOTE_PATH_PREPEND_VAR = 'QUICKFORGE_REMOTE_PATH_PREPEND'
const SAFE_TASK_ID_RE = /^[a-zA-Z0-9._-]+$/
const DEFAULT_MAX_ENDED_BACKGROUND_TASKS = 100
const DEFAULT_ENDED_TASK_TTL_MS = 30 * 60 * 1000
const activeKillTimers = new WeakMap()

/** Merge the daemon environment with caller-provided vars, prepending the caller's extra PATH entries instead of replacing PATH. */
export function buildChildEnv(callerEnv, homeDir = null) {
  const merged = { ...process.env, ...(callerEnv || {}) }
  const prepend = merged[REMOTE_PATH_PREPEND_VAR]
  delete merged[REMOTE_PATH_PREPEND_VAR]
  if (typeof prepend === 'string' && prepend.trim()) {
    const expanded = prepend.trim().replace(/^\$HOME(?=\/|$)/, homeDir || os.homedir())
    const base = merged.PATH || process.env.PATH || ''
    merged.PATH = base ? `${expanded}:${base}` : expanded
  }
  return merged
}

/** Validate and normalize a background task identifier to prevent log path traversal. */
function validateBackgroundTaskId(rawTaskId) {
  if (rawTaskId === undefined || rawTaskId === null) {
    return `rtask_${randomUUID().slice(0, 12)}`
  }
  const taskId = String(rawTaskId)
  if (!taskId || taskId === '.' || taskId === '..' || taskId.includes('..') || !SAFE_TASK_ID_RE.test(taskId)) {
    throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, `Invalid taskId: ${taskId}`, { statusCode: 400 })
  }
  return taskId
}

/** Terminate a spawned child and its process group, cancelling the grace SIGKILL timer once the child closes. */
export function killChildTree(child, options = {}) {
  if (!child || !child.pid) return
  const pid = child.pid
  const platform = options.platform || process.platform
  const graceMs = Number.isFinite(Number(options.graceMs)) && Number(options.graceMs) > 0
    ? Number(options.graceMs)
    : TERMINATE_GRACE_MS
  const killPid = typeof options.killPid === 'function'
    ? options.killPid
    : (targetPid, signal) => process.kill(targetPid, signal)

  if (platform === 'win32') {
    if (child.exitCode !== null && child.killed) return
    try {
      const killer = spawn('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true })
      killer.on('error', () => {})
    } catch {
      try {
        child.kill('SIGTERM')
      } catch {
        return
      }
    }
    return
  }

  let groupAlive = true
  try {
    killPid(-pid, 'SIGTERM')
  } catch (error) {
    if (error?.code === 'ESRCH') {
      groupAlive = false
    }
    if (child.exitCode === null && !child.killed) {
      try {
        child.kill('SIGTERM')
      } catch {
        return
      }
    } else if (!groupAlive) {
      return
    }
  }

  const prevTimer = activeKillTimers.get(child)
  if (prevTimer) {
    clearTimeout(prevTimer)
    activeKillTimers.delete(child)
  }

  const clearHard = () => {
    const current = activeKillTimers.get(child)
    if (current) {
      clearTimeout(current)
      activeKillTimers.delete(child)
    }
  }

  const hard = setTimeout(() => {
    activeKillTimers.delete(child)
    try {
      killPid(-pid, 'SIGKILL')
    } catch {
      if (child.exitCode === null) {
        try {
          child.kill('SIGKILL')
        } catch {
          return
        }
      }
    }
  }, graceMs)
  hard.unref?.()
  activeKillTimers.set(child, hard)

  if (typeof child.once === 'function') {
    child.once('close', clearHard)
  }
}

function appendBounded(chunks, state, buf) {
  chunks.push(buf)
  state.bytes += buf.length
  while (state.bytes > MAX_BUFFER_BYTES && chunks.length > 1) {
    const removed = chunks.shift()
    state.bytes -= removed.length
    state.truncated = true
  }
}

/** Build command execution and background task RPC handlers for the remote daemon. */
export function createExecHandlers(options = {}) {
  const logsDir = path.resolve(options.logsDir || path.join(os.homedir(), '.quickforge-server', 'logs', 'tasks'))
  const onActivityChange = typeof options.onActivityChange === 'function' ? options.onActivityChange : null
  const maxEndedTasks = Number.isFinite(Number(options.maxEndedTasks)) && Number(options.maxEndedTasks) >= 0
    ? Number(options.maxEndedTasks)
    : DEFAULT_MAX_ENDED_BACKGROUND_TASKS
  const endedTaskTtlMs = Number.isFinite(Number(options.endedTaskTtlMs)) && Number(options.endedTaskTtlMs) >= 0
    ? Number(options.endedTaskTtlMs)
    : DEFAULT_ENDED_TASK_TTL_MS
  const activeForeground = new Map()
  const backgroundTasks = new Map()

  const pruneBackgroundTasks = (now = Date.now()) => {
    const ended = []
    for (const [id, task] of backgroundTasks.entries()) {
      if (task.running) continue
      const finishedAt = task.finishedAt ?? task.startedAt
      if (endedTaskTtlMs >= 0 && now - finishedAt > endedTaskTtlMs) {
        backgroundTasks.delete(id)
        continue
      }
      ended.push({ id, finishedAt })
    }
    if (ended.length > maxEndedTasks) {
      ended.sort((a, b) => a.finishedAt - b.finishedAt)
      const excess = ended.length - maxEndedTasks
      for (let i = 0; i < excess; i += 1) {
        backgroundTasks.delete(ended[i].id)
      }
    }
  }

  const activeCount = () => {
    let bgRunning = 0
    for (const task of backgroundTasks.values()) {
      if (task.running) bgRunning += 1
    }
    return activeForeground.size + bgRunning
  }

  const notifySubscribers = (task, method, params) => {
    for (const send of [...task.subscribers]) {
      const ok = send(method, params)
      if (!ok) task.subscribers.delete(send)
    }
  }

  const startBackgroundTask = async (params, notify) => {
    pruneBackgroundTasks()
    const command = String(params?.command || '')
    const cwd = path.resolve(String(params?.cwd || os.homedir()))
    const taskId = validateBackgroundTaskId(params?.taskId)
    const sessionId = params?.sessionId ? String(params.sessionId) : null
    const startedAt = Date.now()

    await fs.mkdir(logsDir, { recursive: true }).catch(() => {})
    const logPath = path.resolve(logsDir, `${taskId}.log`)
    if (path.dirname(logPath) !== logsDir) {
      throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, `Invalid taskId log path: ${taskId}`, { statusCode: 400 })
    }

    let logStreamFailed = false
    const logStream = createWriteStream(logPath, { flags: 'a', mode: 0o600 })
    logStream.on('error', () => {
      logStreamFailed = true
      try {
        logStream.destroy()
      } catch {
        return
      }
    })

    const child = spawn(command, {
      cwd,
      shell: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: buildChildEnv(params?.env),
    })

    const task = {
      taskId,
      sessionId,
      command,
      description: String(params?.description || ''),
      cwd,
      pid: child.pid ?? null,
      startedAt,
      finishedAt: null,
      running: true,
      code: null,
      signal: null,
      aborted: false,
      logPath,
      offset: 0,
      chunks: [],
      subscribers: new Set(),
      child,
    }
    if (typeof notify === 'function') {
      task.subscribers.add(notify)
    }
    backgroundTasks.set(taskId, task)

    const onOutput = (streamName, chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      const text = buf.toString('utf8')
      const offset = task.offset
      task.offset += buf.length
      if (!logStreamFailed && !logStream.destroyed && logStream.writable) {
        try {
          logStream.write(buf)
        } catch {
          logStreamFailed = true
        }
      }
      task.chunks.push({ offset, stream: streamName, text })
      while (task.chunks.length > 500) {
        task.chunks.shift()
      }
      notifySubscribers(task, 'exec.output', {
        taskId,
        stream: streamName,
        data: text,
        offset: task.offset,
      })
    }

    child.stdout?.on('data', (chunk) => onOutput('stdout', chunk))
    child.stderr?.on('data', (chunk) => onOutput('stderr', chunk))

    const finalize = (code, signal) => {
      if (!task.running) return
      task.running = false
      task.code = code
      task.signal = signal
      task.finishedAt = Date.now()
      if (!logStreamFailed && !logStream.destroyed) {
        try {
          logStream.end()
        } catch {
          logStreamFailed = true
        }
      }
      notifySubscribers(task, 'exec.exit', {
        taskId,
        code,
        signal,
        aborted: task.aborted,
        durationMs: task.finishedAt - task.startedAt,
        offset: task.offset,
      })
      pruneBackgroundTasks(task.finishedAt)
      onActivityChange?.()
    }

    child.once('error', (err) => {
      onOutput('stderr', Buffer.from(`\n${err?.message || String(err)}\n`))
      finalize(-1, null)
    })
    child.once('close', (code, signal) => finalize(code, signal))

    return {
      taskId,
      pid: task.pid,
      cwd,
      logPath,
      running: true,
      startedAt,
    }
  }

  const runForeground = (params, { signal, notify, requestId }) => new Promise((resolve, reject) => {
    const command = String(params?.command || '')
    const cwd = path.resolve(String(params?.cwd || os.homedir()))
    const timeoutMs = Number.isFinite(Number(params?.timeoutMs)) && Number(params.timeoutMs) > 0
      ? Number(params.timeoutMs)
      : 10 * 60 * 1000
    const idleTimeoutMs = Number.isFinite(Number(params?.idleTimeoutMs)) && Number(params.idleTimeoutMs) > 0
      ? Number(params.idleTimeoutMs)
      : null
    const runId = String(params?.runId || `run_${randomUUID().slice(0, 12)}`)
    const startedAt = Date.now()

    if (signal?.aborted) {
      resolve({
        runId,
        code: null,
        signal: 'SIGTERM',
        stdout: '',
        stderr: 'Command aborted before start.',
        aborted: true,
        timedOut: false,
        timeoutReason: null,
        durationMs: 0,
      })
      return
    }

    let child
    try {
      child = spawn(command, {
        cwd,
        shell: true,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: buildChildEnv(params?.env),
      })
    } catch (error) {
      reject(createRpcError(RPC_ERROR_CODES.INTERNAL_ERROR, error?.message || String(error)))
      return
    }

    const stdoutChunks = []
    const stderrChunks = []
    const stdoutState = { bytes: 0, truncated: false }
    const stderrState = { bytes: 0, truncated: false }
    let settled = false
    let timedOut = false
    let timeoutReason = null
    let aborted = false
    let idleTimer = null

    const clearTimers = () => {
      clearTimeout(totalTimer)
      if (idleTimer) {
        clearTimeout(idleTimer)
        idleTimer = null
      }
    }

    const resetIdleTimer = () => {
      if (!idleTimeoutMs || settled) return
      if (idleTimer) clearTimeout(idleTimer)
      idleTimer = setTimeout(() => {
        if (settled) return
        timedOut = true
        timeoutReason = 'idle'
        killChildTree(child)
      }, idleTimeoutMs)
      idleTimer.unref?.()
    }

    const totalTimer = setTimeout(() => {
      if (settled) return
      timedOut = true
      timeoutReason = 'total'
      killChildTree(child)
    }, timeoutMs)
    totalTimer.unref?.()
    resetIdleTimer()

    const abortChild = () => {
      if (settled) return
      aborted = true
      killChildTree(child)
    }

    activeForeground.set(runId, { child, abort: abortChild, requestId })
    signal?.addEventListener('abort', abortChild)

    const finish = (code, exitSignal) => {
      if (settled) return
      settled = true
      clearTimers()
      activeForeground.delete(runId)
      signal?.removeEventListener('abort', abortChild)
      onActivityChange?.()
      resolve({
        runId,
        pid: child.pid ?? null,
        code,
        signal: exitSignal,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        stdoutTruncated: stdoutState.truncated,
        stderrTruncated: stderrState.truncated,
        timedOut,
        timeoutReason,
        aborted,
        durationMs: Date.now() - startedAt,
      })
    }

    child.stdout?.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      resetIdleTimer()
      appendBounded(stdoutChunks, stdoutState, buf)
      notify?.('exec.output', { runId, stream: 'stdout', data: buf.toString('utf8') })
    })

    child.stderr?.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      resetIdleTimer()
      appendBounded(stderrChunks, stderrState, buf)
      notify?.('exec.output', { runId, stream: 'stderr', data: buf.toString('utf8') })
    })

    child.once('error', (error) => {
      appendBounded(stderrChunks, stderrState, Buffer.from(error?.message || String(error)))
      finish(-1, null)
    })

    child.once('close', (code, exitSignal) => finish(code, exitSignal))
  })

  const handlers = {
    'exec.run': async (params, ctx) => {
      if (!String(params?.command || '').trim()) {
        throw createRpcError(RPC_ERROR_CODES.INVALID_PARAMS, 'command is required', { statusCode: 400 })
      }
      if (params?.runInBackground === true) {
        return startBackgroundTask(params, ctx.notify)
      }
      return runForeground(params, ctx)
    },

    'exec.abort': async (params) => {
      const runId = String(params?.runId || '')
      const entry = activeForeground.get(runId)
      if (!entry) return { aborted: false }
      entry.abort()
      return { aborted: true }
    },

    'exec.listBackground': async (params) => {
      pruneBackgroundTasks()
      const sessionId = params?.sessionId ? String(params.sessionId) : null
      const tasks = []
      for (const task of backgroundTasks.values()) {
        if (params?.runningOnly !== false && !task.running) continue
        if (sessionId && task.sessionId !== sessionId) continue
        tasks.push({
          taskId: task.taskId,
          sessionId: task.sessionId,
          command: task.command,
          description: task.description,
          cwd: task.cwd,
          pid: task.pid,
          running: task.running,
          startedAt: task.startedAt,
          finishedAt: task.finishedAt,
          code: task.code,
          signal: task.signal,
          offset: task.offset,
          logPath: task.logPath,
        })
      }
      return { tasks }
    },

    'exec.attachBackground': async (params, ctx) => {
      const taskId = String(params?.taskId || '')
      const task = backgroundTasks.get(taskId)
      if (!task) {
        throw createRpcError(RPC_ERROR_CODES.NOT_FOUND, `Background task not found: ${taskId}`, { statusCode: 404 })
      }
      if (typeof ctx.notify === 'function') {
        task.subscribers.add(ctx.notify)
      }
      const fromOffset = Math.max(0, Number(params?.fromOffset) || 0)
      let missedOutput = ''
      if (fromOffset < task.offset) {
        try {
          const handle = await fs.open(task.logPath, 'r')
          try {
            const length = Math.min(256 * 1024, task.offset - fromOffset)
            const buf = Buffer.alloc(length)
            const { bytesRead } = await handle.read(buf, 0, length, fromOffset)
            missedOutput = buf.subarray(0, bytesRead).toString('utf8')
          } finally {
            await handle.close()
          }
        } catch {
          missedOutput = task.chunks
            .filter((item) => item.offset >= fromOffset)
            .map((item) => item.text)
            .join('')
        }
      }
      return {
        taskId: task.taskId,
        running: task.running,
        code: task.code,
        signal: task.signal,
        offset: task.offset,
        missedOutput,
      }
    },

    'exec.stopBackground': async (params) => {
      const taskId = String(params?.taskId || '')
      const task = backgroundTasks.get(taskId)
      if (!task) return { stopped: false }
      task.aborted = true
      killChildTree(task.child)
      return { stopped: true }
    },
  }

  const detachClient = (notify) => {
    for (const task of backgroundTasks.values()) {
      task.subscribers.delete(notify)
    }
  }

  const shutdownAll = () => {
    for (const entry of activeForeground.values()) {
      entry.abort()
    }
    for (const task of backgroundTasks.values()) {
      if (task.running) killChildTree(task.child)
    }
  }

  return { handlers, activeCount, detachClient, shutdownAll }
}
