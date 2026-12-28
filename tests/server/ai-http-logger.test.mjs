import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const mocks = vi.hoisted(() => ({
  streamSimple: vi.fn(),
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}))

vi.mock('@earendil-works/pi-ai/compat', () => ({
  streamSimple: mocks.streamSimple,
}))
vi.mock('../../server/utils/logger.mjs', () => ({ logger: mocks.logger }))

function controlledStream() {
  const queue = []
  const waiting = []
  let complete = false
  let failureError = null
  let finalResult
  let resolveResult
  let rejectResult
  const resultPromise = new Promise((resolve, reject) => {
    resolveResult = resolve
    rejectResult = reject
  })
  resultPromise.catch(() => {})

  const publish = (value) => {
    const waiter = waiting.shift()
    if (waiter) waiter.resolve({ value, done: false })
    else queue.push(value)
  }

  const finish = (result = { stopReason: 'stop' }) => {
    complete = true
    finalResult = result
    resolveResult(result)
    while (waiting.length > 0) waiting.shift().resolve({ value: undefined, done: true })
  }

  const fail = (error) => {
    complete = true
    failureError = error
    rejectResult(error)
    while (waiting.length > 0) waiting.shift().reject(error)
  }

  return {
    publish,
    finish,
    fail,
    stream: {
      result: () => resultPromise,
      [Symbol.asyncIterator]() {
        return {
          next: () => {
            if (queue.length > 0) return Promise.resolve({ value: queue.shift(), done: false })
            if (failureError) return Promise.reject(failureError)
            if (complete) return Promise.resolve({ value: finalResult, done: true })
            return new Promise((resolve, reject) => waiting.push({ resolve, reject }))
          },
        }
      },
    },
  }
}

describe('AI HTTP log header sanitization', () => {
  it('redacts authentication, idempotency, and cookie headers case-insensitively', async () => {
    const { sanitizeHttpHeaders } = await import('../../server/ai-http-logger.mjs')
    expect(sanitizeHttpHeaders({
      Authorization: 'Bearer secret',
      'X-API-Key': 'secret-key',
      'Idempotency-Key': 'request-key',
      Cookie: 'session=secret',
      Accept: 'application/json',
    })).toEqual({
      Authorization: '[REDACTED]',
      'X-API-Key': '[REDACTED]',
      'Idempotency-Key': '[REDACTED]',
      Cookie: '[REDACTED]',
      Accept: 'application/json',
    })
  })
})

