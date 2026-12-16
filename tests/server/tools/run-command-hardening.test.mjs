import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createBoundedCommandLog,
  createCommandStreamDecoder,
  createPreviewBuffer,
  resolveCommandTimeouts,
  toolRunCommand,
} from '../../../server/tools/run-command.mjs'
import { runWorkflowTool } from '../../../server/agent-workflow-tools.mjs'
import {
  abortRunningCommand,
  getBackgroundTaskRecord,
  listBackgroundCommandTasks,
  rememberBackgroundTask,
} from '../../../server/tools/process-control.mjs'
import { wrapToolDefinition } from '../../../server/tool-wiring.mjs'
import { workspaceTools } from '../../../server/tools/definitions.mjs'

const tempDirs = []
const createdLogFiles = []

afterEach(async () => {
  await Promise.all(createdLogFiles.splice(0).map((file) => fs.rm(file, { force: true }).catch(() => {})))
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true }).catch(() => {})))
})

async function makeTempDir(prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

describe('run_command hardening', () => {
  it('propagates isError through wrapToolDefinition when spawn fails while keeping details', async () => {
    const missingCwd = path.join(os.tmpdir(), `qf-missing-cwd-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    const definition = workspaceTools.find((tool) => tool.name === 'run_command')
    const wrapped = wrapToolDefinition(definition, { workspaceRoot: missingCwd })

    const failed = await wrapped.execute('call-missing-cwd', { command: 'node -v' })
    if (failed.details?.outputFile) createdLogFiles.push(failed.details.outputFile)
    expect(failed.isError).toBe(true)
    expect(failed.details?.error).toBeTruthy()
    expect(failed.details?.toolCallId).toBe('call-missing-cwd')

    const cwd = await makeTempDir('qf-wrap-ok-')
    const okWrapped = wrapToolDefinition(definition, { workspaceRoot: cwd })
    const ok = await okWrapped.execute('call-ok', { command: 'node -e "process.stdout.write(\'ok\')"' })
    if (ok.details?.outputFile) createdLogFiles.push(ok.details.outputFile)
    expect(ok.isError).toBeUndefined()
    expect(ok.details?.code).toBe(0)
  })

  it('evicts finished background tasks beyond the cap without dropping still-running tasks', () => {
    const sessionId = `session-evict-${Date.now()}`
    const runningTaskId = `task-running-${Date.now()}`
    rememberBackgroundTask({
      taskId: runningTaskId,
      toolCallId: `tool-${runningTaskId}`,
      sessionId,
      command: 'dev-server',
      description: 'long running server',
      outputFile: null,
      pid: 12345,
      startedAt: Date.now() - 10_000,
      finishedAt: null,
      status: 'running',
      code: null,
      signal: null,
    })

    const firstFinishedId = `task-finished-0-${Date.now()}`
    for (let index = 0; index < 210; index += 1) {
      rememberBackgroundTask({
        taskId: index === 0 ? firstFinishedId : `task-finished-${index}-${Date.now()}`,
        toolCallId: `tool-fin-${index}`,
        sessionId,
        command: `job-${index}`,
        description: '',
        outputFile: null,
        pid: 20_000 + index,
        startedAt: Date.now() + index,
        finishedAt: Date.now() + index + 1,
        status: 'completed',
        code: 0,
        signal: null,
      })
    }

    expect(getBackgroundTaskRecord(runningTaskId)?.status).toBe('running')
    expect(listBackgroundCommandTasks(sessionId).map((task) => task.taskId)).toContain(runningTaskId)
    expect(getBackgroundTaskRecord(firstFinishedId)).toBeUndefined()

    rememberBackgroundTask({
      ...getBackgroundTaskRecord(runningTaskId),
      status: 'completed',
      finishedAt: Date.now(),
      code: 0,
    })
    expect(listBackgroundCommandTasks(sessionId)).toEqual([])
  })

  it('creates unique log files for concurrent calls without toolCallId and omits legacy detail aliases', async () => {
    const cwd = await makeTempDir('qf-log-unique-')
    const [first, second] = await Promise.all([
      toolRunCommand({ command: 'node -e "process.stdout.write(\'one\')"' }, { workspaceRoot: cwd }),
      toolRunCommand({ command: 'node -e "process.stdout.write(\'two\')"' }, { workspaceRoot: cwd }),
    ])
    if (first.details.outputFile) createdLogFiles.push(first.details.outputFile)
    if (second.details.outputFile) createdLogFiles.push(second.details.outputFile)

    expect(first.details.outputFile).toBeTruthy()
    expect(second.details.outputFile).toBeTruthy()
    expect(first.details.outputFile).not.toBe(second.details.outputFile)
    expect(first.details.logError).toBeNull()
    expect(second.details.logError).toBeNull()
    expect(await fs.readFile(first.details.outputFile, 'utf8')).toContain('one')
    expect(await fs.readFile(second.details.outputFile, 'utf8')).toContain('two')

    for (const legacyKey of ['stdout_preview', 'stderr_preview', 'stdout_truncated', 'stderr_truncated', 'outputTruncated']) {
      expect(Object.prototype.hasOwnProperty.call(first.details, legacyKey)).toBe(false)
    }

    const controller = new AbortController()
    controller.abort()
    const abortedBeforeStart = await toolRunCommand(
      { command: 'node -v' },
      { workspaceRoot: cwd },
      { signal: controller.signal },
    )
    for (const legacyKey of ['stdout_preview', 'stderr_preview', 'stdout_truncated', 'stderr_truncated', 'outputTruncated']) {
      expect(Object.prototype.hasOwnProperty.call(abortedBeforeStart.details, legacyKey)).toBe(false)
    }
  })

  it('settles bounded command log close immediately when the underlying stream errors or is destroyed', async () => {
    const stream = new EventEmitter()
    stream.destroyed = false
    stream.writableEnded = false
    stream.chunks = []
    stream.write = (chunk) => {
      stream.chunks.push(String(chunk))
    }
    stream.end = () => {
      stream.emit('error', new Error('disk full'))
    }

    const log = createBoundedCommandLog(stream, 100)
    log.write('hello')
    let closedCount = 0
    await new Promise((resolve) => {
      log.close(() => {
        closedCount += 1
        resolve()
      }, '\nfooter\n')
    })
    expect(closedCount).toBe(1)

    const brokenStream = {
      destroyed: true,
      writableEnded: false,
      chunks: [],
      write(chunk) { this.chunks.push(chunk) },
      end() { throw new Error('should not call end on destroyed stream') },
    }
    const brokenLog = createBoundedCommandLog(brokenStream, 100)
    brokenLog.markErrored()
    brokenLog.write('ignored')
    expect(brokenStream.chunks).toEqual([])
    let brokenClosed = false
    await new Promise((resolve) => {
      brokenLog.close(() => {
        brokenClosed = true
        resolve()
      }, '\nfooter\n')
    })
    expect(brokenClosed).toBe(true)
  })

  it('includes Error details in background task-notification when spawn fails', async () => {
    const missingCwd = path.join(os.tmpdir(), `qf-bg-missing-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    let exitNotice = null

    const started = await toolRunCommand(
      { command: 'node -v', run_in_background: true },
      { workspaceRoot: missingCwd, sessionId: 'session-bg-error' },
      {
        toolCallId: 'tool-bg-error',
        onBackgroundExit: (notice) => {
          if (notice.phase === 'exit') exitNotice = notice
        },
      },
    )
    if (started.details.outputFile) createdLogFiles.push(started.details.outputFile)

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('expected background spawn error notice')), 5000)
      const poll = () => {
        if (exitNotice) {
          clearTimeout(timer)
          resolve()
          return
        }
        setTimeout(poll, 20)
      }
      poll()
    })

    expect(exitNotice.details.status).toBe('failed')
    expect(exitNotice.result.isError).toBe(true)
    expect(exitNotice.text).toContain('Error: ')
  })

  it('stops a foreground command cleanly via abortRunningCommand', async () => {
    const cwd = await makeTempDir('qf-fg-abort-')
    const pending = toolRunCommand(
      { command: 'node -e "setInterval(() => {}, 1000)"', timeoutMs: 30_000 },
      { workspaceRoot: cwd },
      { toolCallId: 'tool-fg-abort-probe' },
    )
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(abortRunningCommand('tool-fg-abort-probe')).toBe(true)

    const result = await pending
    if (result.details.outputFile) createdLogFiles.push(result.details.outputFile)
    expect(result.details.aborted).toBe(true)
    expect(result.details.running).toBe(false)
  }, 15_000)

  it('decodes split UTF-8 bytes without corruption and falls back to GB18030 on Windows', () => {
    const utf8Text = '你好世界🚀测试'
    const utf8Bytes = Buffer.from(utf8Text, 'utf8')

    for (const platform of ['linux', 'win32']) {
      const decoder = createCommandStreamDecoder(platform)
      let decoded = ''
      for (let i = 0; i < utf8Bytes.length; i += 1) {
        decoded += decoder.write(utf8Bytes.subarray(i, i + 1))
      }
      decoded += decoder.end()
      expect(decoded).toBe(utf8Text)
    }

    const gbkBytes = Buffer.from([0xB2, 0xBB, 0xCA, 0xC7, 0xC4, 0xDA, 0xB2, 0xBF, 0xBB, 0xF2, 0xCD, 0xE2, 0xB2, 0xBF, 0xC3, 0xFC, 0xC1, 0xEE])
    const winDecoder = createCommandStreamDecoder('win32')
    const decodedWhole = winDecoder.write(gbkBytes) + winDecoder.end()
    expect(decodedWhole).toBe('不是内部或外部命令')

    const splitWinDecoder = createCommandStreamDecoder('win32')
    const decodedSplit =
      splitWinDecoder.write(gbkBytes.subarray(0, 5))
      + splitWinDecoder.write(gbkBytes.subarray(5, 11))
      + splitWinDecoder.write(gbkBytes.subarray(11))
      + splitWinDecoder.end()
    expect(decodedSplit).toBe('不是内部或外部命令')
  })

  it('folds carriage-return progress overwrites and handles split CRLF in preview buffer', () => {
    const progress = createPreviewBuffer(200, 100)
    progress.append('Downloading 10%\rDownloading 50%\r')
    expect(progress.text()).toBe('Downloading 50%')
    progress.append('Downloading 100%\nDone')
    expect(progress.text()).toBe('Downloading 100%\nDone')
    expect(progress.truncated).toBe(false)

    const splitCrlf = createPreviewBuffer(200, 100)
    splitCrlf.append('line-1\r')
    splitCrlf.append('\nline-2\r\nline-3')
    expect(splitCrlf.text()).toBe('line-1\nline-2\nline-3')

    const boundedLines = createPreviewBuffer(3, 100)
    boundedLines.append('a\nb\nc\nd\ne')
    expect(boundedLines.text()).toBe('c\nd\ne')
    expect(boundedLines.truncated).toBe(true)

    const boundedChars = createPreviewBuffer(200, 5)
    boundedChars.append('abc\ndef')
    expect(boundedChars.text()).toBe('c\ndef')
    expect(boundedChars.truncated).toBe(true)
  })

  it('normalizes timeoutMs and idleTimeoutMs safely without collapsing null/zero/empty to 1s', () => {
    expect(resolveCommandTimeouts({})).toEqual({ timeoutMs: 600_000, idleTimeoutMs: 300_000 })
    for (const invalid of [undefined, null, '', 0, -50, false, true, 'not-a-number']) {
      expect(resolveCommandTimeouts({ timeoutMs: invalid })).toEqual({ timeoutMs: 600_000, idleTimeoutMs: 300_000 })
    }
    expect(resolveCommandTimeouts({ timeoutMs: 500 })).toEqual({ timeoutMs: 1000, idleTimeoutMs: null })
    expect(resolveCommandTimeouts({ timeoutMs: 99_999_999 })).toEqual({ timeoutMs: 3_600_000, idleTimeoutMs: 300_000 })
    expect(resolveCommandTimeouts({ idleTimeoutMs: 0 })).toEqual({ timeoutMs: 600_000, idleTimeoutMs: null })
    expect(resolveCommandTimeouts({ timeoutMs: 20_000, idleTimeoutMs: 2000 })).toEqual({ timeoutMs: 20_000, idleTimeoutMs: 2000 })
    expect(resolveCommandTimeouts({ timeoutMs: 20_000, idleTimeoutMs: 20_000 })).toEqual({ timeoutMs: 20_000, idleTimeoutMs: null })
    expect(resolveCommandTimeouts({ run_in_background: true, timeoutMs: 5000, idleTimeoutMs: 1000 })).toEqual({ timeoutMs: null, idleTimeoutMs: null })
  })

  it('triggers idle timeout when a foreground command produces no output and records timeoutReason', async () => {
    const cwd = await makeTempDir('qf-idle-timeout-')
    const result = await toolRunCommand(
      { command: 'node -e "setTimeout(() => {}, 10000)"', timeoutMs: 15_000, idleTimeoutMs: 1000 },
      { workspaceRoot: cwd },
      { toolCallId: 'tool-idle-timeout' },
    )
    if (result.details.outputFile) createdLogFiles.push(result.details.outputFile)

    expect(result.details.timedOut).toBe(true)
    expect(result.details.timeoutReason).toBe('idle')
    expect(result.details.idleTimeoutMs).toBe(1000)
    expect(result.content).toContain('timed out: no output')
    expect(result.content).toContain('Idle timeout: 1s (1000ms)')
    const log = await fs.readFile(result.details.outputFile, 'utf8')
    expect(log).toContain('Timeout reason: idle')
  }, 15_000)

  it('resets the idle timeout on continuous output and allows disabling it with idleTimeoutMs=0', async () => {
    const cwd = await makeTempDir('qf-idle-reset-')
    const noisyScript = 'let n = 0; const t = setInterval(() => { process.stdout.write("tick-" + (++n) + "\\n"); if (n >= 5) { clearInterval(t); process.exit(0) } }, 300)'
    const noisy = await toolRunCommand(
      { command: `node -e ${JSON.stringify(noisyScript)}`, timeoutMs: 15_000, idleTimeoutMs: 1000 },
      { workspaceRoot: cwd },
      { toolCallId: 'tool-idle-reset' },
    )
    if (noisy.details.outputFile) createdLogFiles.push(noisy.details.outputFile)
    expect(noisy.details.code).toBe(0)
    expect(noisy.details.timedOut).toBe(false)
    expect(noisy.details.timeoutReason).toBeNull()
    expect(noisy.details.stdout).toContain('tick-5')

    const silent = await toolRunCommand(
      { command: 'node -e "setTimeout(() => { process.stdout.write(\'done\'); process.exit(0) }, 1300)"', timeoutMs: 10_000, idleTimeoutMs: 0 },
      { workspaceRoot: cwd },
      { toolCallId: 'tool-idle-disabled' },
    )
    if (silent.details.outputFile) createdLogFiles.push(silent.details.outputFile)
    expect(silent.details.code).toBe(0)
    expect(silent.details.timedOut).toBe(false)
    expect(silent.details.idleTimeoutMs).toBeNull()
    expect(silent.details.stdout).toContain('done')
  }, 15_000)

  it('treats timedOut and aborted run_command results as workflow tool failures', async () => {
    const parentSession = { sessionId: 'wf-session', accessMode: 'full-access' }
    const timedOutToolset = new Map([[
      'run_command',
      {
        name: 'run_command',
        execute: async () => ({
          content: [{ type: 'text', text: 'Exit code: null, signal: SIGKILL (timed out: no output)' }],
          details: { timedOut: true, timeoutReason: 'idle' },
        }),
      },
    ]])
    await expect(runWorkflowTool(parentSession, timedOutToolset, 'wf-call-1', {
      name: 'run_command',
      args: { command: 'sleep 10' },
    })).rejects.toThrow(/timed out/)

    const abortedToolset = new Map([[
      'run_command',
      {
        name: 'run_command',
        execute: async () => ({
          content: [{ type: 'text', text: 'Exit code: null, signal: SIGTERM (aborted)' }],
          details: { aborted: true },
        }),
      },
    ]])
    await expect(runWorkflowTool(parentSession, abortedToolset, 'wf-call-2', {
      name: 'run_command',
      args: { command: 'sleep 10' },
    })).rejects.toThrow(/aborted/)
  })

  it('does not spawn a child process and closes the log stream when aborted during log setup', async () => {
    const cwd = await makeTempDir('qf-abort-log-window-')
    const markerFile = path.join(cwd, 'spawned.txt')
    const controller = new AbortController()
    const command = `node -e ${JSON.stringify(`require('node:fs').writeFileSync(${JSON.stringify(markerFile)}, 'ran')`)}`

    const pending = toolRunCommand(
      { command },
      { workspaceRoot: cwd },
      { toolCallId: 'tool-abort-log-window', signal: controller.signal },
    )
    controller.abort()

    const result = await pending
    if (result.details.outputFile) createdLogFiles.push(result.details.outputFile)

    expect(result.details.aborted).toBe(true)
    expect(result.details.pid).toBeNull()
    expect(result.details.outputFile).toBeTruthy()
    const log = await fs.readFile(result.details.outputFile, 'utf8')
    expect(log).toContain('Command finished.')

    await new Promise((resolve) => setTimeout(resolve, 200))
    await expect(fs.stat(markerFile)).rejects.toThrow()

    await fs.unlink(result.details.outputFile)
    const reopened = await fs.open(result.details.outputFile, 'w')
    await reopened.close()
  })

  it('closes the log stream without leaking file descriptors when spawn throws synchronously', async () => {
    const cwd = await makeTempDir('qf-sync-spawn-throw-')
    const result = await toolRunCommand(
      { command: 'echo invalid\0command' },
      { workspaceRoot: cwd },
      { toolCallId: 'tool-sync-spawn-throw' },
    )
    if (result.details?.outputFile) createdLogFiles.push(result.details.outputFile)

    expect(result.isError).toBe(true)
    expect(result.details.error).toBeTruthy()
    expect(result.details.pid).toBeNull()
    expect(result.details.outputFile).toBeTruthy()
    const log = await fs.readFile(result.details.outputFile, 'utf8')
    expect(log).toContain('Command finished.')

    await new Promise((resolve) => setTimeout(resolve, 50))
    await fs.unlink(result.details.outputFile)
    const reopened = await fs.open(result.details.outputFile, 'w')
    await reopened.close()
  })
})
