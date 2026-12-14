import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { signalProcessTree, terminateProcessTree } from '../../server/utils/process-tree.mjs'

function fakeChild(pid = 42) {
  const child = new EventEmitter()
  child.pid = pid
  child.exitCode = null
  child.signalCode = null
  child.kill = vi.fn(() => true)
  return child
}

describe('process tree termination', () => {
  it('uses a POSIX process group signal', async () => {
    const child = fakeChild()
    const killImpl = vi.fn()

    await signalProcessTree(child, 'SIGTERM', { platform: 'linux', killImpl })

    expect(killImpl).toHaveBeenCalledWith(-42, 'SIGTERM')
    expect(child.kill).not.toHaveBeenCalled()
  })

  it('uses taskkill /T and /F only for force on Windows', async () => {
    const calls = []
    const spawnImpl = vi.fn((_command, args) => {
      calls.push(args)
      const taskkill = new EventEmitter()
      queueMicrotask(() => taskkill.emit('exit', 0))
      return taskkill
    })
    const child = fakeChild(77)

    await signalProcessTree(child, 'SIGTERM', { platform: 'win32', spawnImpl })
    await signalProcessTree(child, 'SIGKILL', { platform: 'win32', spawnImpl })

    expect(calls).toEqual([
      ['/PID', '77', '/T'],
      ['/PID', '77', '/T', '/F'],
    ])
  })

  it('times out a wedged taskkill.exe instead of hanging forever', async () => {
    vi.useFakeTimers()
    try {
      const spawnImpl = vi.fn(() => new EventEmitter())
      const child = fakeChild(99)

      const result = signalProcessTree(child, 'SIGKILL', { platform: 'win32', spawnImpl })
      await vi.advanceTimersByTimeAsync(10_000)
      await expect(result).resolves.toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('escalates after the grace deadline without killing a real process', async () => {
    const child = fakeChild()
    const signals = []
    const setTimer = (callback) => {
      queueMicrotask(callback)
      return { unref() {} }
    }
    const finalSignal = await terminateProcessTree(child, {
      graceMs: 1,
      forceWaitMs: 1,
      setTimer,
      clearTimer: () => {},
      platform: 'linux',
      killImpl: (_pid, signal) => signals.push(signal),
    })

    expect(signals).toEqual(['SIGTERM', 'SIGKILL'])
    expect(finalSignal).toBe('SIGKILL')
    expect(child.listenerCount('exit')).toBe(0)
  })

  it('returns SIGTERM and leaves no exit listener when the child exits during grace', async () => {
    const child = fakeChild()
    const finalSignal = await terminateProcessTree(child, {
      graceMs: 50,
      forceWaitMs: 50,
      platform: 'linux',
      killImpl: () => {
        queueMicrotask(() => {
          child.signalCode = 'SIGTERM'
          child.emit('exit', null, 'SIGTERM')
        })
      },
    })

    expect(finalSignal).toBe('SIGTERM')
    expect(child.listenerCount('exit')).toBe(0)
  })

  it('skips the grace wait on Windows when non-forced taskkill fails immediately', async () => {
    const child = fakeChild(88)
    const calls = []
    const timerDelays = []
    const spawnImpl = vi.fn((_command, args) => {
      calls.push(args)
      const taskkill = new EventEmitter()
      queueMicrotask(() => {
        if (args.includes('/F')) {
          child.exitCode = 1
          child.emit('exit', 1, null)
          taskkill.emit('exit', 0)
        } else {
          taskkill.emit('exit', 128)
        }
      })
      return taskkill
    })

    const finalSignal = await terminateProcessTree(child, {
      graceMs: 1000,
      forceWaitMs: 1000,
      platform: 'win32',
      spawnImpl,
      setTimer: (callback, delay) => {
        timerDelays.push(delay)
        queueMicrotask(callback)
        return { unref() {} }
      },
      clearTimer: () => {},
    })

    expect(calls).toEqual([
      ['/PID', '88', '/T'],
      ['/PID', '88', '/T', '/F'],
    ])
    expect(timerDelays).toEqual([])
    expect(finalSignal).toBe('SIGKILL')
  })

  it('does not escalate to SIGKILL if the child exited while SIGTERM was being delivered', async () => {
    const child = fakeChild(91)
    const calls = []
    const spawnImpl = vi.fn((_command, args) => {
      calls.push(args)
      const taskkill = new EventEmitter()
      queueMicrotask(() => {
        child.exitCode = 0
        child.emit('exit', 0, null)
        taskkill.emit('exit', 128)
      })
      return taskkill
    })

    const finalSignal = await terminateProcessTree(child, {
      graceMs: 1000,
      forceWaitMs: 1000,
      platform: 'win32',
      spawnImpl,
    })

    expect(calls).toEqual([['/PID', '91', '/T']])
    expect(finalSignal).toBe('SIGTERM')
  })
})
