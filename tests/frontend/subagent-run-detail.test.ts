import { describe, expect, it } from 'vitest'
import type { SubagentRunStatus } from '../../src/lib/subagent-run-detail'
import {
  buildSubagentRunPayload,
  canOpenSubagentRunPayload,
  canPublishSubagentRunPayload,
  subagentRunFingerprint,
  subagentRunId,
} from '../../src/lib/subagent-run-detail'
import {
  createTestSubagentRunPayload as testPayload,
  subagentRunTestI18n as t,
} from './helpers/subagent-run-detail-test-helpers'

describe('subagent run detail payload', () => {
  it('uses details.sessionId as the stable run id', () => {
    const payload = buildSubagentRunPayload(
      { subagent: 'explore', task: 'Find the entry point' },
      {
        details: {
          subagent: 'explore',
          label: 'Explore',
          sessionId: 'parent:subagent:explore:abc-123',
          toolCalls: 3,
          allowedTools: ['read_file', 'grep_files'],
          messages: [
            { role: 'assistant', content: [{ type: 'text', text: 'Plan' }] },
            { role: 'toolResult', toolCallId: 'missing', content: [] },
          ],
          tools: [],
          pendingToolCalls: ['tool-1'],
        },
        content: [{ type: 'text', text: 'Done exploring' }],
      },
      false,
      'detailed',
      t,
    )

    expect(payload.runId).toBe('parent:subagent:explore:abc-123')
    expect(payload.name).toBe('explore')
    expect(payload.label).toBe('Explore')
    expect(payload.status).toBe('done')
    expect(payload.statusLabel).toBe('Explore completed')
    expect(payload.toolCalls).toBe(3)
    expect(payload.allowedTools).toEqual(['read_file', 'grep_files'])
    expect(payload.output).toBe('Done exploring')
    expect(payload.detailed).toBe(true)
    expect(payload.traceMessages).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'Plan' }] },
    ])
    expect(payload.pendingToolCalls).toEqual(['tool-1'])
  })

  it('falls back to name:task when sessionId is missing (old messages)', () => {
    const payload = buildSubagentRunPayload(
      { subagent: 'general', task: 'Summarize' },
      { details: { label: 'General' }, content: [] },
      false,
      'concise',
      t,
    )
    expect(payload.runId).toBe('general:Summarize')
    expect(payload.detailed).toBe(false)
  })

  it('treats streaming runs as running', () => {
    const payload = buildSubagentRunPayload(
      { subagent: 'explore', task: 'T' },
      { details: { subagent: 'explore' } },
      true,
      'concise',
      t,
    )
    expect(payload.status).toBe('running')
  })

  it('treats a tool call without a result as called', () => {
    const called = buildSubagentRunPayload(
      { subagent: 'explore', task: 'T' },
      undefined,
      false,
      'concise',
      t,
    )
    expect(called.status).toBe('called')
  })

  it('preserves the trace timeline order and keeps every mapped result in place', () => {
    const plan = { role: 'assistant', content: [{ type: 'text', text: 'Plan' }] }
    const firstTool = {
      role: 'assistant',
      content: [{ type: 'toolCall', id: 'tool-a', name: 'read_file', arguments: {} }],
    }
    const firstResult = { role: 'toolResult', toolCallId: 'tool-a', content: [] }
    const secondTool = {
      role: 'assistant',
      content: [{ type: 'toolCall', id: 'tool-b', name: 'edit_file', arguments: {} }],
    }
    const secondResult = { role: 'toolResult', toolCallId: 'tool-b', content: [] }
    const summary = { role: 'assistant', content: [{ type: 'text', text: 'Done' }] }

    const payload = buildSubagentRunPayload(
      { subagent: 'explore', task: 'Find' },
      {
        details: {
          subagent: 'explore',
          sessionId: 'run-with-tools',
          messages: [
            plan,
            firstTool,
            firstResult,
            { role: 'toolResult', toolCallId: 'orphan', content: [] },
            secondTool,
            secondResult,
            summary,
          ],
          tools: [],
          pendingToolCalls: [],
        },
        content: [],
      },
      false,
      'detailed',
      t,
    )
    expect(payload.traceMessages).toEqual([plan, firstTool, firstResult, secondTool, secondResult, summary])
  })

  it('always computes input/details JSON for panel display', () => {
    const payload = buildSubagentRunPayload(
      { subagent: 'explore', task: 'Find' },
      { details: { subagent: 'explore', toolCalls: 1 }, content: [] },
      false,
      'concise',
      t,
    )
    expect(payload.input).toContain('"Find"')
    expect(payload.details).toContain('"toolCalls"')
  })

  it('prefers a top-level toolResult toolCallId over details.sessionId', () => {
    const payload = buildSubagentRunPayload(
      { subagent: 'explore', task: 'Find' },
      {
        toolCallId: 'call-top-level',
        details: { subagent: 'explore', sessionId: 'child-session' },
        content: [],
      },
      true,
      'concise',
      t,
    )
    expect(payload.runId).toBe('call-top-level')
    expect(payload.canonicalToolCallId).toBe('call-top-level')
  })

  it('keeps the same top-level toolCallId when the final toolResult is rebuilt without details.toolCallId', () => {
    const running = buildSubagentRunPayload(
      { subagent: 'general', task: 'Implement' },
      { toolCallId: 'call-stable', details: { sessionId: 'parent-session' }, content: [] },
      true,
      'concise',
      t,
    )
    const completed = buildSubagentRunPayload(
      { subagent: 'general', task: 'Implement' },
      { toolCallId: 'call-stable', details: { sessionId: 'child-session' }, content: [{ type: 'text', text: 'done' }] },
      false,
      'concise',
      t,
    )
    expect(running.runId).toBe('call-stable')
    expect(completed.runId).toBe(running.runId)
    expect(completed.status).toBe('done')
  })

  it.each([
    ['canonical called', 'called', 'call-1', true, true],
    ['canonical running', 'running', 'call-1', true, true],
    ['canonical done', 'done', 'call-1', true, true],
    ['canonical error', 'error', 'call-1', true, true],
    ['name:task called', 'called', undefined, false, false],
    ['name:task running', 'running', undefined, false, false],
    ['name:task done', 'done', undefined, false, true],
    ['name:task error', 'error', undefined, false, true],
  ] as const)('applies publish/open policy for %s', (_label, status, canonicalToolCallId, publish, open) => {
    const payload = buildSubagentRunPayload(
      { subagent: 'explore', task: 'Find' },
      status === 'called'
        ? undefined
        : { ...(canonicalToolCallId ? { toolCallId: canonicalToolCallId } : {}), isError: status === 'error', details: {}, content: [] },
      status === 'running',
      'concise',
      t,
      canonicalToolCallId,
    )
    expect(canPublishSubagentRunPayload(payload)).toBe(publish)
    expect(canOpenSubagentRunPayload(payload)).toBe(open)
  })

  it.each([
    ['called', false, false],
    ['running', false, false],
    ['done', false, true],
    ['error', false, true],
  ] as const)('applies publish/open policy to sessionId history in %s', (status, publish, open) => {
    const payload = testPayload('historical-session', status)
    expect(canPublishSubagentRunPayload(payload)).toBe(publish)
    expect(canOpenSubagentRunPayload(payload)).toBe(open)
  })

  it('prefers an explicit toolCallId as the run id over details.sessionId', () => {
    const payload = buildSubagentRunPayload(
      { subagent: 'explore', task: 'Find' },
      { details: { subagent: 'explore', sessionId: 'run-legacy' }, content: [] },
      false,
      'concise',
      t,
      'call-9',
    )
    expect(payload.runId).toBe('call-9')
  })

  it('parses the runtime model and thinking level from details', () => {
    const payload = buildSubagentRunPayload(
      { subagent: 'explore', task: 'Find' },
      {
        details: {
          subagent: 'explore',
          toolCallId: 'call-meta',
          model: { mode: 'inherit', inherited: true, provider: 'anthropic', id: 'claude-sonnet-4' },
          thinkingLevel: 'high',
        },
        content: [],
      },
      false,
      'concise',
      t,
    )
    expect(payload.model).toEqual({ mode: 'inherit', inherited: true, provider: 'anthropic', id: 'claude-sonnet-4' })
    expect(payload.thinkingLevel).toBe('high')
  })

  it('ignores malformed model/thinkingLevel details', () => {
    const malformed = buildSubagentRunPayload(
      { subagent: 'explore', task: 'Find' },
      { details: { subagent: 'explore', model: { mode: 'weird' }, thinkingLevel: 'inherit' }, content: [] },
      false,
      'concise',
      t,
    )
    expect(malformed.model).toBeUndefined()
    expect(malformed.thinkingLevel).toBeUndefined()

    const unknownLevel = buildSubagentRunPayload(
      { subagent: 'explore', task: 'Find' },
      { details: { subagent: 'explore', thinkingLevel: 'weird' }, content: [] },
      false,
      'concise',
      t,
    )
    expect(unknownLevel.thinkingLevel).toBeUndefined()
  })
})

