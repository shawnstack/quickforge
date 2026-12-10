// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentMessage } from '@earendil-works/pi-agent-core'

const sse = vi.hoisted(() => ({ handlers: new Map<string, Set<(event: Record<string, unknown>) => void>>() }))

vi.mock('../../src/lib/global-agent-sse-client', () => ({
  globalAgentSseClient: {
    subscribe: (sessionId: string, _baseUrl: string, handler: (event: Record<string, unknown>) => void) => {
      const set = sse.handlers.get(sessionId) ?? new Set()
      set.add(handler)
      sse.handlers.set(sessionId, set)
      return () => set.delete(handler)
    },
  },
  subscribeToAgentEvents: () => () => {},
  subscribeSseConnectionState: () => () => {},
  getSseConnectionState: () => null,
  requestSseReconnectNow: () => {},
}))

vi.mock('../../src/lib/i18n', () => ({
  t: (key: string) => key,
}))

vi.mock('../../src/lib/logger', () => ({
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}))

const leaseMocks = vi.hoisted(() => ({
  acquireLease: vi.fn(),
  takeOverLease: vi.fn(),
  releaseLease: vi.fn(),
  getClientId: vi.fn(() => 'client-a'),
}))

vi.mock('../../src/lib/session-lease-client', async () => {
  const actual = await vi.importActual('../../src/lib/session-lease-client')
  return {
    ...actual,
    acquireLease: leaseMocks.acquireLease,
    takeOverLease: leaseMocks.takeOverLease,
    releaseLease: leaseMocks.releaseLease,
    getClientId: leaseMocks.getClientId,
  }
})

import { ServerAgent } from '../../src/lib/server-agent'

function emitSse(sessionId: string, event: Record<string, unknown>) {
  for (const handler of sse.handlers.get(sessionId) ?? []) handler(event)
}

const USER_MESSAGE = {
  role: 'user',
  content: 'hello',
  timestamp: 100,
} as unknown as AgentMessage

const ASSISTANT_MESSAGE = {
  role: 'assistant',
  content: [{ type: 'text', text: 'world' }],
  timestamp: 200,
} as unknown as AgentMessage

const SAMPLE_USAGE = {
  inputTokens: 12345,
  inputTokenSource: 'provider' as const,
  contextWindow: 200000,
  percent: 6.2,
}

const UPDATED_USAGE = {
  inputTokens: 23456,
  inputTokenSource: 'provider' as const,
  contextWindow: 200000,
  percent: 11.7,
}

