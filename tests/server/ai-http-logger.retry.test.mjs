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

describe('AI stream lossless error retry', () => {
  let tmpDir
  let previousDataDir

  beforeEach(async () => {
    previousDataDir = process.env.QUICKFORGE_DATA_DIR
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'quickforge-ai-http-retry-'))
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

  it('disables underlying SDK retries so outer stream wrapper owns the retry budget', async () => {
    const first = controlledStream()
    mocks.streamSimple.mockReturnValueOnce(first.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { maxRetries: 3 },
    )
    first.finish({ stopReason: 'stop', content: [{ type: 'text', text: 'ok' }] })
    await stream.result()
    expect(mocks.streamSimple.mock.calls[0][2].maxRetries).toBe(0)
  })

  it('retries pre-content SSE error events transparently, suppresses intermediate error, and prevents result() race', async () => {
    const retryEvents = []
    const first = controlledStream()
    const second = controlledStream()
    mocks.streamSimple.mockReturnValueOnce(first.stream).mockReturnValueOnce(second.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { onStreamRetry: (info) => retryEvents.push(info) },
    )
    const resultPromise = stream.result()
    const iterator = stream[Symbol.asyncIterator]()

    first.publish({ type: 'start', partial: { role: 'assistant', content: [] } })
    await expect(iterator.next()).resolves.toMatchObject({ value: { type: 'start' }, done: false })

    const errMsg = { stopReason: 'error', errorMessage: 'Anthropic overloaded_error: Overloaded', content: [] }
    first.publish({ type: 'error', reason: 'error', error: errMsg })
    first.finish(errMsg)

    await Promise.resolve()
    await Promise.resolve()
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1)
    expect(retryEvents).toHaveLength(1)
    expect(retryEvents[0]).toMatchObject({ attempt: 1, maxAttempts: 3, reason: 'stream_error' })

    await vi.advanceTimersByTimeAsync(retryEvents[0].delayMs)
    expect(mocks.streamSimple).toHaveBeenCalledTimes(2)

    second.publish({ type: 'start', partial: { role: 'assistant', content: [] } })
    second.publish({ type: 'text_delta', delta: 'recovered' })
    const okMsg = { stopReason: 'stop', content: [{ type: 'text', text: 'recovered' }] }
    second.publish({ type: 'done', reason: 'stop', message: okMsg })
    second.finish(okMsg)

    await expect(iterator.next()).resolves.toMatchObject({ value: { type: 'text_delta', delta: 'recovered' }, done: false })
    await expect(iterator.next()).resolves.toMatchObject({ value: { type: 'done', reason: 'stop' }, done: false })
    await expect(resultPromise).resolves.toMatchObject({ stopReason: 'stop', content: [{ type: 'text', text: 'recovered' }] })
    expect(retryEvents.at(-1)).toMatchObject({ attempt: 1, maxAttempts: 3, recovered: true })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('retries transient errors for result()-only callers without iterating events', async () => {
    const first = controlledStream()
    const second = controlledStream()
    mocks.streamSimple.mockReturnValueOnce(first.stream).mockReturnValueOnce(second.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
    )
    const resultPromise = stream.result()

    first.finish({ stopReason: 'error', errorMessage: '503 Service Unavailable', content: [] })
    await vi.advanceTimersByTimeAsync(2000)
    expect(mocks.streamSimple).toHaveBeenCalledTimes(2)

    const okMsg = { stopReason: 'stop', content: [{ type: 'text', text: 'done' }] }
    second.finish(okMsg)
    await expect(resultPromise).resolves.toEqual(okMsg)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('retries pre-content transport exceptions and cleans up timers on non-retryable exceptions', async () => {
    const first = controlledStream()
    const second = controlledStream()
    mocks.streamSimple.mockReturnValueOnce(first.stream).mockReturnValueOnce(second.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
    )
    const resultPromise = stream.result()
    first.fail(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }))

    await vi.advanceTimersByTimeAsync(2000)
    expect(mocks.streamSimple).toHaveBeenCalledTimes(2)

    const okMsg = { stopReason: 'stop', content: [{ type: 'text', text: 'ok' }] }
    second.finish(okMsg)
    await expect(resultPromise).resolves.toEqual(okMsg)
    expect(vi.getTimerCount()).toBe(0)

    const hard = controlledStream()
    mocks.streamSimple.mockReturnValueOnce(hard.stream)
    const badStream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
    )
    const nextPromise = badStream[Symbol.asyncIterator]().next()
    const expectedReject = expect(nextPromise).rejects.toThrow('401 Unauthorized')
    hard.fail(Object.assign(new Error('401 Unauthorized'), { status: 401 }))
    await expectedReject
    expect(vi.getTimerCount()).toBe(0)
  })

  it('retries an empty completed response at most once and passes through if still empty', async () => {
    const first = controlledStream()
    const second = controlledStream()
    mocks.streamSimple.mockReturnValueOnce(first.stream).mockReturnValueOnce(second.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
    )
    const resultPromise = stream.result()
    const emptyMsg = { stopReason: 'stop', content: [] }
    first.publish({ type: 'done', reason: 'stop', message: emptyMsg })
    first.finish(emptyMsg)

    await vi.advanceTimersByTimeAsync(2000)
    expect(mocks.streamSimple).toHaveBeenCalledTimes(2)

    second.publish({ type: 'done', reason: 'stop', message: emptyMsg })
    second.finish(emptyMsg)
    await expect(resultPromise).resolves.toEqual(emptyMsg)
    expect(mocks.streamSimple).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('never retries after substantive output has already been emitted', async () => {
    const retryEvents = []
    const first = controlledStream()
    mocks.streamSimple.mockReturnValueOnce(first.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { onStreamRetry: (info) => retryEvents.push(info) },
    )
    const resultPromise = stream.result()
    const iterator = stream[Symbol.asyncIterator]()

    first.publish({ type: 'text_delta', delta: 'partial' })
    await expect(iterator.next()).resolves.toMatchObject({ value: { type: 'text_delta', delta: 'partial' }, done: false })

    const errMsg = { stopReason: 'error', errorMessage: 'Anthropic stream ended before message_stop', content: [{ type: 'text', text: 'partial' }] }
    first.publish({ type: 'error', reason: 'error', error: errMsg })
    first.finish(errMsg)

    await expect(iterator.next()).resolves.toMatchObject({ value: { type: 'error', reason: 'error' }, done: false })
    await expect(resultPromise).resolves.toEqual(errMsg)
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1)
    expect(retryEvents).toHaveLength(0)
  })

  it.each([
    ['quota exhaustion disguised as 429', '429 insufficient_quota: check billing details'],
    ['context overflow', 'prompt is too long: 210000 tokens > 200000 maximum'],
    ['400 validation error mentioning 500', '400 Bad Request: max_tokens must be <= 500'],
    ['retry-after exceeding maxRetryDelayMs', '429 Please try again in 10 minutes'],
  ])('does not retry %s', async (_label, errorMessage) => {
    const first = controlledStream()
    mocks.streamSimple.mockReturnValueOnce(first.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { maxRetryDelayMs: 60_000 },
    )
    const resultPromise = stream.result()
    const errMsg = { stopReason: 'error', errorMessage, content: [] }
    first.publish({ type: 'error', reason: 'error', error: errMsg })
    first.finish(errMsg)

    await expect(resultPromise).resolves.toEqual(errMsg)
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1)
  })

  it('respects explicit maxRetries: 0 for both error and idle retries', async () => {
    const first = controlledStream()
    mocks.streamSimple.mockReturnValueOnce(first.stream)
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { maxRetries: 0, deadlineMs: 1000, totalTimeoutMs: 10_000 },
    )
    const errMsg = { stopReason: 'error', errorMessage: '503 Service Unavailable', content: [] }
    first.finish(errMsg)
    await expect(stream.result()).resolves.toEqual(errMsg)
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1)

    const idleStream = controlledStream()
    mocks.streamSimple.mockReturnValueOnce(idleStream.stream)
    const second = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { maxRetries: 0, deadlineMs: 1000, totalTimeoutMs: 10_000 },
    )
    const rejection = expect(second.result()).rejects.toThrow('AI stream idle timeout after 1000ms')
    await vi.advanceTimersByTimeAsync(1000)
    await rejection
    expect(mocks.streamSimple).toHaveBeenCalledTimes(2)
  })

  it('aborts immediately during retry backoff without launching another attempt or leaking timers', async () => {
    const first = controlledStream()
    mocks.streamSimple.mockReturnValueOnce(first.stream)
    const controller = new AbortController()
    const { streamSimpleWithAiHttpLogging } = await import('../../server/ai-http-logger.mjs')
    const stream = streamSimpleWithAiHttpLogging(
      { provider: 'mock', api: 'mock', id: 'mock-model' },
      { systemPrompt: '', messages: [], tools: [] },
      { signal: controller.signal },
    )
    const resultPromise = stream.result()
    const iterator = stream[Symbol.asyncIterator]()

    const errMsg = { stopReason: 'error', errorMessage: '429 retry after 30 seconds', content: [] }
    first.publish({ type: 'error', reason: 'error', error: errMsg })
    first.finish(errMsg)
    await Promise.resolve()
    await Promise.resolve()

    controller.abort()
    await expect(iterator.next()).resolves.toMatchObject({ value: { type: 'error', reason: 'aborted' }, done: false })
    await expect(resultPromise).resolves.toMatchObject({ stopReason: 'aborted' })
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)

    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.streamSimple).toHaveBeenCalledTimes(1)
  })
})
