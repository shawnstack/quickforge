import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

class MockEventSource {
  static instances: MockEventSource[] = []

  onopen: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  private listeners = new Map<string, Set<(event: MessageEvent) => void>>()

  constructor(public readonly url: string) {
    MockEventSource.instances.push(this)
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void): void {
    let listeners = this.listeners.get(type)
    if (!listeners) {
      listeners = new Set()
      this.listeners.set(type, listeners)
    }
    listeners.add(listener)
  }

  emit(type: string, data: Record<string, unknown>): void {
    const event = { data: JSON.stringify(data) } as MessageEvent
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event)
    }
  }

  close(): void {}
}

vi.mock('@/lib/types', () => ({
  agentAccessModeFromYoloMode: (yoloMode?: boolean) => yoloMode ? 'full-access' : 'default',
  agentAccessModeToYoloMode: (accessMode: string) => accessMode === 'full-access',
  normalizeAgentAccessMode: (accessMode?: string, fallback = 'default') => accessMode ?? fallback,
}), { virtual: true })

vi.mock('@/lib/i18n', () => ({
  t: (key: string) => key,
}), { virtual: true })

vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}), { virtual: true })

vi.mock('@/lib/random-id', () => ({
  randomId: () => '11111111-1111-4111-8111-111111111111',
}), { virtual: true })

async function createServerAgent(config: ConstructorParameters<typeof import('../../src/lib/server-agent').ServerAgent>[0]) {
  const { ServerAgent } = await import('../../src/lib/server-agent')
  return new ServerAgent(config)
}

async function flushAllAsync(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setImmediate(resolve))
}

function latestEventSource(): MockEventSource {
  const eventSource = MockEventSource.instances.at(-1)
  if (!eventSource) throw new Error('Expected an EventSource instance')
  return eventSource
}

