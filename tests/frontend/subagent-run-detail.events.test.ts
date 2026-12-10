import { describe, expect, it } from 'vitest'
import type { SubagentRunI18n, SubagentToolDisplayMode } from '../../src/lib/subagent-run-detail'
import {
  SubagentRunEventPublisher,
  SubagentRunStore,
  subagentRunPayloadFromToolEvent,
} from '../../src/lib/subagent-run-detail'
import {
  createTestSubagentRunPayload as testPayload,
  subagentRunTestI18n as t,
} from './helpers/subagent-run-detail-test-helpers'

describe('subagentRunPayloadFromToolEvent', () => {
  const startEvent = {
    toolCallId: 'call-9',
    toolName: 'run_subagent',
    sessionId: 'parent-session',
    args: { subagent: 'explore', task: 'Find the entry' },
    partialResult: {
      content: [],
      details: { subagent: 'explore', quickforgeTiming: { startedAt: 100 }, messages: [] },
    },
  }

  it('builds a running payload from a start event with args and partialResult', () => {
    const payload = subagentRunPayloadFromToolEvent(startEvent, true, undefined, 'detailed', t)
    expect(payload?.runId).toBe('call-9')
    expect(payload?.status).toBe('running')
    expect(payload?.task).toBe('Find the entry')
    expect(payload?.timing?.startedAt).toBe(100)
  })

  it('ignores non-run_subagent events', () => {
    const payload = subagentRunPayloadFromToolEvent(
      { toolCallId: 'c', toolName: 'run_command', args: { command: 'ls' } },
      true,
      undefined,
      'concise',
      t,
    )
    expect(payload).toBeUndefined()
  })

  it('backs up missing args with cachedArgs on update', () => {
    const update = {
      toolCallId: 'call-9',
      toolName: 'run_subagent',
      partialResult: { content: [], details: { messages: [] } },
    }
    const payload = subagentRunPayloadFromToolEvent(update, true, { subagent: 'explore', task: 'Find the entry' }, 'concise', t)
    expect(payload?.status).toBe('running')
    expect(payload?.task).toBe('Find the entry')
  })

  it('backs up timing from previousTiming when the event has none', () => {
    const update = {
      toolCallId: 'call-9',
      toolName: 'run_subagent',
      partialResult: { content: [], details: { messages: [] } },
    }
    const previous = testPayload('call-9', 'running', { timing: { startedAt: 100, durationMs: 5 } })
    const payload = subagentRunPayloadFromToolEvent(
      update,
      true,
      { subagent: 'explore', task: 'T' },
      'concise',
      t,
      previous,
    )
    expect(payload?.timing?.startedAt).toBe(100)
    expect(payload?.timing?.durationMs).toBe(5)
  })

  it('backfills missing pendingToolCalls on running frames from the previous payload', () => {
    const previous = testPayload('call-9', 'running', {
      canonicalToolCallId: 'call-9',
      pendingToolCalls: ['inner-1'],
      details: JSON.stringify({ toolCallId: 'call-9', messages: [], pendingToolCalls: ['inner-1'] }),
    })
    const update = {
      toolCallId: 'call-9',
      toolName: 'run_subagent',
      partialResult: { content: [], details: { toolCallId: 'call-9', messages: [] } },
    }
    const payload = subagentRunPayloadFromToolEvent(update, true, { subagent: 'explore', task: 'T' }, 'concise', t, previous)
    expect(payload?.status).toBe('running')
    expect(payload?.pendingToolCalls).toEqual(['inner-1'])
  })

  it('keeps event-provided pendingToolCalls over the previous payload on running frames', () => {
    const previous = testPayload('call-9', 'running', {
      canonicalToolCallId: 'call-9',
      pendingToolCalls: ['inner-1'],
      details: JSON.stringify({ toolCallId: 'call-9', messages: [], pendingToolCalls: ['inner-1'] }),
    })
    const update = {
      toolCallId: 'call-9',
      toolName: 'run_subagent',
      partialResult: { content: [], details: { toolCallId: 'call-9', messages: [], pendingToolCalls: [] } },
    }
    const payload = subagentRunPayloadFromToolEvent(update, true, { subagent: 'explore', task: 'T' }, 'concise', t, previous)
    expect(payload?.status).toBe('running')
    expect(payload?.pendingToolCalls).toEqual([])
  })

  it('restores the previous details when a running update carries no partialResult', () => {
    const previous = testPayload('call-9', 'running', {
      canonicalToolCallId: 'call-9',
      pendingToolCalls: ['inner-1'],
      details: JSON.stringify({ toolCallId: 'call-9', messages: [], pendingToolCalls: ['inner-1'] }),
    })
    const payload = subagentRunPayloadFromToolEvent(
      { toolCallId: 'call-9', toolName: 'run_subagent' },
      true,
      { subagent: 'explore', task: 'T' },
      'concise',
      t,
      previous,
    )
    expect(payload?.status).toBe('running')
    expect(payload?.pendingToolCalls).toEqual(['inner-1'])
  })

  it('does not resurrect previous pendingToolCalls on a terminal frame with its own details', () => {
    const previous = testPayload('call-9', 'running', {
      canonicalToolCallId: 'call-9',
      pendingToolCalls: ['inner-1'],
      details: JSON.stringify({ toolCallId: 'call-9', messages: [], pendingToolCalls: ['inner-1'] }),
    })
    const endEvent = {
      toolCallId: 'call-9',
      toolName: 'run_subagent',
      result: {
        content: [{ type: 'text', text: 'done' }],
        details: { toolCallId: 'call-9', quickforgeTiming: { startedAt: 100, finishedAt: 200 } },
      },
    }
    const payload = subagentRunPayloadFromToolEvent(endEvent, false, { subagent: 'explore', task: 'T' }, 'concise', t, previous)
    expect(payload?.status).toBe('done')
    expect(payload?.pendingToolCalls).toEqual([])
  })

  it('marks an end event with isError as error and without as done', () => {
    const endEvent = {
      toolCallId: 'call-9',
      toolName: 'run_subagent',
      result: {
        content: [{ type: 'text', text: 'done' }],
        details: { quickforgeTiming: { startedAt: 100, finishedAt: 200, durationMs: 100 } },
      },
    }
    const done = subagentRunPayloadFromToolEvent(endEvent, false, { subagent: 'explore', task: 'T' }, 'concise', t)
    expect(done?.status).toBe('done')
    expect(done?.output).toBe('done')
    const failed = subagentRunPayloadFromToolEvent({ ...endEvent, isError: true }, false, { subagent: 'explore', task: 'T' }, 'concise', t)
    expect(failed?.status).toBe('error')
  })
})

