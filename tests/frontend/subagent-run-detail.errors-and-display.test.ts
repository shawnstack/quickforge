import { describe, expect, it } from 'vitest'
import {
  buildSubagentRunPayload,
  subagentRunBodyBlocks,
  subagentRunModelLabel,
  subagentRunTraceMessagesForDisplay,
  subagentThinkingLevelLabelKey,
} from '../../src/lib/subagent-run-detail'
import { subagentRunTestI18n as t } from './helpers/subagent-run-detail-test-helpers'

describe('subagent run detail payload error handling', () => {
  it('treats a timed-out toolResult with injected details as an error run that keeps its trace', () => {
    const timeoutText = 'Subagent explore timed out after 120 minutes. Progress before timeout: 12 tool calls; still running: read_file.'
    const payload = buildSubagentRunPayload(
      { subagent: 'explore', task: 'Audit the repo' },
      {
        isError: true,
        content: [{ type: 'text', text: timeoutText }],
        details: {
          subagent: 'explore',
          toolCallId: 'call-7',
          timedOut: true,
          toolCalls: 12,
          messages: [
            { role: 'assistant', content: [{ type: 'text', text: 'Found the entry' }] },
          ],
          pendingToolCalls: ['tool-1'],
        },
      },
      false,
      'concise',
      t,
    )

    expect(payload.canonicalToolCallId).toBe('call-7')
    expect(payload.status).toBe('error')
    expect(payload.statusLabel).toBe('Explore failed')
    expect(payload.errorMessage).toBe(timeoutText)
    expect(payload.errorSource).toBe('output')
    expect(payload.traceMessages).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'Found the entry' }] },
    ])
    expect(subagentRunBodyBlocks(payload)).toContain('error')
    expect(subagentRunBodyBlocks(payload)).not.toContain('output')
  })

  it('maps details.timedOut to error even without the isError flag', () => {
    const payload = buildSubagentRunPayload(
      { subagent: 'general', task: 'T' },
      { isError: false, content: [], details: { timedOut: true } },
      false,
      'concise',
      t,
    )
    expect(payload.status).toBe('error')
  })

  it('keeps the trace for a generic error toolResult with injected details and no terminal flag', () => {
    const failureText = 'AI stream idle timeout after 60000ms'
    const payload = buildSubagentRunPayload(
      { subagent: 'explore', task: 'Audit the repo' },
      {
        isError: true,
        content: [{ type: 'text', text: failureText }],
        details: {
          subagent: 'explore',
          toolCallId: 'call-9',
          toolCalls: 8,
          messages: [
            { role: 'assistant', content: [{ type: 'text', text: 'Halfway done' }] },
          ],
        },
      },
      false,
      'concise',
      t,
    )

    expect(payload.canonicalToolCallId).toBe('call-9')
    expect(payload.status).toBe('error')
    expect(payload.errorMessage).toBe(failureText)
    expect(payload.errorSource).toBe('output')
    expect(payload.traceMessages).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'Halfway done' }] },
    ])
    const blocks = subagentRunBodyBlocks(payload)
    expect(blocks).toContain('trace')
    expect(blocks).toContain('error')
    expect(blocks).not.toContain('output')
  })

  it('uses the final assistant stopReason as the current terminal state', () => {
    const terminalError = buildSubagentRunPayload(
      { subagent: 'explore', task: 'T' },
      {
        isError: false,
        content: [],
        details: {
          messages: [
            { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'Earlier response' }] },
            { role: 'assistant', stopReason: 'error', content: [] },
          ],
        },
      },
      false,
      'concise',
      t,
    )
    expect(terminalError.status).toBe('error')
    expect(terminalError.statusLabel).toBe('Explore failed')
    expect(terminalError.errorMessage).toBe('')
    expect(terminalError.errorSource).toBe('fallback')
    expect(subagentRunBodyBlocks(terminalError)).toContain('error')

    const recovered = buildSubagentRunPayload(
      { subagent: 'explore', task: 'T' },
      {
        isError: false,
        content: [],
        details: {
          messages: [
            { role: 'assistant', stopReason: 'error', errorMessage: 'Old failure', content: [] },
            { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'Recovered' }] },
          ],
        },
      },
      false,
      'concise',
      t,
    )
    expect(recovered.status).toBe('done')
    expect(recovered.errorMessage).toBe('')
    expect(recovered.errorSource).toBeUndefined()
  })

  it('extracts the final assistant error when the outer result reports success', () => {
    const payload = buildSubagentRunPayload(
      { subagent: 'explore', task: 'T' },
      {
        isError: false,
        content: [],
        details: {
          messages: [
            { role: 'assistant', stopReason: 'error', errorMessage: '  Provider failed  ', content: [] },
          ],
        },
      },
      false,
      'concise',
      t,
    )
    expect(payload.status).toBe('error')
    expect(payload.errorMessage).toBe('Provider failed')
    expect(payload.errorSource).toBe('trace')
  })

  it('lets a final aborted assistant override an inaccurate streaming outer state', () => {
    const payload = buildSubagentRunPayload(
      { subagent: 'explore', task: 'T' },
      {
        isError: false,
        content: [],
        details: {
          messages: [{ role: 'assistant', stopReason: 'aborted', errorMessage: 'Request aborted', content: [] }],
        },
      },
      true,
      'concise',
      t,
    )
    expect(payload.status).toBe('error')
    expect(payload.errorMessage).toBe('Request aborted')
    expect(payload.errorSource).toBe('trace')
  })

  it('extracts the last concrete assistant error from the trace', () => {
    const payload = buildSubagentRunPayload(
      { subagent: 'explore', task: 'T' },
      {
        isError: true,
        content: [],
        details: {
          messages: [
            { role: 'assistant', stopReason: 'error', errorMessage: 'First failure', content: [] },
            { role: 'assistant', stopReason: 'error', errorMessage: '  Final failure  ', content: [] },
          ],
        },
      },
      false,
      'concise',
      t,
    )
    expect(payload.errorMessage).toBe('Final failure')
    expect(payload.errorSource).toBe('trace')
  })

  it('falls back from empty trace errors to error output, then to a localized fallback state', () => {
    const withOutput = buildSubagentRunPayload(
      { subagent: 'explore', task: 'T' },
      {
        isError: true,
        content: [{ type: 'text', text: 'Tool execution failed' }],
        details: { messages: [{ role: 'assistant', stopReason: 'error', errorMessage: '   ', content: [] }] },
      },
      false,
      'concise',
      t,
    )
    expect(withOutput.errorMessage).toBe('Tool execution failed')
    expect(withOutput.errorSource).toBe('output')

    const withoutDetails = buildSubagentRunPayload(
      { subagent: 'explore', task: 'T' },
      { isError: true, content: [], details: { messages: [] } },
      false,
      'concise',
      t,
    )
    expect(withoutDetails.errorMessage).toBe('')
    expect(withoutDetails.errorSource).toBe('fallback')
  })

  it('marks aborted or errored runs as error', () => {
    const aborted = buildSubagentRunPayload(
      { subagent: 'explore', task: 'T' },
      { isError: true, details: { aborted: true } },
      false,
      'concise',
      t,
    )
    expect(aborted.status).toBe('error')
  })
})

