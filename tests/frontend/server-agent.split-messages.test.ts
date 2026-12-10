import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { describe, expect, it, vi } from 'vitest'
import {
  createServerAgent,
  flushAllAsync,
  flushPromises,
  latestEventSource,
  setupServerAgentTestLifecycle,
} from './helpers/server-agent-test-helpers'

describe('ServerAgent split messages and persist degradation', () => {
  setupServerAgentTestLifecycle()

  it('merges incremental message tails through the message log (single window coordinate)', async () => {
    const { applyMessageLogOp, createMessageLogWindow } = await import('../../src/lib/message-log')
    const base = [
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
    ] as AgentMessage[]
    const append = (after: number, tail: AgentMessage[], window = createMessageLogWindow(0, base, 0)) =>
      applyMessageLogOp(window, { kind: 'append' as const, after, messages: tail })

    expect(append(2, [{ role: 'user', content: 'c' }]).window.messages.map((message) => message.content))
      .toEqual(['a', 'b', 'c'])

    expect(append(1, [
      { role: 'assistant', content: 'b' },
      { role: 'user', content: 'c' },
    ]).window.messages.map((message) => message.content)).toEqual(['a', 'b', 'c'])

    expect(append(1, [{ role: 'assistant', content: 'b-edited' }]).window.messages.map((message) => message.content))
      .toEqual(['a', 'b-edited'])

    const withIds = [{ role: 'user', content: 'old', id: 'm1' }] as AgentMessage[]
    const finalText = applyMessageLogOp(createMessageLogWindow(0, withIds, 0), {
      kind: 'append',
      after: 0,
      messages: [{ role: 'user', content: 'final text', id: 'm1' }],
    })
    expect(finalText.window.messages).toEqual([{ role: 'user', content: 'final text', id: 'm1' }])
  })

  it('fills missing messages after a split-session reconnect through the messages channel', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('/api/agents/session-1/messages')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            after: 2,
            count: 4,
            hasMore: false,
            messages: [
              { role: 'assistant', content: 'third' },
              { role: 'user', content: 'fourth' },
            ],
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [
          { role: 'user', content: 'first' },
          { role: 'assistant', content: 'second' },
        ] as AgentMessage[],
        stateVersion: 1,
      },
    })

    try {
      const source = latestEventSource()
      source.emit('state', { sessionId: 'session-1', stateVersion: 2, messagesSummary: { count: 4 } })
      await flushPromises()
      await flushPromises()
      expect(fetchMock).toHaveBeenCalledWith('/api/agents/session-1/messages?after=2', expect.objectContaining({ signal: expect.any(AbortSignal) }))
      expect(agent.state.messages.map((message) => message.content)).toEqual(['first', 'second', 'third', 'fourth'])
    } finally {
      agent.dispose()
    }
  })

  it('refetches and replaces when a split-session state summary is shorter than local state', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('/api/agents/session-1/messages')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            after: 0,
            count: 1,
            hasMore: false,
            messages: [{ role: 'user', content: 'only' }],
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [
          { role: 'user', content: 'first' },
          { role: 'assistant', content: 'second' },
          { role: 'user', content: 'third' },
        ] as AgentMessage[],
        stateVersion: 3,
      },
    })

    try {
      const source = latestEventSource()
      source.emit('state', { sessionId: 'session-1', stateVersion: 4, messagesSummary: { count: 1 } })
      await flushAllAsync()
      expect(agent.state.messages.map((message) => message.content)).toEqual(['only'])
    } finally {
      agent.dispose()
    }
  })

  it('merges incremental message_end tails without fetching the full history', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }))
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [
          { role: 'user', content: 'first' },
          { role: 'assistant', content: 'second' },
        ] as AgentMessage[],
        stateVersion: 1,
      },
    })

    try {
      const source = latestEventSource()
      source.emit('message_end', {
        sessionId: 'session-1',
        stateVersion: 2,
        messagesAfter: 2,
        messagesIncremental: true,
        messages: [{ role: 'user', content: 'third' }],
        messagesSummary: { count: 3 },
      })
      expect(agent.state.messages.map((message) => message.content)).toEqual(['first', 'second', 'third'])
      expect(fetchMock).not.toHaveBeenCalled()
    } finally {
      agent.dispose()
    }
  })

  it('refetches everything when a split-session messages_replaced frame carries only a summary', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('/api/agents/session-1/messages')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            after: 0,
            count: 2,
            hasMore: false,
            messages: [
              { role: 'user', content: 'rolled-a' },
              { role: 'assistant', content: 'rolled-b' },
            ],
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [
          { role: 'user', content: 'first' },
          { role: 'assistant', content: 'second' },
          { role: 'user', content: 'third' },
        ] as AgentMessage[],
        stateVersion: 3,
      },
    })

    try {
      const source = latestEventSource()
      source.emit('messages_replaced', { sessionId: 'session-1', stateVersion: 4, messagesSummary: { count: 2 } })
      await flushAllAsync()
      expect(agent.state.messages.map((message) => message.content)).toEqual(['rolled-a', 'rolled-b'])
    } finally {
      agent.dispose()
    }
  })

  it('tracks the persist-degraded flag from dedicated SSE events and notifies listeners', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }))
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [{ role: 'user', content: 'first' }] as AgentMessage[], stateVersion: 1 },
    })

    try {
      const events: string[] = []
      agent.subscribe((event) => { events.push(String((event as { type?: unknown }).type)) })

      const source = latestEventSource()
      source.emit('persist_degraded', { sessionId: 'session-1', stateVersion: 2, persistDegraded: true })
      expect(agent.state.persistDegraded).toBe(true)
      expect(events).toContain('persist_degraded')

      source.emit('persist_degraded', { sessionId: 'session-1', stateVersion: 3, persistDegraded: false })
      expect(agent.state.persistDegraded).toBeUndefined()
    } finally {
      agent.dispose()
    }
  })

  it('applies persistDegraded from full state frames, clearing it when absent', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }))
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [{ role: 'user', content: 'first' }] as AgentMessage[], stateVersion: 1 },
    })

    try {
      const source = latestEventSource()
      source.emit('state', { sessionId: 'session-1', stateVersion: 2, persistDegraded: true })
      expect(agent.state.persistDegraded).toBe(true)

      source.emit('state', { sessionId: 'session-1', stateVersion: 3 })
      expect(agent.state.persistDegraded).toBeUndefined()
    } finally {
      agent.dispose()
    }
  })

  it('picks up persistDegraded through a /state refresh', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/agents/session-1/state') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            stateVersion: 2,
            messages: [{ role: 'user', content: 'first' }],
            persistDegraded: true,
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [{ role: 'user', content: 'first' }] as AgentMessage[], stateVersion: 1 },
    })

    try {
      await agent.syncState()
      expect(agent.state.persistDegraded).toBe(true)
    } finally {
      agent.dispose()
    }
  })
})