describe('subagentRunId', () => {
  it('prefers an explicit toolCallId over sessionId', () => {
    expect(subagentRunId({ sessionId: 'run-1' }, 'explore', 'T', 'call-9')).toBe('call-9')
  })

  it('prefers details.toolCallId and stays stable across sessionId changes', () => {
    expect(subagentRunId({ sessionId: 'parent:sub', toolCallId: 'call-9' }, 'explore', 'T')).toBe('call-9')
    expect(subagentRunId({ sessionId: 'sub-agent-child', toolCallId: 'call-9' }, 'explore', 'T')).toBe('call-9')
  })

  it('uses sessionId only as the legacy fallback when no toolCallId exists', () => {
    expect(subagentRunId({ sessionId: 'run-1' }, 'explore', 'T')).toBe('run-1')
  })

  it('falls back to name:task', () => {
    expect(subagentRunId({}, 'general', 'Do work')).toBe('general:Do work')
  })

  it('returns empty string when nothing is available', () => {
    expect(subagentRunId(undefined, '', '')).toBe('')
  })
})

describe('subagentRunFingerprint', () => {
  function basePayload() {
    return {
      runId: 'run-1',
      name: 'explore',
      label: 'Explore',
      task: 'T',
      context: '',
      expectedOutput: '',
      status: 'running' as SubagentRunStatus,
      statusLabel: 'Explore running',
      timing: { durationMs: 100 },
      toolCalls: 1,
      allowedTools: ['read_file'],
      traceMessages: [],
      tools: [],
      pendingToolCalls: [],
      input: '',
      details: '',
      output: '',
      detailed: false,
    }
  }

  it('changes when status/toolCalls/messages change', () => {
    const a = subagentRunFingerprint(basePayload())
    const b = subagentRunFingerprint({ ...basePayload(), toolCalls: 2 })
    const c = subagentRunFingerprint({
      ...basePayload(),
      traceMessages: [{ role: 'assistant', content: [{ type: 'text', text: 'New message' }] }],
    })
    expect(a).not.toBe(b)
    expect(a).not.toBe(c)
  })

  it('changes when same-length text content changes in trace/details/output', () => {
    const outputA = subagentRunFingerprint({ ...basePayload(), output: 'ab' })
    const outputB = subagentRunFingerprint({ ...basePayload(), output: 'cd' })
    expect(outputA).not.toBe(outputB)

    const detailsA = subagentRunFingerprint({ ...basePayload(), details: '{"a":1}' })
    const detailsB = subagentRunFingerprint({ ...basePayload(), details: '{"b":2}' })
    expect(detailsA).not.toBe(detailsB)

    const traceA = subagentRunFingerprint({
      ...basePayload(),
      traceMessages: [{ role: 'assistant', content: [{ type: 'text', text: 'aaaa' }] }],
    })
    const traceB = subagentRunFingerprint({
      ...basePayload(),
      traceMessages: [{ role: 'assistant', content: [{ type: 'text', text: 'bbbb' }] }],
    })
    expect(traceA).not.toBe(traceB)
  })

  it('changes when visible metadata changes', () => {
    const baseline = subagentRunFingerprint(basePayload())
    const variants = [
      { ...basePayload(), canonicalToolCallId: 'call-2' },
      { ...basePayload(), label: 'Updated Explore' },
      { ...basePayload(), task: 'Updated task' },
      { ...basePayload(), context: 'Updated context' },
      { ...basePayload(), expectedOutput: 'Updated output expectation' },
      { ...basePayload(), allowedTools: ['grep_files'] },
      { ...basePayload(), tools: [{ name: 'grep_files' }] },
      { ...basePayload(), pendingToolCalls: ['tool-1'] },
      { ...basePayload(), detailed: true },
    ]
    variants.forEach((variant) => expect(subagentRunFingerprint(variant)).not.toBe(baseline))
  })

  it('is stable for identical payloads', () => {
    expect(subagentRunFingerprint(basePayload())).toBe(subagentRunFingerprint(basePayload()))
  })
})