describe('AI stream deadline', () => {
  let tmpDir
  let previousDataDir

  beforeEach(async () => {
    previousDataDir = process.env.QUICKFORGE_DATA_DIR
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'quickforge-ai-http-logger-'))
    process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
    vi.resetModules()
    vi.useFakeTimers()
    mocks.streamSimple.mockReset()
    for (const method of Object.values(mocks.logger)) method.mockReset()
    mocks.streamSimple.mockReturnValue(controlledStream().stream)
  })

  afterEach(async () => {
    if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previousDataDir
    await rm(tmpDir, { recursive: true, force: true })
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('keeps provider headers unchanged', async () => {
    mocks.streamSimple.mockReturnValue({
      result: async () => ({ stopReason: 'stop' }),
      async *[Symbol.asyncIterator]() {},
    })
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    await streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model', headers: { 'X-Test': 'yes' } },
      { systemPrompt: '', messages: [{ role: 'user', content: 'hello' }], tools: [] },
      { sessionId: 'session-1' },
    ).result()

    expect(mocks.streamSimple.mock.calls[0][0].headers).toEqual({ 'X-Test': 'yes' })
  })

  it('adds safe subagent correlation fields to retry/timeout logs without forwarding internal context', async () => {
    mocks.streamSimple.mockImplementation(() => controlledStream().stream)
    const { streamSimpleWithAiHttpLogging, MAX_STREAM_RETRIES } = await import('../../server/ai-http-logger.mjs')
    const secret = 'sensitive-subagent-task-body'
    const correlation = {
      parentSessionId: 'parent-session',
      subagentSessionId: 'subagent-session',
      toolCallId: 'tool-call-safe-log',
      subagent: 'explore',
      timeoutMs: 60_000,
      task: secret,
      messages: [secret],
    }
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: secret, messages: [{ role: 'user', content: secret }], tools: [] },
      { deadlineMs: 1000, totalTimeoutMs: 60_000, quickforgeInternalLogContext: correlation },
    )
    const result = stream.result()
    const rejection = expect(result).rejects.toThrow('AI stream idle timeout after 1000ms')

    await vi.advanceTimersByTimeAsync((MAX_STREAM_RETRIES + 1) * 1000)
    await rejection

    for (const call of mocks.streamSimple.mock.calls) {
      expect(call[2]).not.toHaveProperty('quickforgeInternalLogContext')
    }
    const records = mocks.logger.warn.mock.calls.map(([, fields]) => fields)
    expect(records).toHaveLength(MAX_STREAM_RETRIES + 1)
    for (const fields of records) {
      expect(fields).toMatchObject({
        parentSessionId: 'parent-session',
        subagentSessionId: 'subagent-session',
        toolCallId: 'tool-call-safe-log',
        subagent: 'explore',
        subagentTimeoutMs: 60_000,
      })
      expect(fields).not.toHaveProperty('task')
      expect(fields).not.toHaveProperty('messages')
      expect(JSON.stringify(fields)).not.toContain(secret)
    }
  })

  it('retries idle streams up to the cap, reports progress, then times out', async () => {
    const retryEvents = []
    mocks.streamSimple.mockImplementation(() => controlledStream().stream)
    const { streamSimpleWithAiHttpLogging, MAX_STREAM_RETRIES } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { deadlineMs: 1000, totalTimeoutMs: 60000, onStreamRetry: (info) => retryEvents.push(info) },
    )
    const result = stream.result()

    for (let i = 0; i < MAX_STREAM_RETRIES; i++) {
      await vi.advanceTimersByTimeAsync(1000)
    }
    expect(mocks.streamSimple).toHaveBeenCalledTimes(MAX_STREAM_RETRIES + 1)
    expect(retryEvents).toHaveLength(MAX_STREAM_RETRIES)
    expect(retryEvents[0]).toMatchObject({ attempt: 1, maxAttempts: MAX_STREAM_RETRIES })
    expect(retryEvents[MAX_STREAM_RETRIES - 1]).toMatchObject({ attempt: MAX_STREAM_RETRIES })

    const rejection = expect(result).rejects.toThrow('AI stream idle timeout after 1000ms')
    await vi.advanceTimersByTimeAsync(1000)
    await rejection
    expect(retryEvents).toHaveLength(MAX_STREAM_RETRIES)
  })

  it('swallows the duplicate start from the retry and keeps publishing one stream', async () => {
    const first = controlledStream()
    const second = controlledStream()
    mocks.streamSimple.mockReturnValueOnce(first.stream).mockReturnValueOnce(second.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { idleTimeoutMs: 1000, totalTimeoutMs: 10000 },
    )
    const result = stream.result()
    const iterator = stream[Symbol.asyncIterator]()

    first.publish({ type: 'start' })
    await expect(iterator.next()).resolves.toMatchObject({ value: { type: 'start' }, done: false })

    const firstSignal = mocks.streamSimple.mock.calls[0][2].signal
    await vi.advanceTimersByTimeAsync(1000)
    await Promise.resolve()
    expect(mocks.streamSimple).toHaveBeenCalledTimes(2)
    expect(firstSignal.aborted).toBe(true)
    expect(mocks.streamSimple.mock.calls[1][2].signal.aborted).toBe(false)

    second.publish({ type: 'start' })
    second.publish({ type: 'text_delta', delta: 'hello' })
    await expect(iterator.next()).resolves.toMatchObject({ value: { type: 'text_delta', delta: 'hello' }, done: false })
    second.finish({ stopReason: 'stop' })
    await expect(result).resolves.toMatchObject({ stopReason: 'stop' })
  })

  it.each([
    ['text', { type: 'text_delta', delta: 'partial answer' }],
    ['thinking', { type: 'thinking_delta', delta: 'working' }],
    ['tool call', { type: 'toolcall_delta', delta: '{"name":"read_file"}' }],
  ])('does not retry after substantive %s output and fails on idle', async (_label, event) => {
    const retryEvents = []
    const first = controlledStream()
    mocks.streamSimple.mockReturnValueOnce(first.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { idleTimeoutMs: 1000, totalTimeoutMs: 10000, onStreamRetry: (info) => retryEvents.push(info) },
    )
    const result = stream.result()
    const iterator = stream[Symbol.asyncIterator]()
    first.publish(event)
    await expect(iterator.next()).resolves.toMatchObject({ value: event, done: false })

    const rejection = expect(result).rejects.toThrow('AI stream idle timeout after 1000ms')
    await vi.advanceTimersByTimeAsync(1000)
    await rejection
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1)
    expect(retryEvents).toHaveLength(0)
  })

  it('skips the idle retry when the parent signal is aborted', async () => {
    mocks.streamSimple.mockReturnValueOnce(controlledStream().stream)
    const controller = new AbortController()
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { deadlineMs: 1000, totalTimeoutMs: 10000, signal: controller.signal },
    )
    const result = stream.result()
    controller.abort()

    const rejection = expect(result).rejects.toThrow('AI stream idle timeout after 1000ms')
    await vi.advanceTimersByTimeAsync(1000)
    await rejection
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1)
  })

  it('enforces the total timeout without retrying even before substantive output', async () => {
    const controlled = controlledStream()
    mocks.streamSimple.mockReturnValue(controlled.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { idleTimeoutMs: 5000, totalTimeoutMs: 1000 },
    )
    const result = stream.result()

    const rejection = expect(result).rejects.toThrow('AI stream total timeout after 1000ms')
    await vi.advanceTimersByTimeAsync(1000)
    await rejection
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1)
  })

  it('applies the 90s first-event budget on the default path', async () => {
    mocks.streamSimple.mockImplementation(() => controlledStream().stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
    )
    stream.result()

    await vi.advanceTimersByTimeAsync(89_999)
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.streamSimple).toHaveBeenCalledTimes(2)
  })

  it('applies the 180s post-content idle budget on the default path without retrying', async () => {
    const controlled = controlledStream()
    mocks.streamSimple.mockReturnValueOnce(controlled.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
    )
    const result = stream.result()
    const rejection = expect(result).rejects.toThrow('AI stream idle timeout after 180000ms')
    const iterator = stream[Symbol.asyncIterator]()

    controlled.publish({ type: 'text_delta', delta: 'partial answer' })
    await expect(iterator.next()).resolves.toMatchObject({
      value: { type: 'text_delta', delta: 'partial answer' },
      done: false,
    })

    await vi.advanceTimersByTimeAsync(179_999)
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1)
    expect(mocks.streamSimple.mock.calls[0][2].signal.aborted).toBe(false)

    await vi.advanceTimersByTimeAsync(1)
    await rejection
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1)
  })

  it('resets the post-content idle budget after each event, then fails without retrying', async () => {
    const first = controlledStream()
    mocks.streamSimple.mockReturnValueOnce(first.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { idleTimeoutMs: 1000, totalTimeoutMs: 10000 },
    )
    const result = stream.result()
    const iterator = stream[Symbol.asyncIterator]()

    await vi.advanceTimersByTimeAsync(900)
    first.publish({ type: 'text_delta', delta: 'safe test event' })
    await expect(iterator.next()).resolves.toMatchObject({ done: false })
    await vi.advanceTimersByTimeAsync(900)
    expect(mocks.streamSimple.mock.calls[0][2].signal.aborted).toBe(false)

    const rejection = expect(result).rejects.toThrow('AI stream idle timeout after 1000ms')
    await vi.advanceTimersByTimeAsync(100)
    await rejection
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1)
  })

  it('allows continuous output beyond the legacy five-minute deadline', async () => {
    const controlled = controlledStream()
    mocks.streamSimple.mockReturnValue(controlled.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { idleTimeoutMs: 5 * 60 * 1000, totalTimeoutMs: 20 * 60 * 1000 },
    )
    const result = stream.result()

    for (let elapsed = 0; elapsed < 6 * 60 * 1000; elapsed += 60 * 1000) {
      await vi.advanceTimersByTimeAsync(60 * 1000)
      controlled.publish({ type: 'text_delta', sequence: elapsed })
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(mocks.streamSimple.mock.calls[0][2].signal.aborted).toBe(false)
    controlled.finish({ stopReason: 'stop' })
    await expect(result).resolves.toMatchObject({ stopReason: 'stop' })
  })

  it('enforces the total timeout even while events keep resetting the idle timer', async () => {
    const controlled = controlledStream()
    mocks.streamSimple.mockReturnValue(controlled.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { idleTimeoutMs: 1000, totalTimeoutMs: 2500 },
    )
    const result = stream.result()
    const iterator = stream[Symbol.asyncIterator]()

    await vi.advanceTimersByTimeAsync(800)
    controlled.publish({ type: 'text_delta', sequence: 1 })
    await expect(iterator.next()).resolves.toMatchObject({ done: false })
    await vi.advanceTimersByTimeAsync(800)
    controlled.publish({ type: 'text_delta', sequence: 2 })
    await expect(iterator.next()).resolves.toMatchObject({ done: false })
    await vi.advanceTimersByTimeAsync(800)
    controlled.publish({ type: 'text_delta', sequence: 3 })
    await expect(iterator.next()).resolves.toMatchObject({ done: false })

    const rejection = expect(result).rejects.toThrow('AI stream total timeout after 2500ms')
    await vi.advanceTimersByTimeAsync(100)
    await rejection
  })

  it('cleans up timeout timers after normal completion', async () => {
    const controlled = controlledStream()
    mocks.streamSimple.mockReturnValue(controlled.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { idleTimeoutMs: 1000, totalTimeoutMs: 2500 },
    )

    controlled.finish({ stopReason: 'stop' })
    await expect(stream.result()).resolves.toMatchObject({ stopReason: 'stop' })
    await expect(stream[Symbol.asyncIterator]().next()).resolves.toMatchObject({ done: true })
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(3000)
    expect(mocks.streamSimple.mock.calls[0][2].signal.aborted).toBe(false)
  })

  it('lets iterator return stop iteration without canceling result or leaking timers', async () => {
    const controlled = controlledStream()
    mocks.streamSimple.mockReturnValue(controlled.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { idleTimeoutMs: 1000, totalTimeoutMs: 2500 },
    )
    const result = stream.result()
    const iterator = stream[Symbol.asyncIterator]()

    await expect(iterator.return()).resolves.toMatchObject({ done: true })
    controlled.finish({ stopReason: 'stop' })
    await expect(result).resolves.toMatchObject({ stopReason: 'stop' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects async iteration on idle timeout without requiring result()', async () => {
    mocks.streamSimple.mockImplementation(() => controlledStream().stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { deadlineMs: 1000, totalTimeoutMs: 60000 },
    )
    const next = stream[Symbol.asyncIterator]().next()

    const rejection = expect(next).rejects.toThrow('AI stream idle timeout after 1000ms')
    const { MAX_STREAM_RETRIES } = await import('../../server/ai-http-logger.mjs')
    await vi.advanceTimersByTimeAsync((MAX_STREAM_RETRIES + 1) * 1000)

    await rejection
  })
})
