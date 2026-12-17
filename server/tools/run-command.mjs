import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { truncateText, getToolWorkspaceRoot } from '../utils/workspace.mjs'
import { buildChildProcessEnv } from '../runtime-info.mjs'
import { registerRunningCommand, unregisterRunningCommand, getBackgroundTaskRecord, rememberBackgroundTask, listBackgroundCommandTasks } from './process-control.mjs'
import { terminateProcessTree } from '../utils/process-tree.mjs'
import { clampNumber } from './params.mjs'
import { runRemoteSshCommand } from './run-command-remote.mjs'
import {
  COMMAND_PREVIEW_LINES,
  COMMAND_PREVIEW_TOTAL_CHARS,
  balanceCommandPreviews,
  createBoundedCommandLog,
  createCommandLogStream,
  createCommandStreamDecoder,
  createPreviewBuffer,
  formatCommandOutput,
  formatDurationMs,
  writeCommandLog,
} from './run-command-output.mjs'

export { createBoundedCommandLog, createCommandStreamDecoder, createPreviewBuffer }

const DEFAULT_RUN_COMMAND_TIMEOUT_MS = 10 * 60 * 1000
const DEFAULT_RUN_COMMAND_IDLE_TIMEOUT_MS = 5 * 60 * 1000
const MIN_RUN_COMMAND_TIMEOUT_MS = 1000
const MAX_RUN_COMMAND_TIMEOUT_MS = 60 * 60 * 1000

/** 规范化总超时与无输出空闲超时：过滤空值/非正数避免误落成 1 秒，后台模式一律不限时。 */
export function resolveCommandTimeouts(params = {}) {
  if (params?.run_in_background === true) {
    return { timeoutMs: null, idleTimeoutMs: null }
  }
  const rawTotal = params?.timeoutMs
  const totalParsed = (rawTotal === undefined || rawTotal === null || rawTotal === '' || typeof rawTotal === 'boolean')
    ? Number.NaN
    : Number(rawTotal)
  const timeoutMs = Number.isFinite(totalParsed) && totalParsed > 0
    ? clampNumber(totalParsed, DEFAULT_RUN_COMMAND_TIMEOUT_MS, MIN_RUN_COMMAND_TIMEOUT_MS, MAX_RUN_COMMAND_TIMEOUT_MS)
    : DEFAULT_RUN_COMMAND_TIMEOUT_MS

  const rawIdle = params?.idleTimeoutMs
  const idleParsed = (rawIdle === undefined || rawIdle === null || rawIdle === '' || typeof rawIdle === 'boolean')
    ? Number.NaN
    : Number(rawIdle)
  let idleTimeoutMs
  if (Number.isFinite(idleParsed) && idleParsed === 0) {
    idleTimeoutMs = null
  } else if (Number.isFinite(idleParsed) && idleParsed > 0) {
    idleTimeoutMs = clampNumber(idleParsed, DEFAULT_RUN_COMMAND_IDLE_TIMEOUT_MS, MIN_RUN_COMMAND_TIMEOUT_MS, MAX_RUN_COMMAND_TIMEOUT_MS)
  } else {
    idleTimeoutMs = DEFAULT_RUN_COMMAND_IDLE_TIMEOUT_MS
  }
  if (idleTimeoutMs != null && idleTimeoutMs >= timeoutMs) idleTimeoutMs = null
  return { timeoutMs, idleTimeoutMs }
}

