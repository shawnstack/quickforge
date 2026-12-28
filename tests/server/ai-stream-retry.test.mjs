import { describe, expect, it, vi } from 'vitest'
import {
  assertCompletedAssistantMessage,
  computeModelRetryDelayMs,
  extractRetryDelayMsFromError,
  isEmptyDoneAssistantMessage,
  isRetryableModelError,
  runAuxiliaryModelWithFormatRetry,
} from '../../server/ai-stream-retry.mjs'

describe('AI stream retry classification', () => {
  it.each([
    'Anthropic overloaded_error: Overloaded',
    '529 Overloaded',
    '429 Too Many Requests',
    'rate limit exceeded',
    '500 Internal Server Error',
    '502 Bad Gateway',
    '503 Service Unavailable',
    '504 Gateway Timeout',
    '524 A Timeout Occurred',
    'Provider returned error',
    'Anthropic stream ended before message_stop',
    'Stream ended without finish_reason',
    'OpenAI Responses stream ended before a terminal response event',
    'socket hang up',
    'read ECONNRESET',
    'connect ETIMEDOUT',
    'fetch failed: other side closed',
    'UND_ERR_HEADERS_TIMEOUT',
    'server_error: please retry your request',
    'HTTP 408 Request Timeout',
  ])('classifies transient model error as retryable: %s', (errorMessage) => {
    expect(isRetryableModelError({ stopReason: 'error', errorMessage })).toBe(true)
  })

  it('classifies transient network error objects by code and status', () => {
    expect(isRetryableModelError(Object.assign(new Error('reset'), { code: 'ECONNRESET' }))).toBe(true)
    expect(isRetryableModelError(Object.assign(new Error('nested'), { cause: { code: 'UND_ERR_SOCKET' } }))).toBe(true)
    expect(isRetryableModelError(Object.assign(new Error('busy'), { status: 503 }))).toBe(true)
  })

  it.each([
    '429 insufficient_quota: You exceeded your current quota, please check your plan and billing details',
    '429 quota exceeded for billing account',
    'GoUsageLimitError: Monthly usage limit reached',
    'Your credit balance is too low to access the Anthropic API',
    '401 Unauthorized: invalid_api_key',
    '403 Forbidden: permission_error',
    '404 Not Found: model_not_found',
    '400 Bad Request: max_tokens must be <= 500',
    '400 {"error":{"type":"invalid_request_error","message":"limit is 500"}}',
    '422 Unprocessable Entity',
    'content_policy_violation: blocked by safety filter',
    'prompt is too long: 213462 tokens > 200000 maximum',
    'Your input exceeds the context window of this model',
    '413 {"error":{"type":"request_too_large","message":"Request exceeds the maximum size"}}',
    'Request was aborted',
  ])('refuses to retry non-retryable or overflow error: %s', (errorMessage) => {
    expect(isRetryableModelError({ stopReason: 'error', errorMessage })).toBe(false)
  })

  it('refuses to retry aborted messages and non-retryable status codes', () => {
    expect(isRetryableModelError({ stopReason: 'aborted', errorMessage: '503 Service Unavailable' })).toBe(false)
    expect(isRetryableModelError(Object.assign(new Error('Request was aborted'), { name: 'AbortError' }))).toBe(false)
    expect(isRetryableModelError(Object.assign(new Error('500 in body'), { status: 400 }))).toBe(false)
    expect(isRetryableModelError(Object.assign(new Error('auth failed'), { statusCode: 401 }))).toBe(false)
  })
})

