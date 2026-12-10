import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { describe, expect, it, vi } from 'vitest'
import {
  createServerAgent,
  deferred,
  flushPromises,
  latestEventSource,
  setupServerAgentTestLifecycle,
} from './helpers/server-agent-test-helpers'

describe('ServerAgent streaming and sync', () => {
  setupServerAgentTestLifecycle()

  it('refreshes visible messages from the server on demand', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        stateVersion: 2,
        messages: [
          { role: 'user', content: 'first' },
          { role: 'assistant', content: 'reply' },
          { role: 'user', content: 'second' },
        ],
        isStreaming: false,
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [{ role: 'user', content: 'first' }] as AgentMessage[],
        stateVersion: 1,
      },
    })

    try {
      await agent.syncState()

      expect(fetchMock).toHaveBeenCalledWith(
        '/api/agents/session-1/state',
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      )
      expect(agent.state.messages.map((message) => message.content)).toEqual(['first', 'reply', 'second'])
    } finally {
      agent.dispose()
    }
  })

  it('does not let a stale forced state refresh overwrite newer messages', async () => {
    const stateResponse = deferred<Record<string, unknown>>()
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => stateResponse.promise,
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [{ role: 'user', content: 'before' }] as AgentMessage[],
        isStreaming: true,
        stateVersion: 1,
      },
    })

    try {
      const eventSource = latestEventSource()
      eventSource.emit('agent_end', { sessionId: 'session-1', stateVersion: 2 })
      await flushPromises()

      expect(fetchMock).toHaveBeenCalledWith(
        '/api/agents/session-1/state',
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      )

      const rolledBackMessages = [] as AgentMessage[]
      eventSource.emit('messages_replaced', {
        sessionId: 'session-1',
        stateVersion: 3,
        messages: rolledBackMessages,
      })
      expect(agent.state.messages).toEqual(rolledBackMessages)

      stateResponse.resolve({
        stateVersion: 2,
        messages: [
          { role: 'user', content: 'before' },
          { role: 'assistant', content: 'stale response' },
        ],
        isStreaming: false,
      })
      await flushPromises()

      expect(agent.state.messages).toEqual(rolledBackMessages)
    } finally {
      agent.dispose()
    }
  })

  it('keeps streaming after an error event until agent_end arrives', async () => {
    vi.useFakeTimers()
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [], stateVersion: 1 },
    })

    try {
      const eventSource = latestEventSource()
      eventSource.emit('agent_start', { sessionId: 'session-1', stateVersion: 2 })
      expect(agent.state.isStreaming).toBe(true)

      eventSource.emit('error', {
        sessionId: 'session-1',
        stateVersion: 3,
        error: 'tool failed',
      })
      expect(agent.state.errorMessage).toBe('tool failed')
      expect(agent.state.isStreaming).toBe(true)

      eventSource.emit('agent_end', {
        sessionId: 'session-1',
        stateVersion: 4,
        messages: [],
        errorMessage: 'tool failed',
      })
      expect(agent.state.isStreaming).toBe(false)
    } finally {
      agent.dispose()
      vi.useRealTimers()
    }
  })

  it('steer shows the message immediately and reconciles the server echo in place', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [
          { role: 'user', content: 'first' },
          { role: 'assistant', content: 'working' },
        ] as AgentMessage[],
        isStreaming: true,
      },
    })

    try {
      const seenEvents: string[] = []
      agent.subscribe((event) => { seenEvents.push(event.type) })

      const steered = { role: 'user', content: 'jump ahead', timestamp: 4242 } as unknown as AgentMessage
      await agent.steer(steered)

      expect(agent.state.messages.at(-1)).toBe(steered)
      expect(seenEvents).toContain('message_start')
      expect(fetchMock).toHaveBeenCalledWith('/api/agents/session-1/steer', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: steered }),
      })

      latestEventSource().emit('message_end', { sessionId: 'session-1', message: steered })
      expect(agent.state.messages.filter((message) => (message as { timestamp?: number }).timestamp === 4242)).toHaveLength(1)
      expect(agent.state.messages).toHaveLength(3)
    } finally {
      agent.dispose()
    }
  })

  it('steer rolls the optimistic message back when the server rejects it', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 409 })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [{ role: 'user', content: 'first' }] as AgentMessage[],
        isStreaming: true,
      },
    })

    try {
      const seenEvents: string[] = []
      agent.subscribe((event) => { seenEvents.push(event.type) })
      const before = agent.state.messages

      const steered = { role: 'user', content: 'jump ahead', timestamp: 99 } as unknown as AgentMessage
      await expect(agent.steer(steered)).rejects.toThrow('Failed to steer: HTTP 409')

      expect(agent.state.messages).toEqual(before)
      expect(seenEvents.filter((type) => type === 'message_start')).toHaveLength(2)
    } finally {
      agent.dispose()
    }
  })

  it('ignores SSE events older than the latest server state version', async () => {
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [{ role: 'user', content: 'current' }] as AgentMessage[],
        stateVersion: 3,
      },
    })

    try {
      latestEventSource().emit('messages_replaced', {
        sessionId: 'session-1',
        stateVersion: 2,
        messages: [{ role: 'user', content: 'stale' }],
      })

      expect(agent.state.messages).toEqual([{ role: 'user', content: 'current' }])
    } finally {
      agent.dispose()
    }
  })

  it('exposes SSE message_update frames on state.streamingMessage and clears them on message_end', async () => {
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [{ role: 'user', content: 'go' }] as AgentMessage[],
        isStreaming: true,
        stateVersion: 1,
      },
    })

    try {
      const source = latestEventSource()
      const partial = { role: 'assistant', timestamp: 1, content: [{ type: 'text', text: 'partial body' }] } as AgentMessage
      source.emit('message_update', { sessionId: 'session-1', stateVersion: 2, message: partial })
      expect(agent.state.streamingMessage).toStrictEqual(partial)

      source.emit('message_update', { sessionId: 'session-1', stateVersion: 2 })
      expect(agent.state.streamingMessage).toStrictEqual(partial)

      const final = { ...partial, content: [{ type: 'text', text: 'final body' }] } as AgentMessage
      source.emit('message_end', { sessionId: 'session-1', stateVersion: 3, message: final })
      expect(agent.state.messages.at(-1)).toStrictEqual(final)
      expect(agent.state.streamingMessage).toBeUndefined()

      source.emit('agent_end', { sessionId: 'session-1', stateVersion: 4, messages: [...agent.state.messages] })
      expect(agent.state.streamingMessage).toBeUndefined()
    } finally {
      agent.dispose()
    }
  })

  it('clears a lingering streaming message on turn_end without message data', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }))
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [{ role: 'user', content: 'go' }] as AgentMessage[],
        isStreaming: true,
        stateVersion: 1,
      },
    })

    try {
      const source = latestEventSource()
      const partial = { role: 'assistant', timestamp: 1, content: [{ type: 'text', text: 'partial body' }] } as AgentMessage
      source.emit('message_update', { sessionId: 'session-1', stateVersion: 2, message: partial })
      expect(agent.state.streamingMessage).toStrictEqual(partial)

      source.emit('turn_end', { sessionId: 'session-1', stateVersion: 3 })
      expect(agent.state.streamingMessage).toBeUndefined()
    } finally {
      agent.dispose()
    }
  })

  it('retries status recovery after a timed out watchdog request', async () => {
    vi.useFakeTimers()
    let statusCalls = 0
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/status')) {
        statusCalls += 1
        if (statusCalls === 1) {
          return new Promise((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
          })
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ stateVersion: 2, isStreaming: false, status: 'idle' }),
        })
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ stateVersion: 2, isStreaming: false, messages: [] }),
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [], isStreaming: true, stateVersion: 1 },
    })

    try {
      await vi.advanceTimersByTimeAsync(25_000)
      expect(statusCalls).toBe(1)
      expect(agent.state.isStreaming).toBe(true)

      await vi.advanceTimersByTimeAsync(5_000)
      expect(statusCalls).toBe(2)
      expect(agent.state.isStreaming).toBe(false)
    } finally {
      agent.dispose()
    }
  })

  it('clears a timed out state refresh so a later sync can retry', async () => {
    vi.useFakeTimers()
    let stateCalls = 0
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      stateCalls += 1
      if (stateCalls === 1) {
        return new Promise((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
        })
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ stateVersion: 2, isStreaming: false, messages: [{ role: 'assistant', content: 'recovered' }] }),
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({ sessionId: 'session-1', initialState: { messages: [] } })
    try {
      const firstSync = agent.syncState()
      await vi.advanceTimersByTimeAsync(30_000)
      await firstSync

      await agent.syncState()
      expect(stateCalls).toBe(2)
      expect(agent.state.messages).toEqual([{ role: 'assistant', content: 'recovered' }])
    } finally {
      agent.dispose()
    }
  })

  it('clears streaming when status reports completion even if the state version went backwards', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ stateVersion: 1, isStreaming: false, status: 'idle' }),
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ stateVersion: 1, isStreaming: false, messages: [] }),
      }
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [{ role: 'user', content: 'waiting' }] as AgentMessage[],
        isStreaming: true,
        stateVersion: 5,
      },
    })

    try {
      await vi.advanceTimersByTimeAsync(15_000)

      expect(fetchMock).toHaveBeenCalledWith(
        '/api/agents/session-1/status',
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      )
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/agents/session-1/state',
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      )
      expect(agent.state.isStreaming).toBe(false)
    } finally {
      agent.dispose()
      vi.useRealTimers()
    }
  })

  it('publishes subagent run updates from tool_execution SSE events without the local tool renderer', async () => {
    const { subagentRunStore } = await import('../../src/lib/subagent-run-detail')
    subagentRunStore.clear()
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ sessionId: 'session-1', model: null, messages: [] }),
    }))
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { model: null as unknown as never, messages: [] },
    })
    const source = latestEventSource()

    try {
      source.emit('tool_execution_start', {
        sessionId: 'session-1',
        toolCallId: 'call-9',
        toolName: 'run_subagent',
        args: { subagent: 'explore', task: 'Find' },
      })
      expect(subagentRunStore.get('call-9')?.status).toBe('running')
      expect(subagentRunStore.get('call-9')?.task).toBe('Find')

      source.emit('tool_execution_update', {
        sessionId: 'session-1',
        toolCallId: 'call-9',
        partialResult: { content: [], details: { messages: [] } },
      })
      expect(subagentRunStore.get('call-9')?.status).toBe('running')

      source.emit('tool_execution_end', {
        sessionId: 'session-1',
        toolCallId: 'call-9',
        toolName: 'run_subagent',
        result: {
          content: [{ type: 'text', text: 'ok' }],
          details: { quickforgeTiming: { startedAt: 1, finishedAt: 2, durationMs: 1 } },
        },
      })
      expect(subagentRunStore.get('call-9')?.status).toBe('done')
      expect(subagentRunStore.get('call-9')?.output).toBe('ok')
      expect(subagentRunStore.get('call-9')?.runId).toBe('call-9')
    } finally {
      agent.dispose()
      subagentRunStore.clear()
    }
  })

  describe('model_stream_retry forwarding', () => {
    it('forwards retry progress and recovery events to subscribers', async () => {
      const agent = await createServerAgent({ sessionId: 'model-retry-forward-1' })
      const events: Array<Record<string, unknown>> = []
      const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
      try {
        latestEventSource().emit('model_stream_retry', { sessionId: 'model-retry-forward-1', attempt: 3, maxAttempts: 10 })
        expect(events.at(-1)).toMatchObject({ type: 'model_stream_retry', attempt: 3, maxAttempts: 10 })

        latestEventSource().emit('model_stream_retry', { sessionId: 'model-retry-forward-1', recovered: true })
        expect(events.at(-1)).toMatchObject({ type: 'model_stream_retry', recovered: true })
      } finally {
        unsubscribe()
        agent.dispose()
      }
    })
  })
})
