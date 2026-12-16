import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  abortRunningCommand,
  listBackgroundCommandTasks,
  stopBackgroundCommandTasksForSession,
  toolReadFile,
  toolRunCommand,
} from '../../../server/tools/index.mjs'
import { rememberBackgroundTask } from '../../../server/tools/process-control.mjs'

const tempDirs = []
const createdLogFiles = []

afterEach(async () => {
  await Promise.all(createdLogFiles.splice(0).map((file) => rm(file, { force: true }).catch(() => {})))
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }).catch(() => {})))
})

describe('run_command background execution', () => {
  it('returns immediately, keeps writing the output file, and notifies when the process exits', async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), 'quickforge-bg-'))
    tempDirs.push(cwd)
    const script = "setTimeout(() => { process.stdout.write('started-done'); process.exit(0) }, 250)"
    let notification = null

    const startedAt = Date.now()
    const result = await toolRunCommand({
      command: `node -e ${JSON.stringify(script)}`,
      description: 'background probe',
      run_in_background: true,
      timeoutMs: 1000,
    }, {
      workspaceRoot: cwd,
      sessionId: 'session-background',
      onBackgroundCommandExit: (value) => {
        notification = value
      },
    }, {
      toolCallId: 'tool-background',
      onBackgroundExit: (value) => {
        notification = value
      },
    })
    const returnedIn = Date.now() - startedAt

    expect(returnedIn).toBeLessThan(1000)
    expect(result.details).toMatchObject({
      running: true,
      background: true,
      detached: process.platform !== 'win32',
      toolCallId: 'tool-background',
      timeoutMs: null,
    })
    expect(result.details.taskId).toMatch(/^task_/)
    expect(result.details.outputFile).toMatch(/commands[\\/].+\.log$/)
    expect(result.content).toContain(result.details.outputFile)
    expect(result.content).toContain('task-notification')

    const exited = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('background command did not exit')), 5000)
      const poll = () => {
        if (notification?.phase !== 'exit') {
          setTimeout(poll, 25)
          return
        }
        clearTimeout(timer)
        resolve(notification)
      }
      poll()
    })

    expect(exited).toMatchObject({
      taskId: result.details.taskId,
      sessionId: 'session-background',
      toolCallId: 'tool-background',
      outputFile: result.details.outputFile,
    })
    expect(exited.text).toContain('<task-notification>')
    expect(exited.text).toContain(result.details.outputFile)
    const log = await readFile(result.details.outputFile, 'utf8')
    expect(log).toContain('started-done')
    expect(log).toContain('Command finished.')

    const readBack = await toolReadFile({ path: result.details.outputFile })
    expect(readBack.content).toContain('started-done')
    expect(readBack.details.commandLog).toBe(true)
  })

  it('stops a detached command through the existing tool-call abort', async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), 'quickforge-bg-stop-'))
    tempDirs.push(cwd)
    let notification = null
    const result = await toolRunCommand({
      command: 'node -e "setInterval(() => {}, 1000)"',
      run_in_background: true,
    }, { workspaceRoot: cwd, sessionId: 'session-stop' }, {
      toolCallId: 'tool-stop',
      onBackgroundExit: (value) => {
        notification = value
      },
    })

    expect(abortRunningCommand('tool-stop')).toBe(true)
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('stopped command did not notify')), 5000)
      const poll = () => {
        if (notification?.phase !== 'exit') {
          setTimeout(poll, 25)
          return
        }
        clearTimeout(timer)
        resolve()
      }
      poll()
    })
    expect(notification.details).toMatchObject({ taskId: result.details.taskId, status: 'aborted' })
  })

  it('reports real timing and pid in the exit details and the final result details', async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), 'quickforge-bg-timing-'))
    tempDirs.push(cwd)
    const script = "setTimeout(() => process.exit(0), 50)"
    let notification = null

    const result = await toolRunCommand({
      command: `node -e ${JSON.stringify(script)}`,
      description: 'background timing probe',
      run_in_background: true,
      timeoutMs: 5000,
    }, {
      workspaceRoot: cwd,
      sessionId: 'session-background-timing',
    }, {
      toolCallId: 'tool-background-timing',
      onBackgroundExit: (value) => {
        notification = value
      },
    })

    expect(result.details.running).toBe(true)
    expect(result.details.taskId).toMatch(/^task_/)

    const exited = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timing probe did not exit')), 5000)
      const poll = () => {
        if (notification?.phase !== 'exit') {
          setTimeout(poll, 25)
          return
        }
        clearTimeout(timer)
        resolve(notification)
      }
      poll()
    })

    expect(exited.details).toMatchObject({ status: 'completed', code: 0, signal: null })
    expect(typeof exited.details.startedAt).toBe('number')
    expect(typeof exited.details.finishedAt).toBe('number')
    expect(exited.details.finishedAt).toBeGreaterThanOrEqual(exited.details.startedAt)
    expect(typeof exited.details.pid).toBe('number')

    expect(exited.result.details.startedAt).toBe(exited.details.startedAt)
    expect(typeof exited.result.details.finishedAt).toBe('number')
    expect(typeof exited.result.details.pid).toBe('number')
    expect(exited.result.details.finishedAt - exited.result.details.startedAt)
      .toBe(exited.result.details.durationMs)
  })

  it('keeps a detached background command alive and stops emitting onUpdate after the turn signal aborts', async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), 'quickforge-bg-turn-abort-'))
    tempDirs.push(cwd)
    const ac = new AbortController()
    const onUpdate = vi.fn()
    let exitNotification = null
    const script = 'let n = 0; setInterval(() => { process.stdout.write("tick-" + (++n) + "\\n") }, 40)'
    const sessionId = `session-bg-turn-abort-${Date.now()}`
    const toolCallId = `tool-bg-turn-abort-${Date.now()}`

    const result = await toolRunCommand({
      command: `node -e ${JSON.stringify(script)}`,
      description: 'background survives turn abort',
      run_in_background: true,
    }, {
      workspaceRoot: cwd,
      sessionId,
    }, {
      toolCallId,
      signal: ac.signal,
      onUpdate,
      onBackgroundExit: (value) => {
        if (value?.phase === 'exit') exitNotification = value
      },
    })
    if (result.details.outputFile) createdLogFiles.push(result.details.outputFile)

    const waitForLogMatch = async (pattern, timeoutMs = 4000) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        const content = await readFile(result.details.outputFile, 'utf8').catch(() => '')
        if (pattern.test(content)) return content
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      throw new Error(`Timed out waiting for log pattern ${pattern}`)
    }

    try {
      await waitForLogMatch(/tick-2/)
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(onUpdate).not.toHaveBeenCalled()

      ac.abort()
      const postAbortLog = await waitForLogMatch(/tick-6/)
      expect(postAbortLog).toContain('tick-6')
      expect(exitNotification).toBeNull()
      expect(listBackgroundCommandTasks(sessionId).map((task) => task.taskId)).toContain(result.details.taskId)
      expect(onUpdate).not.toHaveBeenCalled()

      expect(abortRunningCommand(toolCallId)).toBe(true)
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('background command did not stop after explicit abort')), 5000)
        const poll = () => {
          if (exitNotification?.phase !== 'exit') {
            setTimeout(poll, 25)
            return
          }
          clearTimeout(timer)
          resolve()
        }
        poll()
      })
      expect(exitNotification.details).toMatchObject({ taskId: result.details.taskId, status: 'aborted' })
      expect(onUpdate).not.toHaveBeenCalled()
    } finally {
      abortRunningCommand(toolCallId)
      if (result.details.pid) {
        try { process.kill(result.details.pid, 'SIGKILL') } catch { void 0 }
      }
    }
  }, 15_000)

  it('stops a background command without toolCallId via stopBackgroundCommandTasksForSession and reports exact stopped count', async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), 'quickforge-bg-no-id-'))
    tempDirs.push(cwd)
    const sessionId = `session-bg-no-id-${Date.now()}`
    const staleTaskId = `task-stale-${Date.now()}`
    let exitNotification = null

    rememberBackgroundTask({
      taskId: staleTaskId,
      toolCallId: null,
      sessionId,
      command: 'stale-unregistered',
      description: '',
      outputFile: null,
      pid: null,
      startedAt: Date.now(),
      finishedAt: null,
      status: 'running',
      code: null,
      signal: null,
    })

    const result = await toolRunCommand({
      command: 'node -e "setInterval(() => {}, 1000)"',
      description: 'background without toolCallId',
      run_in_background: true,
    }, {
      workspaceRoot: cwd,
      sessionId,
    }, {
      onBackgroundExit: (value) => {
        if (value?.phase === 'exit') exitNotification = value
      },
    })
    if (result.details.outputFile) createdLogFiles.push(result.details.outputFile)

    try {
      expect(result.details.taskId).toMatch(/^task_/)
      expect(result.details.toolCallId).toBeUndefined()

      const firstStopped = stopBackgroundCommandTasksForSession(sessionId)
      expect(firstStopped).toBe(1)

      const secondStoppedWhileTerminating = stopBackgroundCommandTasksForSession(sessionId)
      expect(secondStoppedWhileTerminating).toBe(0)

      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('background command without toolCallId did not exit')), 5000)
        const poll = () => {
          if (exitNotification?.phase !== 'exit') {
            setTimeout(poll, 25)
            return
          }
          clearTimeout(timer)
          resolve()
        }
        poll()
      })
      expect(exitNotification.details).toMatchObject({ taskId: result.details.taskId, status: 'aborted' })
      expect(stopBackgroundCommandTasksForSession(sessionId)).toBe(0)
    } finally {
      rememberBackgroundTask({
        taskId: staleTaskId,
        toolCallId: null,
        sessionId,
        command: 'stale-unregistered',
        description: '',
        outputFile: null,
        pid: null,
        startedAt: Date.now(),
        finishedAt: Date.now(),
        status: 'completed',
        code: 0,
        signal: null,
      })
      if (result.details.pid) {
        try { process.kill(result.details.pid, 'SIGKILL') } catch { void 0 }
      }
    }
  }, 15_000)
})
