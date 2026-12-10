import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({
  handler: undefined as ((event: Record<string, unknown>) => void) | undefined,
  unsubscribe: vi.fn(),
}))

vi.mock('../../src/lib/global-agent-sse-client', () => ({
  globalAgentSseClient: {
    subscribe: (_sessionId: string, _baseUrl: string, handler: (event: Record<string, unknown>) => void) => {
      wire.handler = handler
      return wire.unsubscribe
    },
  },
}))
vi.mock('@/lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() } }))

import { ServerAgent } from '../../src/lib/server-agent'

function send(event: Record<string, unknown>): void {
  if (!wire.handler) throw new Error('Expected a wire subscriber')
  wire.handler(event)
}

describe('ServerAgent title and compactionNotice sync', () => {
  let agent: ServerAgent | null = null

  beforeEach(() => {
    vi.clearAllMocks()
    wire.handler = undefined
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) }))
  })

  afterEach(() => {
    agent?.dispose()
    agent = null
    vi.unstubAllGlobals()
  })

  it('preserves initialState.compactionNotice on construction', () => {
    agent = new ServerAgent({
      sessionId: 'summary-refresh',
      initialState: {
        messages: [],
        compactionNotice: {
          phase: 'summarizing',
          source: 'summary',
          requestedAt: '2026-12-10T02:00:00.000Z',
        },
      },
    })

    expect(agent.state.compactionNotice).toEqual({
      phase: 'summarizing',
      source: 'summary',
      requestedAt: '2026-12-10T02:00:00.000Z',
    })
  })

  it('captures an early SSE title_updated arriving before subscribe() is attached', () => {
    agent = new ServerAgent({
      sessionId: 'forked-early-title',
      initialState: {
        title: 'Compacted: Original chat',
        messages: [],
      },
    })

    send({ type: 'title_updated', title: 'Fresh AI title', titleSource: 'ai' })

    expect(agent.title).toBe('Fresh AI title')
  })

  it('reconciles a missed title_updated during syncState() and notifies listeners', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        title: 'Fresh AI title',
        titleSource: 'ai',
        stateVersion: 2,
        isStreaming: false,
        messages: [],
      }),
    }))

    agent = new ServerAgent({
      sessionId: 'forked-missed-title',
      initialState: {
        title: 'Compacted: Original chat',
        stateVersion: 1,
        messages: [],
      },
    })

    const titles: string[] = []
    agent.subscribe((event) => {
      if (event.type === 'title_updated' && 'title' in event && typeof event.title === 'string') {
        titles.push(event.title)
      }
    })

    await agent.syncState()

    expect(agent.title).toBe('Fresh AI title')
    expect(titles).toEqual(['Fresh AI title'])
  })

  it('drops a late /state response carrying the old title after SSE title_updated arrived', async () => {
    let releaseStateFetch!: () => void
    vi.stubGlobal('fetch', vi.fn().mockImplementationOnce(() => new Promise((resolve) => {
      releaseStateFetch = () => resolve({
        ok: true,
        status: 200,
        json: async () => ({
          title: 'Compacted: Original chat',
          titleSource: 'fallback',
          stateVersion: 1,
          isStreaming: false,
          messages: [],
        }),
      })
    })))

    agent = new ServerAgent({
      sessionId: 'forked-late-state',
      initialState: {
        title: 'Compacted: Original chat',
        stateVersion: 1,
        messages: [],
      },
    })

    const titles: string[] = []
    agent.subscribe((event) => {
      if (event.type === 'title_updated' && 'title' in event && typeof event.title === 'string') {
        titles.push(event.title)
      }
    })

    const pendingSync = agent.syncState()
    send({ type: 'title_updated', title: 'Fresh AI title', titleSource: 'ai' })
    releaseStateFetch()
    await pendingSync

    expect(agent.title).toBe('Fresh AI title')
    expect(titles).toEqual(['Fresh AI title'])
  })
})