describe('ServerAgent contextUsage sync', () => {
  let agent: ServerAgent | null = null

  beforeEach(() => {
    sse.handlers.clear()
    leaseMocks.acquireLease.mockReset()
    leaseMocks.takeOverLease.mockReset()
    leaseMocks.releaseLease.mockReset()
    leaseMocks.acquireLease.mockResolvedValue({
      ok: true,
      snapshot: {
        status: 'owner',
        holder: 'client-a',
        isOwner: true,
        degraded: false,
        expiresAt: '2026-12-10T03:00:00.000Z',
      },
    })
    leaseMocks.releaseLease.mockResolvedValue({
      ok: true,
      snapshot: { status: 'owner', holder: null, isOwner: false, degraded: false },
    })
  })

  afterEach(() => {
    agent?.dispose()
    agent = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('adopts contextUsage from slow cold-session syncState even when fast lease claim finishes first', async () => {
    let releaseStateFetch!: () => void
    const fetchMock = vi.fn((url: string | URL) => {
      const href = String(url)
      if (href.endsWith('/api/sessions/cold-1/view')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            sessionId: 'cold-1',
            stateVersion: 1,
            messages: [USER_MESSAGE, ASSISTANT_MESSAGE],
            contextUsage: null,
            isStreaming: false,
            readonly: true,
          }),
        })
      }
      if (href.endsWith('/api/agents/cold-1/state')) {
        return new Promise((resolve) => {
          releaseStateFetch = () => resolve({
            ok: true,
            status: 200,
            json: async () => ({
              sessionId: 'cold-1',
              stateVersion: 1,
              messages: [USER_MESSAGE, ASSISTANT_MESSAGE],
              contextUsage: SAMPLE_USAGE,
              isStreaming: false,
            }),
          })
        })
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
    })
    vi.stubGlobal('fetch', fetchMock)

    const loaded = await ServerAgent.loadView('cold-1')
    agent = loaded.agent
    expect(agent.state.contextUsage).toBeNull()

    const pendingSync = agent.syncState()
    agent.enableSessionLease()

    await vi.waitFor(() => {
      expect(leaseMocks.acquireLease).toHaveBeenCalledTimes(1)
      expect(agent?.state.sessionLease?.isOwner).toBe(true)
    })

    releaseStateFetch()
    await pendingSync

    expect(agent.state.contextUsage).toEqual(SAMPLE_USAGE)
  })

  it('does not discard an in-flight syncState when a lease renewal updates expiresAt', async () => {
    vi.useFakeTimers()
    let releaseStateFetch!: () => void
    const fetchMock = vi.fn((url: string | URL) => {
      const href = String(url)
      if (href.endsWith('/api/agents/lease-renew-1/state')) {
        return new Promise((resolve) => {
          releaseStateFetch = () => resolve({
            ok: true,
            status: 200,
            json: async () => ({
              sessionId: 'lease-renew-1',
              stateVersion: 2,
              messages: [USER_MESSAGE, ASSISTANT_MESSAGE],
              contextUsage: UPDATED_USAGE,
              isStreaming: false,
            }),
          })
        })
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
    })
    vi.stubGlobal('fetch', fetchMock)

    leaseMocks.acquireLease
      .mockResolvedValueOnce({
        ok: true,
        snapshot: {
          status: 'owner',
          holder: 'client-a',
          isOwner: true,
          degraded: false,
          expiresAt: '2026-12-10T03:00:00.000Z',
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        snapshot: {
          status: 'owner',
          holder: 'client-a',
          isOwner: true,
          degraded: false,
          expiresAt: '2026-12-10T03:01:00.000Z',
        },
      })

    agent = new ServerAgent({
      sessionId: 'lease-renew-1',
      initialState: {
        messages: [USER_MESSAGE, ASSISTANT_MESSAGE],
        contextUsage: null,
        stateVersion: 1,
      },
    })
    agent.enableSessionLease()
    await vi.advanceTimersByTimeAsync(0)
    expect(agent.state.sessionLease?.expiresAt).toBe('2026-12-10T03:00:00.000Z')

    const pendingSync = agent.syncState()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(agent.state.sessionLease?.expiresAt).toBe('2026-12-10T03:01:00.000Z')

    releaseStateFetch()
    await pendingSync

    expect(agent.state.contextUsage).toEqual(UPDATED_USAGE)
  })

  it('notifies listeners when an SSE state frame updates contextUsage without changing messages', () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) }))
    agent = new ServerAgent({
      sessionId: 'sse-usage-1',
      initialState: {
        messages: [USER_MESSAGE, ASSISTANT_MESSAGE],
        contextUsage: null,
        stateVersion: 1,
      },
    })

    const received: string[] = []
    agent.subscribe((event) => {
      received.push(event.type)
    })

    emitSse('sse-usage-1', {
      type: 'state',
      stateVersion: 1,
      messages: [USER_MESSAGE, ASSISTANT_MESSAGE],
      contextUsage: SAMPLE_USAGE,
      isStreaming: false,
    })

    expect(agent.state.contextUsage).toEqual(SAMPLE_USAGE)
    expect(received).toEqual(['message_metadata_updated'])

    emitSse('sse-usage-1', {
      type: 'state',
      stateVersion: 1,
      messages: [USER_MESSAGE, ASSISTANT_MESSAGE],
      contextUsage: SAMPLE_USAGE,
      isStreaming: false,
    })

    expect(received).toEqual(['message_metadata_updated'])
  })

  it('preserves state-frame contextUsage after split-session tail reconcile completes', async () => {
    const fetchMock = vi.fn((url: string | URL) => {
      const href = String(url)
      if (href.includes('/api/agents/split-usage-1/messages')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            messages: [ASSISTANT_MESSAGE],
            count: 2,
            hasMore: false,
          }),
        })
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
    })
    vi.stubGlobal('fetch', fetchMock)

    agent = new ServerAgent({
      sessionId: 'split-usage-1',
      initialState: {
        messages: [USER_MESSAGE],
        contextUsage: null,
        stateVersion: 1,
      },
    })

    emitSse('split-usage-1', {
      type: 'state',
      stateVersion: 2,
      messagesSummary: { count: 2, logVersion: 0 },
      contextUsage: SAMPLE_USAGE,
      isStreaming: false,
    })

    await vi.waitFor(() => {
      expect(agent?.state.messages).toHaveLength(2)
    })

    expect(agent.state.contextUsage).toEqual(SAMPLE_USAGE)
  })

  it('does not overwrite a newer messages_replaced contextUsage when an older split reconcile finishes late', async () => {
    let releaseMessagesFetch!: () => void
    const fetchMock = vi.fn((url: string | URL) => {
      const href = String(url)
      if (href.includes('/api/agents/split-race-1/messages')) {
        return new Promise((resolve) => {
          releaseMessagesFetch = () => resolve({
            ok: true,
            status: 200,
            json: async () => ({
              messages: [ASSISTANT_MESSAGE],
              count: 2,
              hasMore: false,
            }),
          })
        })
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
    })
    vi.stubGlobal('fetch', fetchMock)

    agent = new ServerAgent({
      sessionId: 'split-race-1',
      initialState: {
        messages: [USER_MESSAGE],
        contextUsage: null,
        stateVersion: 1,
      },
    })

    emitSse('split-race-1', {
      type: 'state',
      stateVersion: 2,
      messagesSummary: { count: 2, logVersion: 0 },
      contextUsage: SAMPLE_USAGE,
      isStreaming: false,
    })

    emitSse('split-race-1', {
      type: 'messages_replaced',
      stateVersion: 3,
      messages: [USER_MESSAGE],
      contextUsage: UPDATED_USAGE,
    })

    releaseMessagesFetch()
    await Promise.resolve()
    await Promise.resolve()

    expect(agent.state.messages).toHaveLength(1)
    expect(agent.state.contextUsage).toEqual(UPDATED_USAGE)
  })
})
