import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toolRunCommand } from '../../../server/tools/run-command.mjs'

const { killPhases } = vi.hoisted(() => ({ killPhases: [] }))

vi.mock('../../../server/utils/process-tree.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    terminateProcessTree: (child) => {
      const pid = child?.pid ?? null
      killPhases.push({ phase: 'grace', pid })
      sendSignal(pid, 'grace')
      const timer = setTimeout(() => {
        killPhases.push({ phase: 'force', pid })
        sendSignal(pid, 'force')
      }, 50)
      timer.unref?.()
      return Promise.resolve()
    },
  }
})

const tempDirs = []
const leftoverPids = []

function sendSignal(pid, phase) {
  if (!pid) return
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(pid), '/T', ...(phase === 'force' ? ['/F'] : [])], {
        stdio: 'ignore',
        windowsHide: true,
      })
      return
    }
    process.kill(-pid, phase === 'force' ? 'SIGKILL' : 'SIGTERM')
  } catch {
    try { process.kill(pid, phase === 'force' ? 'SIGKILL' : 'SIGTERM') } catch { /* already gone */ }
  }
}

async function waitForPhase(phase, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (killPhases.some((entry) => entry.phase === phase)) return true
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return false
}

const SLOW_COMMAND = 'node -e "setTimeout(() => process.exit(0), 5000)"'

beforeEach(() => {
  killPhases.length = 0
})

afterEach(async () => {
  for (const pid of leftoverPids.splice(0)) sendSignal(pid, 'force')
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }).catch(() => {})))
})

describe('run_command process-tree kill fallback', () => {
  it('escalates to SIGKILL after a timeout even though cleanup ran in the same tick', async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), 'qf-kill-timeout-'))
    tempDirs.push(cwd)

    const result = await toolRunCommand(
      { command: SLOW_COMMAND, description: 'kill fallback timeout probe', timeoutMs: 1000 },
      { workspaceRoot: cwd },
      { toolCallId: 'tool-kill-timeout' },
    )
    const pid = result.details.pid
    leftoverPids.push(pid)

    expect(result.details.timedOut).toBe(true)
    expect(result.details.signal).toBe('SIGTERM')
    expect(typeof pid).toBe('number')
    expect(killPhases[0]).toEqual({ phase: 'grace', pid })

    expect(await waitForPhase('force')).toBe(true)
    expect(killPhases).toEqual([
      { phase: 'grace', pid },
      { phase: 'force', pid },
    ])
  }, 30_000)

  it('escalates to SIGKILL after an abort, not just the grace signal', async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), 'qf-kill-abort-'))
    tempDirs.push(cwd)
    const controller = new AbortController()

    const pending = toolRunCommand(
      { command: SLOW_COMMAND, description: 'kill fallback abort probe', timeoutMs: 60_000 },
      { workspaceRoot: cwd },
      { toolCallId: 'tool-kill-abort', signal: controller.signal },
    )
    await new Promise((resolve) => setTimeout(resolve, 100))
    controller.abort()
    const result = await pending
    const pid = result.details.pid
    leftoverPids.push(pid)

    expect(result.details.aborted).toBe(true)
    expect(result.details.signal).toBe('SIGTERM')
    expect(killPhases[0]).toEqual({ phase: 'grace', pid })
    expect(await waitForPhase('force')).toBe(true)
    expect(killPhases).toEqual([
      { phase: 'grace', pid },
      { phase: 'force', pid },
    ])
  }, 30_000)

  it('resolves an abort fired in the same tick as the call', async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), 'qf-kill-sametick-'))
    tempDirs.push(cwd)
    const controller = new AbortController()

    const pending = toolRunCommand(
      { command: SLOW_COMMAND, description: 'same-tick abort probe', timeoutMs: 60_000 },
      { workspaceRoot: cwd },
      { toolCallId: 'tool-kill-sametick', signal: controller.signal },
    )
    controller.abort()

    let watchdog
    const result = await Promise.race([
      pending,
      new Promise((_, reject) => {
        watchdog = setTimeout(() => reject(new Error('same-tick abort: promise did not resolve in 4s')), 4_000)
      }),
    ])
    clearTimeout(watchdog)
    const pid = result.details.pid
    leftoverPids.push(pid)

    expect(result.details.aborted).toBe(true)
    expect(result.details.signal).toBe('SIGTERM')
  }, 30_000)

  it('terminates with real timers even when the caller faked global timers', async () => {
    const actual = await vi.importActual('../../../server/utils/process-tree.mjs')
    const child = new EventEmitter()
    child.pid = 4242
    child.exitCode = null
    child.signalCode = null
    const signals = []

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    try {
      let done = false
      actual.terminateProcessTree(child, {
        graceMs: 150,
        forceWaitMs: 150,
        platform: 'linux',
        killImpl: (_pid, signal) => signals.push(signal),
      }).then(() => { done = true })

      const deadline = Date.now() + 2500
      while (!done && Date.now() < deadline) {
        await new Promise((resolve) => setImmediate(resolve))
      }

      expect(done).toBe(true)
      expect(signals).toEqual(['SIGTERM', 'SIGKILL'])
    } finally {
      vi.useRealTimers()
    }
  }, 10_000)
})