export async function toolRunCommand(params, context, runtime = {}) {
  const command = String(params?.command || '')
  if (!command.trim()) {
    const error = new Error('command is required')
    error.statusCode = 400
    throw error
  }

  const description = String(params?.description || '').trim().slice(0, 500)
  const runInBackground = params?.run_in_background === true
  const { timeoutMs, idleTimeoutMs } = resolveCommandTimeouts(params)
  if (context?.backend?.isRemote) {
    return runRemoteSshCommand({
      command,
      description,
      runInBackground,
      timeoutMs,
      idleTimeoutMs,
      context,
      runtime,
    })
  }
  const cwd = getToolWorkspaceRoot(context)
  const startedAt = Date.now()
  const toolCallId = runtime.toolCallId
  let abortSignal = runtime.signal ?? null
  let onUpdate = runtime.onUpdate ?? null
  const onBackgroundExit = runtime.onBackgroundExit ?? null
  let logStream = null
  let outputFile = null
  let logError = null

  const createBaseDetails = (extra = {}) => ({
    command,
    description,
    project: context?.project,
    cwd,
    timeoutMs,
    idleTimeoutMs,
    timeoutReason: null,
    runInBackground,
    background: false,
    outputFile,
    stdout: '',
    stderr: '',
    stdoutTruncated: false,
    stderrTruncated: false,
    truncated: false,
    previewLineLimit: COMMAND_PREVIEW_LINES,
    previewCharLimit: COMMAND_PREVIEW_TOTAL_CHARS,
    previewMode: 'tail',
    durationMs: 0,
    toolCallId,
    logError,
    ...extra,
  })

  const buildAbortedBeforeStartResult = () => {
    const details = createBaseDetails({
      running: false,
      stderr: 'Command aborted before start.',
      code: null,
      signal: 'SIGTERM',
      pid: null,
      aborted: true,
    })
    return { content: truncateText(formatCommandOutput(command, details.stdout, details.stderr, details)), details }
  }

  if (abortSignal?.aborted) {
    return buildAbortedBeforeStartResult()
  }

  try {
    const log = await createCommandLogStream(command, {
      cwd,
      description,
      toolCallId,
      onError: (error) => {
        if (!logError) logError = error?.message || 'Command log stream failed.'
      },
    })
    logStream = log.stream
    outputFile = log.outputFile
  } catch (error) {
    logError = error?.message || 'Failed to create command log.'
  }

  const closeCommandLog = (result, activeTaskId, afterClose) => {
    if (!logStream) {
      afterClose(result)
      return
    }
    const details = result.details || {}
    const footer = [
      '',
      '',
      `[quickforge ${new Date().toISOString()}]`,
      `Exit code: ${details.code ?? 'unknown'}${details.signal ? `, signal: ${details.signal}` : ''}`,
      `Duration: ${formatDurationMs(details.durationMs)}`,
      `Timed out: ${Boolean(details.timedOut)}`,
      details.timeoutReason ? `Timeout reason: ${details.timeoutReason}` : null,
      `Aborted: ${Boolean(details.aborted)}`,
      activeTaskId ? `Background task: ${activeTaskId}` : null,
      'Command finished.',
      '',
    ].filter((line) => line !== null).join('\n')
    logStream.close(() => afterClose(result), footer)
  }

  if (abortSignal?.aborted) {
    const abortedResult = buildAbortedBeforeStartResult()
    return new Promise((resolve) => {
      closeCommandLog(abortedResult, null, resolve)
    })
  }

  return new Promise((resolve) => {
    const spawnDetached = process.platform !== 'win32'
    let child
    try {
      child = spawn(command, {
        cwd,
        shell: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: spawnDetached,
        env: buildChildProcessEnv(context),
      })
    } catch (error) {
      const finishedAt = Date.now()
      const errorMessage = error?.message || String(error)
      const details = createBaseDetails({
        running: false,
        taskId: null,
        durationMs: finishedAt - startedAt,
        startedAt,
        finishedAt,
        pid: null,
        error: errorMessage,
        aborted: false,
        timedOut: false,
      })
      const result = {
        isError: true,
        content: truncateText(formatCommandOutput(command, '', `Error running command: ${errorMessage}`, details)),
        details,
      }
      closeCommandLog(result, null, resolve)
      return
    }
    if (runInBackground) child.unref?.()

    const stdoutPreviewBuffer = createPreviewBuffer()
    const stderrPreviewBuffer = createPreviewBuffer()
    const stdoutDecoder = createCommandStreamDecoder()
    const stderrDecoder = createCommandStreamDecoder()
    let decodersFlushed = false
    let timedOut = false
    let timeoutReason = null
    let aborted = false
    let settled = false
    let terminating = false
    let backgroundDetached = false
    let updateTimer = null
    let updatePending = false
    let timer = null
    let idleTimer = null
    const taskId = runInBackground ? `task_${randomUUID()}` : null
    const registerKey = toolCallId || taskId || null

    const clearIdleTimer = () => {
      if (idleTimer) {
        clearTimeout(idleTimer)
        idleTimer = null
      }
    }

    const cleanup = () => {
      if (timer) clearTimeout(timer)
      clearIdleTimer()
      if (updateTimer) {
        clearTimeout(updateTimer)
        updateTimer = null
      }
      updatePending = false
      onUpdate = null
      if (registerKey) unregisterRunningCommand(registerKey)
      abortSignal?.removeEventListener?.('abort', onAbort)
      abortSignal = null
    }

    const recordStreamText = (source, previewBuffer, text) => {
      if (!text) return
      previewBuffer.append(text)
      if (logStream && !logError) writeCommandLog(logStream, source, text)
    }

    const flushDecoders = () => {
      if (decodersFlushed) return
      decodersFlushed = true
      recordStreamText('stdout', stdoutPreviewBuffer, stdoutDecoder.end())
      recordStreamText('stderr', stderrPreviewBuffer, stderrDecoder.end())
    }

    const commonDetails = (extra = {}) => {
      const previews = balanceCommandPreviews(stdoutPreviewBuffer.text(), stderrPreviewBuffer.text())
      const stdoutPreviewTruncated = stdoutPreviewBuffer.truncated || previews.stdoutTruncated
      const stderrPreviewTruncated = stderrPreviewBuffer.truncated || previews.stderrTruncated
      return createBaseDetails({
        timeoutReason,
        background: runInBackground && !settled,
        taskId,
        stdout: previews.stdout,
        stderr: previews.stderr,
        stdoutTruncated: stdoutPreviewTruncated,
        stderrTruncated: stderrPreviewTruncated,
        truncated: stdoutPreviewTruncated || stderrPreviewTruncated,
        durationMs: Date.now() - startedAt,
        ...extra,
      })
    }

    const finish = ({ code = null, signal = null, error = null } = {}) => {
      if (settled) return null
      flushDecoders()
      if (!backgroundDetached) flushUpdate()
      settled = true
      cleanup()
      const finishedAt = Date.now()
      const durationMs = finishedAt - startedAt
      const pid = child.pid ?? null
      let result
      if (error) {
        const details = commonDetails({ error: error.message, aborted, timedOut, durationMs, startedAt, finishedAt, pid, running: false, background: false })
        result = {
          isError: true,
          content: truncateText(formatCommandOutput(command, details.stdout, `Error running command: ${error.message}\n${details.stderr}`.trim(), details)),
          details,
        }
      } else {
        const details = commonDetails({ code, signal, timedOut, aborted, durationMs, startedAt, finishedAt, pid, running: false, background: false })
        result = { content: truncateText(formatCommandOutput(command, details.stdout, details.stderr, details)), details }
      }
      closeCommandLog(result, taskId, (closed) => {
        if (backgroundDetached) notifyBackgroundExit(closed)
        else resolve(closed)
      })
      return result
    }

    const notifyBackgroundExit = (result) => {
      if (!taskId) return
      const existing = getBackgroundTaskRecord(taskId)
      const record = {
        taskId,
        toolCallId: toolCallId || null,
        sessionId: context?.sessionId || null,
        command,
        description,
        cwd,
        outputFile,
        pid: child.pid ?? null,
        startedAt,
        finishedAt: Date.now(),
        status: result.details?.aborted ? 'aborted' : result.details?.timedOut ? 'timed_out' : result.details?.code === 0 ? 'completed' : 'failed',
        code: result.details?.code ?? null,
        signal: result.details?.signal ?? null,
      }
      rememberBackgroundTask({ ...existing, ...record })
      const text = [
        '<task-notification>',
        `Task ${taskId} exited.`,
        `Command: ${command}`,
        `Status: ${record.status}`,
        `Exit code: ${record.code ?? 'unknown'}${record.signal ? `, signal: ${record.signal}` : ''}`,
        result.details?.error ? `Error: ${result.details.error}` : null,
        outputFile ? `Output file: ${outputFile}` : null,
        'Read the output file for the complete stdout and stderr. The process is no longer running.',
        '</task-notification>',
      ].filter(Boolean).join('\n')
      try {
        onBackgroundExit?.({
          taskId,
          sessionId: record.sessionId,
          toolCallId: record.toolCallId,
          outputFile,
          text,
          phase: 'exit',
          tasks: listBackgroundCommandTasks(record.sessionId),
          result,
          details: record,
        })
      } catch {
        return
      }
    }

    const stopChild = (reason, reasonDetail = null) => {
      if (reason === 'timeout') {
        timedOut = true
        if (!timeoutReason) timeoutReason = reasonDetail || 'total'
      }
      if (reason === 'abort') aborted = true
      if (settled || terminating) return false
      terminating = true
      clearIdleTimer()
      void terminateProcessTree(child)
        .catch(() => null)
        .then((killedSignal) => {
          if (settled) return
          child.stdout?.destroy?.()
          child.stderr?.destroy?.()
          finish({
            code: child.exitCode ?? null,
            signal: child.signalCode ?? killedSignal ?? 'SIGTERM',
          })
        })
      return true
    }

    const resetIdleTimer = () => {
      if (idleTimeoutMs == null || settled || terminating) return
      clearIdleTimer()
      idleTimer = setTimeout(() => {
        idleTimer = null
        stopChild('timeout', 'idle')
      }, idleTimeoutMs)
    }

    if (registerKey) registerRunningCommand(registerKey, stopChild)
    if (taskId) {
      rememberBackgroundTask({
        taskId,
        toolCallId: toolCallId || null,
        sessionId: context?.sessionId || null,
        command,
        description,
        cwd,
        outputFile,
        pid: child.pid ?? null,
        startedAt,
        finishedAt: null,
        status: 'running',
        code: null,
        signal: null,
      })
    }

    function onAbort() {
      if (backgroundDetached) return
      stopChild('abort')
    }

    const runningDetails = () => commonDetails({ running: true })

    const emitUpdate = () => {
      updateTimer = null
      if (settled || backgroundDetached || !updatePending || !onUpdate) {
        updatePending = false
        return
      }
      updatePending = false
      const details = runningDetails()
      onUpdate({
        content: [{ type: 'text', text: truncateText(formatCommandOutput(command, details.stdout, details.stderr, details)) }],
        details,
      })
    }
    const flushUpdate = () => {
      if (updateTimer) {
        clearTimeout(updateTimer)
        updateTimer = null
      }
      if (backgroundDetached || !updatePending || !onUpdate) {
        updatePending = false
        return
      }
      updatePending = false
      const details = runningDetails()
      onUpdate({
        content: [{ type: 'text', text: truncateText(formatCommandOutput(command, details.stdout, details.stderr, details)) }],
        details,
      })
    }
    const scheduleUpdate = () => {
      if (settled || backgroundDetached || !onUpdate) return
      updatePending = true
      if (!updateTimer) updateTimer = setTimeout(emitUpdate, 150)
    }
    timer = timeoutMs == null ? null : setTimeout(() => {
      stopChild('timeout', 'total')
    }, timeoutMs)
    resetIdleTimer()

    if (abortSignal?.aborted) onAbort()
    else abortSignal?.addEventListener?.('abort', onAbort, { once: true })

    child.stdout.on('data', (chunk) => {
      if (settled) return
      if (chunk?.length) resetIdleTimer()
      recordStreamText('stdout', stdoutPreviewBuffer, stdoutDecoder.write(chunk))
      if (!backgroundDetached) scheduleUpdate()
    })
    child.stderr.on('data', (chunk) => {
      if (settled) return
      if (chunk?.length) resetIdleTimer()
      recordStreamText('stderr', stderrPreviewBuffer, stderrDecoder.write(chunk))
      if (!backgroundDetached) scheduleUpdate()
    })
    child.on('close', (code, signal) => {
      finish({ code, signal })
    })
    child.on('error', (err) => {
      finish({ error: err })
    })

    if (!runInBackground) return

    backgroundDetached = true
    abortSignal?.removeEventListener?.('abort', onAbort)
    abortSignal = null
    if (updateTimer) {
      clearTimeout(updateTimer)
      updateTimer = null
    }
    updatePending = false
    onUpdate = null
    const started = commonDetails({
      running: true,
      background: true,
      detached: spawnDetached,
      pid: child.pid ?? null,
    })
    try {
      onBackgroundExit?.({
        taskId,
        sessionId: context?.sessionId || null,
        toolCallId: toolCallId || null,
        outputFile,
        phase: 'start',
        tasks: listBackgroundCommandTasks(context?.sessionId),
        details: started,
      })
    } catch {
      void 0
    }
    resolve({
      content: truncateText([
        formatCommandOutput(command, '', '', started),
        '',
        'The command is detached and this call has returned. Keep working in this turn.',
        'The process continues across turns until it exits or you stop it.',
        'stdout and stderr are appended to the output file.',
        'A task-notification is delivered when the process exits; read the output file for the complete output.',
      ].join('\n')),
      details: started,
    })
  })
}