describe('AI retry delay and empty response helpers', () => {
  it('parses retry delay hints in milliseconds, seconds, and minutes', () => {
    expect(extractRetryDelayMsFromError('retry-after-ms: 1500')).toBe(1500)
    expect(extractRetryDelayMsFromError('Retry-After: 12')).toBe(12_000)
    expect(extractRetryDelayMsFromError('Please retry after 5 seconds')).toBe(5000)
    expect(extractRetryDelayMsFromError('Please try again in 2.5s')).toBe(2500)
    expect(extractRetryDelayMsFromError('Please try again in 2 minutes')).toBe(120_000)
    expect(extractRetryDelayMsFromError('random failure')).toBeNull()
  })

  it('returns null when requested wait exceeds maxRetryDelayMs or remaining total timeout', () => {
    expect(computeModelRetryDelayMs({
      attempt: 1,
      errorText: '429 Please try again in 10 minutes',
      maxRetryDelayMs: 60_000,
    })).toBeNull()

    expect(computeModelRetryDelayMs({
      attempt: 1,
      errorText: '503 Service Unavailable',
      maxRetryDelayMs: 60_000,
      remainingTotalMs: 500,
      random: () => 1,
    })).toBeNull()
  })

  it('grows backoff exponentially and honors rate-limit hints within budget', () => {
    const first = computeModelRetryDelayMs({ attempt: 1, errorText: 'ECONNRESET', random: () => 1 })
    const second = computeModelRetryDelayMs({ attempt: 2, errorText: 'ECONNRESET', random: () => 1 })
    expect(first).toBe(800)
    expect(second).toBe(1600)

    const hinted = computeModelRetryDelayMs({
      attempt: 1,
      errorText: '429 retry after 4 seconds',
      maxRetryDelayMs: 30_000,
    })
    expect(hinted).toBe(4000)
  })

  it('identifies empty completed assistant messages without flagging non-array mocks', () => {
    expect(isEmptyDoneAssistantMessage({ stopReason: 'stop', content: [] })).toBe(true)
    expect(isEmptyDoneAssistantMessage({ stopReason: 'stop', content: [{ type: 'text', text: '   ' }] })).toBe(true)
    expect(isEmptyDoneAssistantMessage({ stopReason: 'stop', content: [{ type: 'text', text: 'hi' }] })).toBe(false)
    expect(isEmptyDoneAssistantMessage({ stopReason: 'stop', content: [{ type: 'toolCall', id: '1', name: 'read' }] })).toBe(false)
    expect(isEmptyDoneAssistantMessage({ stopReason: 'stop' })).toBe(false)
    expect(isEmptyDoneAssistantMessage({ stopReason: 'error', content: [] })).toBe(false)
  })
})

describe('Auxiliary model completion validation and format retry', () => {
  it('throws on error or aborted assistant messages', () => {
    expect(() => assertCompletedAssistantMessage({ stopReason: 'error', errorMessage: 'Upstream 503' }))
      .toThrow('Upstream 503')
    expect(() => assertCompletedAssistantMessage({ stopReason: 'aborted' }))
      .toThrow('Request was aborted')
    const ok = { stopReason: 'stop', content: [{ type: 'text', text: 'ok' }] }
    expect(assertCompletedAssistantMessage(ok)).toBe(ok)
  })

  it('retries once on empty or malformed output and stops immediately on hard errors', async () => {
    const run = vi.fn()
      .mockResolvedValueOnce({ retry: true, error: new Error('invalid json') })
      .mockResolvedValueOnce({ retry: false, value: { ok: true } })

    const value = await runAuxiliaryModelWithFormatRetry({ run, maxFormatRetries: 1, totalTimeoutMs: 60_000 })
    expect(value).toEqual({ ok: true })
    expect(run).toHaveBeenCalledTimes(2)
    expect(run.mock.calls[0][0].remainingTimeoutMs).toBe(60_000)

    const hardFail = vi.fn().mockRejectedValueOnce(new Error('401 Unauthorized'))
    await expect(runAuxiliaryModelWithFormatRetry({ run: hardFail, maxFormatRetries: 1 }))
      .rejects.toThrow('401 Unauthorized')
    expect(hardFail).toHaveBeenCalledTimes(1)
  })

  it('retries once on empty AI title and returns null without retrying on stopReason error', async () => {
    vi.resetModules()
    const streamMock = vi.fn()
      .mockReturnValueOnce({ result: async () => ({ stopReason: 'stop', content: [] }) })
      .mockReturnValueOnce({ result: async () => ({ stopReason: 'stop', content: [{ type: 'text', text: '重试修复标题' }] }) })
    vi.doMock('../../server/ai-http-logger.mjs', () => ({ streamSimpleWithAiHttpLogging: streamMock }))
    try {
      const { generateAiTitle } = await import('../../server/session-utils.mjs')
      const title = await generateAiTitle(
        [{ role: 'user', content: '帮我修一下模型重试' }],
        { provider: 'mock', id: 'mock-model' },
        'off',
        async () => 'key',
      )
      expect(title).toBe('重试修复标题')
      expect(streamMock).toHaveBeenCalledTimes(2)

      streamMock.mockReset()
      streamMock.mockReturnValueOnce({
        result: async () => ({ stopReason: 'error', errorMessage: '401 Unauthorized', content: [] }),
      })
      const failedTitle = await generateAiTitle(
        [{ role: 'user', content: '帮我修一下模型重试' }],
        { provider: 'mock', id: 'mock-model' },
        'off',
        async () => 'key',
      )
      expect(failedTitle).toBeNull()
      expect(streamMock).toHaveBeenCalledTimes(1)
    } finally {
      vi.doUnmock('../../server/ai-http-logger.mjs')
      vi.resetModules()
    }
  })
})