describe('SubagentRunEventPublisher', () => {
  const tStub: SubagentRunI18n = (key, params) => {
    if (key === 'subagentRunning') return `${params?.name ?? ''} running`
    if (key === 'subagentCompleted') return `${params?.name ?? ''} completed`
    if (key === 'subagentFailed') return `${params?.name ?? ''} failed`
    return key
  }

  function createPublisher(store: SubagentRunStore, mode: SubagentToolDisplayMode = 'concise') {
    return new SubagentRunEventPublisher({ store, t: tStub, getToolDisplayMode: () => mode })
  }

  const startEvent = {
    toolCallId: 'call-9',
    toolName: 'run_subagent',
    args: { subagent: 'explore', task: 'Find' },
  }

  it('publishes start and follows with updates/ends that lack args and toolName', () => {
    const store = new SubagentRunStore()
    const publisher = createPublisher(store)
    publisher.handleToolStart(startEvent)
    expect(store.get('call-9')?.status).toBe('running')
    expect(store.get('call-9')?.task).toBe('Find')

    publisher.handleToolUpdate({ toolCallId: 'call-9', partialResult: { content: [], details: { messages: [] } } })
    expect(store.get('call-9')?.status).toBe('running')
    expect(store.get('call-9')?.task).toBe('Find')

    publisher.handleToolEnd({
      toolCallId: 'call-9',
      result: {
        content: [{ type: 'text', text: 'ok' }],
        details: { quickforgeTiming: { startedAt: 100, finishedAt: 200, durationMs: 100 } },
      },
    })
    expect(store.get('call-9')?.status).toBe('done')
    expect(store.get('call-9')?.output).toBe('ok')
  })

  it('uses the canonical start event so the published payload is running with timing', () => {
    const store = new SubagentRunStore()
    const publisher = createPublisher(store)
    publisher.handleToolStart(startEvent)
    const start = store.get('call-9')
    expect(start?.status).toBe('running')
    expect(start?.details).toContain('quickforgeTiming')
  })

  it('backs up timing from the previous payload when updates carry none', () => {
    const store = new SubagentRunStore()
    const publisher = createPublisher(store)
    publisher.handleToolStart(startEvent)
    publisher.handleToolUpdate({ toolCallId: 'call-9', partialResult: { content: [], details: { messages: [] } } })
    const update = store.get('call-9')
    expect(update?.timing?.startedAt).toBeTypeOf('number')
  })

  it('preserves the previous trace and metadata when terminal details are empty', () => {
    const store = new SubagentRunStore()
    const publisher = createPublisher(store)
    publisher.handleToolStart(startEvent)
    publisher.handleToolUpdate({
      toolCallId: 'call-9',
      partialResult: {
        content: [],
        details: {
          label: 'Explore',
          toolCalls: 2,
          messages: [{ role: 'assistant', content: [{ type: 'text', text: 'Investigating' }] }],
          allowedTools: ['read_file'],
        },
      },
    })

    publisher.handleToolEnd({
      toolCallId: 'call-9',
      result: { content: [{ type: 'text', text: 'done' }], details: {} },
    })

    const completed = store.get('call-9')
    expect(completed?.status).toBe('done')
    expect(completed?.traceMessages).toEqual([
      { role: 'assistant', content: [{ type: 'text', text: 'Investigating' }] },
    ])
    expect(completed?.toolCalls).toBe(2)
    expect(completed?.allowedTools).toEqual(['read_file'])
  })

  it('preserves previous error output when an error end event omits its final result body', () => {
    const store = new SubagentRunStore()
    const publisher = createPublisher(store)
    publisher.handleToolStart(startEvent)
    publisher.handleToolUpdate({
      toolCallId: 'call-9',
      partialResult: {
        isError: true,
        content: [{ type: 'text', text: 'Provider failed' }],
        details: { messages: [] },
      },
    })

    publisher.handleToolEnd({ toolCallId: 'call-9', isError: true })
    const failed = store.get('call-9')
    expect(failed?.status).toBe('error')
    expect(failed?.errorMessage).toBe('Provider failed')
    expect(failed?.errorSource).toBe('output')
  })

  it('keeps pending tool calls running across updates that omit them', () => {
    const store = new SubagentRunStore()
    const publisher = createPublisher(store)
    publisher.handleToolStart(startEvent)
    publisher.handleToolUpdate({
      toolCallId: 'call-9',
      partialResult: {
        content: [],
        details: { toolCallId: 'call-9', messages: [], pendingToolCalls: ['inner-1'] },
      },
    })
    publisher.handleToolUpdate({
      toolCallId: 'call-9',
      partialResult: { content: [], details: { toolCallId: 'call-9', messages: [] } },
    })
    const payload = store.get('call-9')
    expect(payload?.status).toBe('running')
    expect(payload?.pendingToolCalls).toEqual(['inner-1'])
  })

  it('clears the cache after end so later updates are ignored', () => {
    const store = new SubagentRunStore()
    const publisher = createPublisher(store)
    publisher.handleToolStart(startEvent)
    publisher.handleToolEnd({ toolCallId: 'call-9', result: { content: [], details: {} } })
    const sizeAfterEnd = store.size
    publisher.handleToolUpdate({ toolCallId: 'call-9', partialResult: { content: [], details: { messages: [] } } })
    expect(store.size).toBe(sizeAfterEnd)
  })

  it('ignores non-run_subagent tools and never caches them', () => {
    const store = new SubagentRunStore()
    const publisher = createPublisher(store)
    expect(publisher.handleToolStart({ toolCallId: 'c1', toolName: 'run_command', args: { command: 'ls' } })).toBeUndefined()
    expect(publisher.handleToolUpdate({ toolCallId: 'c1', partialResult: { content: [], details: {} } })).toBeUndefined()
    expect(publisher.handleToolEnd({ toolCallId: 'c1', result: { content: [], details: {} } })).toBeUndefined()
    expect(store.size).toBe(0)
  })

  it('does not publish when the start event has no args', () => {
    const store = new SubagentRunStore()
    const publisher = createPublisher(store)
    expect(publisher.handleToolStart({ toolCallId: 'call-9', toolName: 'run_subagent' })).toBeUndefined()
    expect(store.size).toBe(0)
  })

  it('recovers when start lacks args but a later update provides them', () => {
    const store = new SubagentRunStore()
    const publisher = createPublisher(store)
    expect(publisher.handleToolStart({ toolCallId: 'call-9', toolName: 'run_subagent' })).toBeUndefined()
    const update = publisher.handleToolUpdate({
      toolCallId: 'call-9',
      toolName: 'run_subagent',
      args: { subagent: 'explore', task: 'Recovered' },
      partialResult: { content: [], details: { messages: [] } },
    })
    expect(update?.task).toBe('Recovered')
    expect(store.get('call-9')?.status).toBe('running')
  })

  it('dispose clears cached args/toolName so later events are ignored', () => {
    const store = new SubagentRunStore()
    const publisher = createPublisher(store)
    publisher.handleToolStart(startEvent)
    publisher.dispose()
    publisher.handleToolUpdate({ toolCallId: 'call-9', partialResult: { content: [], details: {} } })
    publisher.handleToolEnd({ toolCallId: 'call-9', result: { content: [], details: {} } })
    expect(store.size).toBe(1)
  })
})