describe('subagentRunBodyBlocks', () => {
  function payload(overrides: Partial<Parameters<typeof subagentRunBodyBlocks>[0]> = {}) {
    return {
      task: 'T',
      context: '',
      expectedOutput: '',
      detailed: false,
      traceMessages: [],
      output: '',
      input: '',
      details: '',
      ...overrides,
    }
  }

  it('removes the duplicated native assistant error from the trace display only', () => {
    const traceMessages = [
      { role: 'assistant', content: [{ type: 'text', text: 'Before' }] },
      { role: 'assistant', stopReason: 'error', errorMessage: 'Provider failed', content: [] },
    ]
    const display = subagentRunTraceMessagesForDisplay({
      status: 'error',
      errorSource: 'trace',
      errorMessage: 'Provider failed',
      traceMessages,
    })
    expect(display).toEqual([
      traceMessages[0],
      { role: 'assistant', stopReason: undefined, errorMessage: undefined, content: [] },
    ])
    expect(traceMessages[1]).toMatchObject({ stopReason: 'error', errorMessage: 'Provider failed' })
  })

  it('keeps trace messages unchanged when the error comes from output', () => {
    const traceMessages = [{ role: 'assistant', stopReason: 'error', errorMessage: 'Trace failure', content: [] }]
    expect(subagentRunTraceMessagesForDisplay({
      status: 'error',
      errorSource: 'output',
      errorMessage: 'Output failure',
      traceMessages,
    })).toBe(traceMessages)
  })

  it('renders the canonical block order: task → summary → trace → input → details', () => {
    expect(subagentRunBodyBlocks(payload({
      detailed: true,
      traceMessages: [{ role: 'assistant', content: [] }],
      input: '{}',
      details: '{}',
    }))).toEqual(['task', 'summary', 'trace', 'input', 'details'])
  })

  it('shows output instead of trace when there is no trace', () => {
    expect(subagentRunBodyBlocks(payload({ output: 'Done' }))).toEqual(['task', 'output'])
  })

  it('inserts the meta block right after task when model/thinkingLevel exist, regardless of detailed mode', () => {
    expect(subagentRunBodyBlocks(payload({
      model: { mode: 'inherit', inherited: true, provider: 'anthropic', id: 'claude-sonnet-4' },
      thinkingLevel: 'high',
    }))).toEqual(['task', 'meta'])
    expect(subagentRunBodyBlocks(payload({ thinkingLevel: 'off' }))).toEqual(['task', 'meta'])
    expect(subagentRunBodyBlocks(payload({
      detailed: true,
      model: { mode: 'fixed', provider: 'mock', id: 'fixed-model' },
      traceMessages: [{ role: 'assistant', content: [] }],
      input: '{}',
      details: '{}',
    }))).toEqual(['task', 'meta', 'summary', 'trace', 'input', 'details'])
  })

  it('omits the meta block when the model has no displayable identity', () => {
    expect(subagentRunBodyBlocks(payload({ model: { mode: 'inherit', inherited: true } }))).toEqual(['task'])
    expect(subagentRunBodyBlocks(payload({ model: { mode: 'fixed', inherited: false } }))).toEqual(['task'])
  })

  it('renders trace, a separate error block, and non-duplicate output for failed runs', () => {
    expect(subagentRunBodyBlocks(payload({
      status: 'error',
      traceMessages: [{ role: 'assistant', content: [] }],
      errorMessage: 'Trace failure',
      errorSource: 'trace',
      output: 'Additional output',
    }))).toEqual(['task', 'trace', 'error', 'output'])
  })

  it('does not repeat output that is already used as the error reason', () => {
    expect(subagentRunBodyBlocks(payload({
      status: 'error',
      traceMessages: [{ role: 'assistant', content: [] }],
      errorMessage: 'Failed',
      errorSource: 'output',
      output: 'Failed',
    }))).toEqual(['task', 'trace', 'error'])
  })

  it('hides successful output when a trace is present', () => {
    expect(subagentRunBodyBlocks(payload({
      status: 'done',
      traceMessages: [{ role: 'assistant', content: [] }],
      output: 'Done',
    }))).toEqual(['task', 'trace'])
  })

  it('keeps input/details to detailed mode only', () => {
    expect(subagentRunBodyBlocks(payload({ input: '{}', details: '{}' }))).toEqual(['task'])
    expect(subagentRunBodyBlocks(payload({ detailed: true, input: '', details: '' }))).toEqual(['task', 'summary'])
  })

  it('omits the task block when nothing is present', () => {
    expect(subagentRunBodyBlocks(payload({ task: '', context: '', expectedOutput: '' }))).toEqual([])
  })
})

describe('subagent run meta labels', () => {
  it('prefers provider/id and falls back to name/id/provider', () => {
    expect(subagentRunModelLabel({ mode: 'inherit', provider: 'anthropic', id: 'claude-sonnet-4' })).toBe('anthropic / claude-sonnet-4')
    expect(subagentRunModelLabel({ mode: 'fixed', name: 'Sonnet' })).toBe('Sonnet')
    expect(subagentRunModelLabel({ mode: 'fixed', providerId: 'custom', modelId: 'local-1' })).toBe('custom / local-1')
    expect(subagentRunModelLabel({ mode: 'fixed' })).toBe('')
    expect(subagentRunModelLabel(undefined)).toBe('')
  })

  it('maps every thinking level to the shared i18n key', () => {
    expect(subagentThinkingLevelLabelKey('off')).toBe('thinkingOff')
    expect(subagentThinkingLevelLabelKey('low')).toBe('thinkingLow')
    expect(subagentThinkingLevelLabelKey('medium')).toBe('thinkingMedium')
    expect(subagentThinkingLevelLabelKey('high')).toBe('thinkingHigh')
    expect(subagentThinkingLevelLabelKey('xhigh')).toBe('thinkingXHigh')
  })
})
