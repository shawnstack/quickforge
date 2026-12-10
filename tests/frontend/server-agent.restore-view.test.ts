import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { describe, expect, it, vi } from 'vitest'
import {
  deferred,
  flushAllAsync,
  MockEventSource,
  setupServerAgentTestLifecycle,
} from './helpers/server-agent-test-helpers'

describe('ServerAgent restore and view hydration', () => {
  setupServerAgentTestLifecycle()

  it('restores messages and running state with a single restore request', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        stateVersion: 7,
        isStreaming: true,
        messages: [
          { role: 'user', content: 'server request' },
          { role: 'assistant', content: 'server partial response' },
        ],
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const { ServerAgent } = await import('../../src/lib/server-agent')

    const { agent } = await ServerAgent.restore('evicted-session')

    try {
      expect(agent.state.messages).toEqual([
        { role: 'user', content: 'server request' },
        { role: 'assistant', content: 'server partial response' },
      ])
      expect(agent.state.isStreaming).toBe(true)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/agents/evicted-session/restore',
        expect.objectContaining({ method: 'POST', signal: expect.any(AbortSignal) }),
      )
    } finally {
      agent.dispose()
    }
  })

  it('does not create an SSE client when restore is aborted', async () => {
    const pending = deferred<Response>()
    const fetchMock = vi.fn(() => pending.promise)
    vi.stubGlobal('fetch', fetchMock)
    const { ServerAgent } = await import('../../src/lib/server-agent')
    const controller = new AbortController()

    const restore = ServerAgent.restore('aborted-session', { signal: controller.signal })
    controller.abort()
    pending.resolve(new Response(JSON.stringify({ messages: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))

    await expect(restore).rejects.toMatchObject({ name: 'AbortError' })
    expect(MockEventSource.instances).toHaveLength(0)
  })

  it('restores running tool snapshots and pending calls with a single restore request', async () => {
    const runningToolResult = {
      role: 'toolResult',
      toolCallId: 'tool-call-subagent',
      toolName: 'run_subagent',
      content: [],
      details: {
        sessionId: 'evicted-session:subagent:explore:1',
        toolCallId: 'tool-call-subagent',
        messages: [{ role: 'assistant', content: 'checking files' }],
        tools: [{ name: 'read_file' }],
        pendingToolCalls: ['nested-tool-call'],
      },
      isError: false,
      timestamp: 123,
    } as AgentMessage
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        stateVersion: 7,
        isStreaming: true,
        pendingToolCalls: ['tool-call-subagent'],
        messages: [
          { role: 'user', content: 'server request' },
          runningToolResult,
        ],
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const { ServerAgent } = await import('../../src/lib/server-agent')

    const { agent } = await ServerAgent.restore('evicted-session')

    try {
      expect(agent.state.messages).toEqual([
        { role: 'user', content: 'server request' },
        runningToolResult,
      ])
      expect(Array.from(agent.state.pendingToolCalls)).toEqual(['tool-call-subagent'])
      expect((agent.state.messages[1] as { details?: { messages?: AgentMessage[] } }).details?.messages).toEqual([
        { role: 'assistant', content: 'checking files' },
      ])
      expect(agent.state.isStreaming).toBe(true)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/agents/evicted-session/restore',
        expect.objectContaining({ method: 'POST', signal: expect.any(AbortSignal) }),
      )
    } finally {
      agent.dispose()
    }
  })

  it('materializes messages through the messages channel when /restore returns a summary', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/restore')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ sessionId: 'session-1', stateVersion: 1, messageStorage: 'split', messagesSummary: { count: 2 } }),
        }
      }
      if (url.startsWith('/api/agents/session-1/messages')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            after: 0,
            count: 2,
            hasMore: false,
            messages: [
              { role: 'user', content: 'a' },
              { role: 'assistant', content: 'b' },
            ],
          }),
        }
      }
      return { ok: true, status: 200, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const { ServerAgent } = await import('../../src/lib/server-agent')
    const { agent } = await ServerAgent.restore('session-1', { baseUrl: '' })
    try {
      expect(agent.state.messages.map((message) => message.content)).toEqual(['a', 'b'])
      expect(fetchMock).toHaveBeenCalledWith('/api/agents/session-1/messages?after=0', expect.objectContaining({ signal: expect.any(AbortSignal) }))
    } finally {
      agent.dispose()
    }
  })

  it('loads a read-only session view without POST /restore', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        sessionId: 'view-session',
        title: 'View chat',
        stateVersion: 3,
        messages: [
          { role: 'user', content: 'view q' },
          { role: 'assistant', content: 'view a' },
        ],
        tools: [],
        readonly: true,
      }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const { ServerAgent } = await import('../../src/lib/server-agent')

    const { agent, snapshot } = await ServerAgent.loadView('view-session')

    try {
      expect(agent.state.messages).toEqual([
        { role: 'user', content: 'view q' },
        { role: 'assistant', content: 'view a' },
      ])
      expect(snapshot.title).toBe('View chat')

      await flushAllAsync()
      const urls = fetchMock.mock.calls.map(([url]) => String(url))
      expect(urls.some((url) => url.endsWith('/restore'))).toBe(false)
      expect(urls.some((url) => url.includes('/sessions/view-session/view'))).toBe(true)
    } finally {
      agent.dispose()
    }
  })

  it('surfaces a failed session view so the caller can fall back to restore', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 404,
      json: async () => ({ error: 'Session not found' }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    const { ServerAgent } = await import('../../src/lib/server-agent')

    await expect(ServerAgent.loadView('missing-session')).rejects.toThrow('Session not found')
  })

  it('hydrates a tail-window view into the full history', async () => {
    const full = Array.from({ length: 6 }, (_, index) => ({ role: 'user', content: `m${index}`, timestamp: index }))
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/sessions/window-session/view')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            sessionId: 'window-session',
            title: 'Windowed',
            stateVersion: 1,
            messages: full.slice(4),
            messagesSummary: { count: 6 },
          }),
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ after: 0, count: 6, hasMore: false, messages: full }),
      }
    })
    vi.stubGlobal('fetch', fetchMock)
    const { ServerAgent } = await import('../../src/lib/server-agent')

    const { agent } = await ServerAgent.loadView('window-session')
    try {
      expect(agent.state.messages).toHaveLength(2)

      await agent.hydrateFullHistory()

      expect(agent.state.messages).toHaveLength(6)
      expect((agent.state.messages[0] as { content?: string }).content).toBe('m0')
    } finally {
      agent.dispose()
    }
  })

  it('leaves a full-history view untouched when hydration runs again', async () => {
    const full = [{ role: 'user', content: 'only', timestamp: 1 }]
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes('/view')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ sessionId: 'full-session', title: 'Full', stateVersion: 1, messages: full }),
        }
      }
      return { ok: true, status: 200, json: async () => ({ after: 0, count: 1, hasMore: false, messages: full }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    const { ServerAgent } = await import('../../src/lib/server-agent')

    const { agent } = await ServerAgent.loadView('full-session')
    try {
      const callsBefore = fetchMock.mock.calls.length
      await agent.hydrateFullHistory()
      expect(fetchMock.mock.calls.length).toBe(callsBefore)
      expect(agent.state.messages).toHaveLength(1)
    } finally {
      agent.dispose()
    }
  })
})
