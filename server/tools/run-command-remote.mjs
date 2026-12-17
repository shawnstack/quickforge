import { randomUUID } from 'node:crypto'
import { truncateText, getToolWorkspaceRoot } from '../utils/workspace.mjs'
import { buildChildProcessEnv } from '../runtime-info.mjs'
import {
  registerRunningCommand,
  unregisterRunningCommand,
  getBackgroundTaskRecord,
  rememberBackgroundTask,
  listBackgroundCommandTasks,
} from './process-control.mjs'
import {
  COMMAND_PREVIEW_LINES,
  COMMAND_PREVIEW_TOTAL_CHARS,
  balanceCommandPreviews,
  createCommandLogStream,
  createPreviewBuffer,
  formatCommandOutput,
  formatDurationMs,
  writeCommandLog,
} from './run-command-output.mjs'

function buildRemoteCommandEnv(context) {
  const base = {
    QUICKFORGE_SESSION_ID: context?.sessionId || '',
    QUICKFORGE_PROJECT_ID: context?.projectId || context?.project?.id || '',
    QUICKFORGE_WORKSPACE_ROOT: getToolWorkspaceRoot(context) || '',
    QUICKFORGE_REMOTE_HOST: context?.remote?.hostName || context?.remote?.hostId || '',
  }
  if (context?.remote?.forwardLocalApi === true) {
    const apiEnv = buildChildProcessEnv({
      sessionId: base.QUICKFORGE_SESSION_ID,
      projectId: base.QUICKFORGE_PROJECT_ID,
      workspaceRoot: base.QUICKFORGE_WORKSPACE_ROOT,
    }, {})
    return {
      ...base,
      ...apiEnv,
    }
  }
  return base
}

