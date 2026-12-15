import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/i18n', () => ({
  t: (key: string, params?: Record<string, string | number>) =>
    (params ? `${key} ${JSON.stringify(params)}` : key),
}))

import { describeTurnError, formatErrorDuration, translateErrorMessage } from '../../src/lib/error-messages'

describe('formatErrorDuration', () => {
  it.each([
    [500, 'errorDurationMs {"ms":"500"}'],
    [15000, 'errorDurationSeconds {"seconds":"15"}'],
    [60000, 'errorDurationMinutes {"minutes":"1"}'],
    [180000, 'errorDurationMinutes {"minutes":"3"}'],
    [90000, 'errorDurationMinutesSeconds {"minutes":"1","seconds":"30"}'],
  ])('formats %dms into human-readable duration', (ms, expected) => {
    expect(formatErrorDuration(ms)).toBe(expected)
  })
})

describe('translateErrorMessage', () => {
  it.each([
    ['Request was aborted', 'errorRequestAborted'],
    ['Request was aborted.', 'errorRequestAborted'],
    ['request was aborted', 'errorRequestAborted'],
    ['AI stream idle timeout after 60000ms', 'errorAiStreamIdleTimeout {"duration":"errorDurationMinutes {\\"minutes\\":\\"1\\"}"}'],
    ['AI stream total timeout after 1200000ms.', 'errorAiStreamTotalTimeout {"duration":"errorDurationMinutes {\\"minutes\\":\\"20\\"}"}'],
    ['Anthropic stream ended before message_stop', 'errorAnthropicStreamEnded'],
    ['Stream ended without finish_reason', 'errorStreamNoFinishReason'],
    ['fetch failed', 'errorFetchFailed'],
    ['Failed to send prompt: HTTP 502', 'errorSendPromptHttp {"status":"502"}'],
    ['  AI stream idle timeout after 90000ms  ', 'errorAiStreamIdleTimeout {"duration":"errorDurationMinutesSeconds {\\"minutes\\":\\"1\\",\\"seconds\\":\\"30\\"}"}'],
  ])('translates known exception %j', (input, expected) => {
    expect(translateErrorMessage(input)).toBe(expected)
  })

  it('passes dynamic provider errors through unchanged', () => {
    expect(translateErrorMessage('Anthropic error: credit balance too low')).toBe('Anthropic error: credit balance too low')
    expect(translateErrorMessage('Subagent general timed out after 120 minutes. Progress before timeout: 3 tool calls')).toBe(
      'Subagent general timed out after 120 minutes. Progress before timeout: 3 tool calls',
    )
  })

  it('returns empty string for missing values and empty text', () => {
    expect(translateErrorMessage(undefined)).toBe('')
    expect(translateErrorMessage(null)).toBe('')
    expect(translateErrorMessage('')).toBe('')
    expect(translateErrorMessage('   ')).toBe('   ')
  })
})

describe('describeTurnError', () => {
  it('classifies idle timeout as warn with humanized duration and switch-model suggestion', () => {
    const d = describeTurnError('AI stream idle timeout after 180000ms')
    expect(d.kind).toBe('timeout')
    expect(d.tone).toBe('warn')
    expect(d.code).toBe('IDLE_TIMEOUT')
    expect(d.title).toBe('errorTitleTimeout')
    expect(d.summary).toBe('errorSummaryIdleTimeout {"duration":"errorDurationMinutes {\\"minutes\\":\\"3\\"}"}')
    expect(d.preferSwitchModel).toBe(true)
    expect(d.recognized).toBe(true)
  })

  it('classifies 429 long JSON rate-limit errors cleanly without leaking raw JSON to the headline', () => {
    const raw = '429 {"error":{"message":"Rate limit reached for gpt-5.4 on tokens per min (TPM)","code":"rate_limit_exceeded"}}'
    const d = describeTurnError(raw)
    expect(d.kind).toBe('rate-limit')
    expect(d.tone).toBe('warn')
    expect(d.code).toBe('HTTP 429')
    expect(d.retryLabelKey).toBe('errorRetryLater')
    expect(d.preferSwitchModel).toBe(true)
    expect(d.summary).toBe('errorSummaryRateLimit')
  })

  it('classifies quota exhaustion before rate-limit as danger with primary switch-model action', () => {
    const d = describeTurnError('429 You exceeded your current quota, please check your plan and billing details.')
    expect(d.kind).toBe('quota')
    expect(d.tone).toBe('danger')
    expect(d.primarySwitchModel).toBe(true)
  })

  it('classifies 401 auth errors and context limit errors as danger with primary switch-model action', () => {
    const auth = describeTurnError('401 Unauthorized: Incorrect API key provided')
    expect(auth.kind).toBe('auth')
    expect(auth.tone).toBe('danger')
    expect(auth.code).toBe('HTTP 401')
    expect(auth.primarySwitchModel).toBe(true)

    const ctx = describeTurnError('400 {"error":{"message":"prompt is too long: 214832 tokens > 200000 maximum"}}')
    expect(ctx.kind).toBe('context-limit')
    expect(ctx.tone).toBe('danger')
    expect(ctx.code).toBe('CONTEXT_LIMIT')
    expect(ctx.primarySwitchModel).toBe(true)
  })

  it('classifies upstream 5xx and network failures as warn', () => {
    const upstream = describeTurnError('Failed to send prompt: HTTP 502')
    expect(upstream.kind).toBe('server')
    expect(upstream.tone).toBe('warn')
    expect(upstream.code).toBe('HTTP 502')

    const net = describeTurnError('fetch failed')
    expect(net.kind).toBe('network')
    expect(net.tone).toBe('warn')
    expect(net.code).toBe('NETWORK')
  })

  it('truncates long unrecognized multi-line provider errors to a compact single-line summary', () => {
    const raw = `Error: ${'x'.repeat(120)}\n    at upstream.js:42:10`
    const d = describeTurnError(raw)
    expect(d.kind).toBe('unknown')
    expect(d.tone).toBe('danger')
    expect(d.recognized).toBe(false)
    expect(d.summary.length).toBeLessThanOrEqual(76)
    expect(d.summary.endsWith('…')).toBe(true)
    expect(d.summary).not.toContain('\n')
  })
})

describe('known error translation wiring contracts', () => {
  it('rewrites the red error block into the structured error row with the translated message', () => {
    const source = readFileSync(new URL('../../src/components/chat/panel-decoration/turn-error-row.ts', import.meta.url), 'utf8')
    expect(source).toContain("querySelector<HTMLElement>('.bg-destructive\\\\/10')")
    expect(source).toContain('const translated = translateErrorMessage(raw)')
    expect(source).toMatch(/details\.querySelector\('pre'\)/)
    expect(source).toContain('row.dataset.quickforgeErrorSignature !== signature')
    const actionsSource = readFileSync(new URL('../../src/components/chat/panel-decoration/message-actions.ts', import.meta.url), 'utf8')
    expect(actionsSource).not.toContain('function decorateAssistantErrorText')
    expect(actionsSource).toMatch(/decorateTurnErrorRow\(element, \{/)
  })

  it('translates the subagent error reason card at render time', () => {
    const source = readFileSync(new URL('../../src/components/workspace/SubagentRunDetailContent.tsx', import.meta.url), 'utf8')
    expect(source).toContain("import { translateErrorMessage } from '@/lib/error-messages'")
    expect(source).toContain("translateErrorMessage(payload.errorMessage) || t('subagentErrorUnavailable')")
  })
})