describe('ServerAgent final-answer recovery across SSE reconnect', () => {
  beforeEach(() => {
    vi.resetModules()
    MockEventSource.instances = []
    vi.stubGlobal('EventSource', MockEventSource)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const userMessage: AgentMessage = { role: 'user', content: 'go', timestamp: 1 }
  const finalAnswer: AgentMessage = {
    role: 'assistant',
    content: [{ type: 'text', text: 'final answer' }],
    timestamp: 100,
  } as unknown as AgentMessage

  function streamingPartial(): AgentMessage {
    return {
      role: 'assistant',
      content: [{ type: 'text', text: 'final answ' }],
      timestamp: 100,
    } as unknown as AgentMessage
  }

  /** 拉起一个流式中的回合：isStreaming=true，正文在 streamingMessage 里。 */
  async function startStreamingTurn(agent: Awaited<ReturnType<typeof createServerAgent>>) {
    const source = latestEventSource()
    source.emit('agent_start', { sessionId: 'session-1', stateVersion: 2 })
    source.emit('message_update', { sessionId: 'session-1', stateVersion: 2, message: streamingPartial() })
    expect(agent.state.isStreaming).toBe(true)
    expect(agent.state.streamingMessage).toBeDefined()
  }

  /** SSE 重连后的初始 state 帧：split 会话只带 count 摘要，回合已结束。 */
  function emitReconnectStateFrame() {
    latestEventSource().emit('state', {
      sessionId: 'session-1',
      stateVersion: 5,
      isStreaming: false,
      messagesSummary: { count: 2 },
    })
  }

  function tailPageOk() {
    return {
      ok: true,
      status: 200,
      json: async () => ({ messages: [finalAnswer], count: 2, hasMore: false }),
    }
  }

  function tailPageUnavailable() {
    return { ok: false, status: 502, json: async () => ({}) }
  }

  it('recovers the final answer by retrying the failed tail fetch (was: lost until refresh)', async () => {
    vi.useFakeTimers()
    const messageFetchCalls: string[] = []
    let tailFailuresLeft = 3
    const fetchMock = vi.fn((url: string | URL) => {
      const href = String(url)
      if (href.includes('/api/agents/session-1/messages')) {
        messageFetchCalls.push(href)
        if (tailFailuresLeft > 0) {
          tailFailuresLeft -= 1
          return Promise.resolve(tailPageUnavailable())
        }
        return Promise.resolve(tailPageOk())
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [userMessage] as AgentMessage[], stateVersion: 1 },
    })

    try {
      await startStreamingTurn(agent)
      emitReconnectStateFrame()
      await vi.advanceTimersByTimeAsync(0)

      expect(agent.state.isStreaming).toBe(false)
      expect(agent.state.streamingMessage).toBeUndefined()
      expect(messageFetchCalls.length).toBe(1)
      expect(agent.state.messages).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(1_000)
      expect(messageFetchCalls.length).toBe(2)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(messageFetchCalls.length).toBe(3)
      await vi.advanceTimersByTimeAsync(4_000)

      expect(messageFetchCalls.length).toBe(4)
      expect(agent.state.messages).toHaveLength(2)
      expect(JSON.stringify(agent.state.messages)).toContain('final answer')
    } finally {
      agent.dispose()
    }
  })

  it('gives up after the bounded retry table instead of retrying forever', async () => {
    vi.useFakeTimers()
    const messageFetchCalls: string[] = []
    const fetchMock = vi.fn((url: string | URL) => {
      const href = String(url)
      if (href.includes('/api/agents/session-1/messages')) {
        messageFetchCalls.push(href)
        return Promise.resolve(tailPageUnavailable())
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [userMessage] as AgentMessage[], stateVersion: 1 },
    })

    try {
      await startStreamingTurn(agent)
      emitReconnectStateFrame()
      await vi.advanceTimersByTimeAsync(0)
      expect(messageFetchCalls.length).toBe(1)

      await vi.advanceTimersByTimeAsync(31_000)
      expect(messageFetchCalls.length).toBe(6)
      expect(agent.state.messages).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(60_000)
      expect(messageFetchCalls.length).toBe(6)
    } finally {
      agent.dispose()
    }
  })

  it('fills a final answer omitted by an incremental end frame', async () => {
    const fetchMock = vi.fn((url: string | URL) => {
      const href = String(url)
      if (href.includes('/api/agents/session-1/messages')) {
        return Promise.resolve(tailPageOk())
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [userMessage] as AgentMessage[], stateVersion: 1 },
    })

    try {
      await startStreamingTurn(agent)
      latestEventSource().emit('agent_end', {
        sessionId: 'session-1',
        stateVersion: 5,
        messagesIncremental: true,
        messagesAfter: 1,
        messages: [],
        messagesSummary: { count: 2 },
      })
      await flushAllAsync()
      await flushAllAsync()

      expect(agent.state.isStreaming).toBe(false)
      expect(agent.state.messages).toHaveLength(2)
      expect(JSON.stringify(agent.state.messages)).toContain('final answer')
    } finally {
      agent.dispose()
    }
  })

  it('recovers the final answer when the same reconnect tail fetch succeeds (control)', async () => {
    const fetchMock = vi.fn((url: string | URL) => {
      const href = String(url)
      if (href.includes('/api/agents/session-1/messages')) {
        return Promise.resolve(tailPageOk())
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [userMessage] as AgentMessage[], stateVersion: 1 },
    })

    try {
      await startStreamingTurn(agent)
      emitReconnectStateFrame()
      await flushAllAsync()
      await flushAllAsync()

      expect(agent.state.isStreaming).toBe(false)
      expect(agent.state.streamingMessage).toBeUndefined()
      expect(agent.state.messages).toHaveLength(2)
      expect(JSON.stringify(agent.state.messages)).toContain('final answer')
    } finally {
      agent.dispose()
    }
  })

  it('broadcasts message_metadata_updated after the state-frame tail lands (was: silent until refresh)', async () => {
    const fetchMock = vi.fn((url: string | URL) => {
      const href = String(url)
      if (href.includes('/api/agents/session-1/messages')) {
        return Promise.resolve(tailPageOk())
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [userMessage] as AgentMessage[], stateVersion: 1 },
    })

    const received: string[] = []
    const unsubscribe = agent.subscribe((event: { type: string }) => {
      received.push(event.type)
    })

    try {
      await startStreamingTurn(agent)
      received.length = 0
      emitReconnectStateFrame()
      await flushAllAsync()
      await flushAllAsync()

      expect(agent.state.messages).toHaveLength(2)
      expect(received).toContain('agent_end')
      expect(received).toContain('message_metadata_updated')
      expect(received.indexOf('message_metadata_updated')).toBeGreaterThan(received.indexOf('agent_end'))
    } finally {
      unsubscribe()
      agent.dispose()
    }
  })

  it('keeps fetching when the reconnect tail spans multiple pages', async () => {
    const middleAnswer: AgentMessage = {
      role: 'assistant',
      content: [{ type: 'text', text: 'middle' }],
      timestamp: 99,
    } as unknown as AgentMessage
    const messageUrls: string[] = []
    let call = 0
    const fetchMock = vi.fn((url: string | URL) => {
      const href = String(url)
      if (href.includes('/api/agents/session-1/messages')) {
        messageUrls.push(href)
        call += 1
        if (call === 1) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ messages: [middleAnswer], count: 3, hasMore: true }),
          })
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ messages: [finalAnswer], count: 3, hasMore: false }),
        })
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [userMessage] as AgentMessage[], stateVersion: 1 },
    })

    try {
      await startStreamingTurn(agent)
      latestEventSource().emit('state', {
        sessionId: 'session-1',
        stateVersion: 6,
        isStreaming: false,
        messagesSummary: { count: 3 },
      })
      await flushAllAsync()
      await flushAllAsync()

      expect(messageUrls.length).toBe(2)
      expect(messageUrls[0]).toContain('after=1')
      expect(messageUrls[1]).toContain('after=2')
      expect(agent.state.messages).toHaveLength(3)
      expect(JSON.stringify(agent.state.messages)).toContain('middle')
      expect(JSON.stringify(agent.state.messages)).toContain('final answer')
    } finally {
      agent.dispose()
    }
  })

  it('retries the full refetch after a rollback when the refetch fails transiently', async () => {
    vi.useFakeTimers()
    let failuresLeft = 1
    const fetchMock = vi.fn((url: string | URL) => {
      const href = String(url)
      if (href.includes('/api/agents/session-1/messages')) {
        if (failuresLeft > 0) {
          failuresLeft -= 1
          return Promise.resolve(tailPageUnavailable())
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ messages: [userMessage], count: 1, hasMore: false }),
        })
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) })
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [userMessage, finalAnswer] as AgentMessage[], stateVersion: 1 },
    })

    try {
      latestEventSource().emit('state', {
        sessionId: 'session-1',
        stateVersion: 7,
        isStreaming: false,
        messagesSummary: { count: 1 },
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/agents/session-1/messages')).length).toBe(1)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(agent.state.messages).toHaveLength(1)
      expect(agent.state.messages[0]).toBe(userMessage)
    } finally {
      agent.dispose()
    }
  })
})