/** Execute run_command on a remote SSH host via qf-remote with streaming, logs, and reconnectable background tasks. */
export async function runRemoteSshCommand({
  command,
  description,
  runInBackground,
  timeoutMs,
  idleTimeoutMs,
  context,
  runtime = {},
}) {
  const backend = context.backend
  const cwd = getToolWorkspaceRoot(context)
  const startedAt = Date.now()
  const toolCallId = runtime.toolCallId
  const abortSignal = runtime.signal ?? null
  const onUpdate = runtime.onUpdate ?? null
  const onBackgroundExit = runtime.onBackgroundExit ?? null
  let logStream = null
  let outputFile = null
  let logError = null

  const createBaseDetails = (extra = {}) => ({
    command,
    description,
    project: context?.project,
    remote: context?.remote,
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

  if (abortSignal?.aborted) {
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

  try {
    const log = await createCommandLogStream(command, {
      cwd: `[ssh:${context?.remote?.hostName || context?.remote?.hostId}] ${cwd}`,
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

  const closeCommandLog = (result, activeTaskId) => new Promise((resolve) => {
    if (!logStream) {
      resolve(result)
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
    logStream.close(() => resolve(result), footer)
  })

  const stdoutPreview = createPreviewBuffer(COMMAND_PREVIEW_LINES, COMMAND_PREVIEW_TOTAL_CHARS)
  const stderrPreview = createPreviewBuffer(COMMAND_PREVIEW_LINES, COMMAND_PREVIEW_TOTAL_CHARS)
  const buildBalancedPreview = () => {
    const balanced = balanceCommandPreviews(stdoutPreview.text(), stderrPreview.text(), COMMAND_PREVIEW_TOTAL_CHARS)
    const stdoutTruncated = stdoutPreview.truncated || balanced.stdoutTruncated
    const stderrTruncated = stderrPreview.truncated || balanced.stderrTruncated
    return {
      stdout: balanced.stdout,
      stderr: balanced.stderr,
      stdoutTruncated,
      stderrTruncated,
      truncated: stdoutTruncated || stderrTruncated,
    }
  }
  let lastProgressAt = 0

  const emitProgress = (force = false) => {
    if (!onUpdate) return
    const now = Date.now()
    if (!force && now - lastProgressAt < 120) return
    lastProgressAt = now
    const balanced = buildBalancedPreview()
    const details = createBaseDetails({
      running: true,
      stdout: balanced.stdout,
      stderr: balanced.stderr,
      stdoutTruncated: balanced.stdoutTruncated,
      stderrTruncated: balanced.stderrTruncated,
      truncated: balanced.truncated,
      durationMs: now - startedAt,
    })
    onUpdate({
      content: [{ type: 'text', text: truncateText(formatCommandOutput(command, details.stdout, details.stderr, details)) }],
      details,
    })
  }

  if (runInBackground) {
    const taskId = `task_${randomUUID().slice(0, 12)}`
    const controlKey = toolCallId || taskId
    let settled = false
    const record = {
      taskId,
      toolCallId: toolCallId || null,
      sessionId: context?.sessionId || null,
      command,
      description,
      cwd,
      outputFile,
      pid: null,
      startedAt,
      finishedAt: null,
      status: 'running',
      code: null,
      signal: null,
      remoteHostId: context?.remote?.hostId,
    }
    rememberBackgroundTask(record)

    let bgHandle
    try {
      bgHandle = await backend.execCommand({
        command,
        cwd,
        description,
        sessionId: context?.sessionId || null,
        taskId,
        env: buildRemoteCommandEnv(context),
        runInBackground: true,
      }, {
        onOutput: (streamName, text) => {
          if (streamName === 'stderr') {
            stderrPreview.append(text)
            if (logStream && !logError) writeCommandLog(logStream, 'stderr', text)
          } else {
            stdoutPreview.append(text)
            if (logStream && !logError) writeCommandLog(logStream, 'stdout', text)
          }
        },
        onExit: (exitInfo = {}) => {
          if (settled) return
          settled = true
          unregisterRunningCommand(controlKey)
          const finishedAt = Date.now()
          const durationMs = exitInfo.durationMs ?? (finishedAt - startedAt)
          const isAborted = Boolean(exitInfo.aborted)
          const isTimedOut = Boolean(exitInfo.timedOut)
          const status = isAborted
            ? 'aborted'
            : isTimedOut
              ? 'timed_out'
              : exitInfo.code === 0
                ? 'completed'
                : 'failed'
          const existing = getBackgroundTaskRecord(taskId)
          const updatedRecord = {
            ...existing,
            ...record,
            pid: record.pid ?? exitInfo.pid ?? null,
            finishedAt,
            status,
            code: exitInfo.code ?? null,
            signal: exitInfo.signal ?? null,
          }
          rememberBackgroundTask(updatedRecord)
          const balanced = buildBalancedPreview()
          const exitDetails = createBaseDetails({
            running: false,
            background: false,
            taskId,
            pid: updatedRecord.pid,
            code: updatedRecord.code,
            signal: updatedRecord.signal,
            timedOut: isTimedOut,
            aborted: isAborted,
            startedAt,
            finishedAt,
            durationMs,
            stdout: balanced.stdout,
            stderr: balanced.stderr,
            stdoutTruncated: balanced.stdoutTruncated,
            stderrTruncated: balanced.stderrTruncated,
            truncated: balanced.truncated,
            ...(exitInfo.error ? { error: exitInfo.error } : {}),
          })
          const exitResult = {
            content: truncateText(formatCommandOutput(command, exitDetails.stdout, exitDetails.stderr, exitDetails)),
            details: exitDetails,
            ...(exitInfo.error ? { isError: true } : {}),
          }
          const text = [
            '<task-notification>',
            `Task ${taskId} exited.`,
            `Command: ${command}`,
            `Status: ${updatedRecord.status}`,
            `Exit code: ${updatedRecord.code ?? 'unknown'}${updatedRecord.signal ? `, signal: ${updatedRecord.signal}` : ''}`,
            exitInfo.error ? `Error: ${exitInfo.error}` : null,
            outputFile ? `Output file: ${outputFile}` : null,
            'Read the output file for the complete stdout and stderr. The process is no longer running.',
            '</task-notification>',
          ].filter(Boolean).join('\n')
          void closeCommandLog(exitResult, taskId).then((closed) => {
            try {
              onBackgroundExit?.({
                taskId,
                sessionId: updatedRecord.sessionId,
                toolCallId: updatedRecord.toolCallId,
                outputFile,
                text,
                phase: 'exit',
                tasks: listBackgroundCommandTasks(updatedRecord.sessionId),
                result: closed,
                details: updatedRecord,
                code: updatedRecord.code,
                signal: updatedRecord.signal,
                aborted: isAborted,
                durationMs,
                status: updatedRecord.status,
                stdout: balanced.stdout,
                stderr: balanced.stderr,
              })
            } catch {
              return
            }
          })
        },
      })
    } catch (error) {
      settled = true
      unregisterRunningCommand(controlKey)
      rememberBackgroundTask({
        ...record,
        finishedAt: Date.now(),
        status: 'failed',
      })
      await closeCommandLog({
        content: '',
        details: createBaseDetails({
          running: false,
          background: false,
          taskId,
          durationMs: Date.now() - startedAt,
          error: error?.message || String(error),
        }),
      }, taskId)
      throw error
    }

    record.pid = bgHandle.pid ?? null
    if (!settled) {
      rememberBackgroundTask(record)
      registerRunningCommand(controlKey, () => {
        void bgHandle.stop().catch(() => {})
        return true
      })
    }

    const details = createBaseDetails({
      running: true,
      background: true,
      taskId,
      pid: record.pid,
      durationMs: Date.now() - startedAt,
    })
    try {
      onBackgroundExit?.({
        taskId,
        sessionId: context?.sessionId || null,
        toolCallId: toolCallId || null,
        outputFile,
        phase: 'start',
        tasks: listBackgroundCommandTasks(context?.sessionId),
        details,
      })
    } catch {
      void 0
    }
    const summaryLines = [
      `Command: ${command}`,
      description ? `Description: ${description}` : null,
      `Remote host: ${context?.remote?.hostName || context?.remote?.hostId}`,
      'Status: running in background on remote daemon',
      `CWD: ${cwd}`,
      outputFile ? `Full output: ${outputFile}` : null,
      `Background task: ${taskId}`,
      '',
      'The remote daemon owns this process; it survives transient SSH disconnects and will notify on completion.',
    ].filter((line) => line !== null).join('\n')
    return { content: truncateText(summaryLines), details }
  }

  const runController = new AbortController()
  const onParentAbort = () => runController.abort()
  abortSignal?.addEventListener('abort', onParentAbort, { once: true })
  if (toolCallId) {
    registerRunningCommand(toolCallId, () => {
      runController.abort()
      return true
    })
  }

  try {
    emitProgress(true)
    const res = await backend.execCommand({
      command,
      cwd,
      description,
      timeoutMs,
      idleTimeoutMs,
      env: buildRemoteCommandEnv(context),
      runInBackground: false,
    }, {
      signal: runController.signal,
      onOutput: (streamName, text) => {
        if (streamName === 'stderr') {
          stderrPreview.append(text)
          if (logStream && !logError) writeCommandLog(logStream, 'stderr', text)
        } else {
          stdoutPreview.append(text)
          if (logStream && !logError) writeCommandLog(logStream, 'stdout', text)
        }
        emitProgress(false)
      },
    })

    const balanced = buildBalancedPreview()
    const details = createBaseDetails({
      running: false,
      pid: res.pid ?? null,
      code: res.code ?? null,
      signal: res.signal ?? null,
      timedOut: Boolean(res.timedOut),
      timeoutReason: res.timeoutReason ?? null,
      aborted: Boolean(res.aborted),
      durationMs: res.durationMs ?? (Date.now() - startedAt),
      stdout: balanced.stdout || res.stdout || '',
      stderr: balanced.stderr || res.stderr || '',
      stdoutTruncated: balanced.stdoutTruncated || Boolean(res.stdoutTruncated),
      stderrTruncated: balanced.stderrTruncated || Boolean(res.stderrTruncated),
      truncated: balanced.truncated || Boolean(res.stdoutTruncated || res.stderrTruncated),
    })
    const result = {
      content: truncateText(formatCommandOutput(command, details.stdout, details.stderr, details)),
      details,
    }
    return await closeCommandLog(result, null)
  } catch (error) {
    const isAborted = error?.name === 'AbortError' || error?.code === 'ABORT_ERR' || runController.signal.aborted
    const balanced = buildBalancedPreview()
    const details = createBaseDetails({
      running: false,
      pid: null,
      code: null,
      signal: isAborted ? 'SIGTERM' : null,
      aborted: isAborted,
      durationMs: Date.now() - startedAt,
      stdout: balanced.stdout,
      stderr: balanced.stderr || (isAborted ? 'Command aborted.' : (error?.message || String(error))),
      stdoutTruncated: balanced.stdoutTruncated,
      stderrTruncated: balanced.stderrTruncated,
      truncated: balanced.truncated,
    })
    const result = {
      content: truncateText(formatCommandOutput(command, details.stdout, details.stderr, details)),
      details,
    }
    return await closeCommandLog(result, null)
  } finally {
    abortSignal?.removeEventListener('abort', onParentAbort)
    if (toolCallId) unregisterRunningCommand(toolCallId)
  }
}
