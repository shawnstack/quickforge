import type { AgentMessage } from '@earendil-works/pi-agent-core'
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

function userMessage(content: string, timestamp: number): AgentMessage {
  return { role: 'user', content, timestamp } as unknown as AgentMessage
}

function assistantMessage(content: string, timestamp: number): AgentMessage {
  return { role: 'assistant', content, timestamp } as unknown as AgentMessage
}

describe('ServerAgent run-state authority', () => {
  let agent: ServerAgent

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) }))
    agent = new ServerAgent({ sessionId: 'stale-run-completion', initialState: { messages: [] } })
  })

  afterEach(() => {
    agent.dispose()
    vi.unstubAllGlobals()
  })

  it('ignores an agent_end that belongs to the previous run while a new prompt is unconfirmed', async () => {
    const rollbackHistory = [userMessage('old question', 1), assistantMessage('old answer', 2)]
    agent.state.messages = rollbackHistory

    const events: string[] = []
    agent.subscribe((event) => events.push(event.type))

    await agent.prompt('edited question')
    expect(agent.state.isStreaming).toBe(true)

    const messageCountBefore = agent.state.messages.length
    send({ type: 'agent_end', messages: rollbackHistory })

    expect(agent.state.isStreaming).toBe(true)
    expect(agent.state.messages.length).toBe(messageCountBefore)
    expect(events.filter((type) => type === 'agent_end')).toHaveLength(0)
  })

  it('adopts the run completion once the server confirmed the new run', async () => {
    const events: string[] = []
    agent.subscribe((event) => events.push(event.type))

    await agent.prompt('hello')
    send({ type: 'agent_start' })
    send({
      type: 'agent_end',
      messages: [...agent.state.messages, assistantMessage('hi', 3)],
    })

    expect(agent.state.isStreaming).toBe(false)
    expect(events.filter((type) => type === 'agent_end').length).toBeGreaterThan(0)
  })

  it('ignores a state frame reporting idle until the new run is confirmed', async () => {
    await agent.prompt('hello')
    expect(agent.state.isStreaming).toBe(true)

    send({ type: 'state', isStreaming: false })
    expect(agent.state.isStreaming).toBe(true)

    send({ type: 'state', isStreaming: true })
    expect(agent.state.isStreaming).toBe(true)

    send({ type: 'state', isStreaming: false })
    expect(agent.state.isStreaming).toBe(false)
  })

  it('treats a streaming delta as proof the new run started', async () => {
    await agent.prompt('hello')
    send({ type: 'message_update', message: assistantMessage('partial', 4) })

    send({ type: 'agent_end', messages: [...agent.state.messages, assistantMessage('done', 5)] })
    expect(agent.state.isStreaming).toBe(false)
  })

  it('still settles a run after a local abort', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) }))
    await agent.prompt('hello')
    agent.abort()

    send({ type: 'agent_end', status: 'aborted', messages: agent.state.messages })
    expect(agent.state.isStreaming).toBe(false)
  })
})

describe('ServerAgent prompt timeout', () => {
  function deferredFetch() {
    let settle!: () => void
    const fetchMock = vi.fn((url: unknown, init?: RequestInit) => {
      if (!String(url).endsWith('/prompt')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ isStreaming: true }) } as Response)
      }
      return new Promise<Response>((resolve, reject) => {
        settle = () => resolve({ ok: true, status: 200, json: async () => ({}) } as Response)
        init?.signal?.addEventListener('abort', () => {
          const error = new Error('The operation was aborted') as Error & { name: string }
          error.name = 'AbortError'
          reject(error)
        }, { once: true })
      })
    })
    return { fetchMock, settle: () => settle() }
  }

  function promptSignalOf(fetchMock: ReturnType<typeof vi.fn>): AbortSignal {
    const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/prompt')) as [string, RequestInit] | undefined
    if (!call) throw new Error('Expected a /prompt request')
    return call[1].signal as AbortSignal
  }

  async function createAgent(fetchMock: ReturnType<typeof vi.fn>): Promise<ServerAgent> {
    vi.stubGlobal('fetch', fetchMock)
    return new ServerAgent({ sessionId: 'prompt-timeout', initialState: { model: { provider: 'mock', id: 'mock' }, messages: [] } })
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps a /compact request alive past 30 seconds and aborts it at 5 minutes', async () => {
    const { fetchMock } = deferredFetch()
    const agent = await createAgent(fetchMock)

    try {
      const result = agent.prompt('/compact')
      const signal = promptSignalOf(fetchMock)
      expect(signal.aborted).toBe(false)

      await vi.advanceTimersByTimeAsync(30_000)
      expect(signal.aborted).toBe(false)

      await vi.advanceTimersByTimeAsync(30_000)
      expect(signal.aborted).toBe(false)

      await vi.advanceTimersByTimeAsync(4 * 60_000 - 1)
      expect(signal.aborted).toBe(false)

      await vi.advanceTimersByTimeAsync(1)
      expect(signal.aborted).toBe(true)
      expect(await result).toBe(false)
    } finally {
      agent.dispose()
    }
  })

  it('keeps a /summary request alive past 30 seconds', async () => {
    const { fetchMock } = deferredFetch()
    const agent = await createAgent(fetchMock)

    try {
      void agent.prompt('/summary')
      const signal = promptSignalOf(fetchMock)

      await vi.advanceTimersByTimeAsync(31_000)
      expect(signal.aborted).toBe(false)
    } finally {
      agent.dispose()
    }
  })

  it('still aborts an ordinary message request at 30 seconds', async () => {
    const { fetchMock } = deferredFetch()
    const agent = await createAgent(fetchMock)

    try {
      const result = agent.prompt('hello')
      const signal = promptSignalOf(fetchMock)

      await vi.advanceTimersByTimeAsync(29_999)
      expect(signal.aborted).toBe(false)

      await vi.advanceTimersByTimeAsync(1)
      expect(signal.aborted).toBe(true)
      expect(await result).toBe(false)
    } finally {
      agent.dispose()
    }
  })

  it('does not extend the timeout for text that merely mentions the command', async () => {
    for (const content of ['please run /compact for me', 'compacting notes', '/compactx', '/compact.notes']) {
      vi.clearAllMocks()
      const { fetchMock } = deferredFetch()
      const agent = await createAgent(fetchMock)

      try {
        void agent.prompt(content)
        const signal = promptSignalOf(fetchMock)

        await vi.advanceTimersByTimeAsync(30_000)
        expect(signal.aborted, content).toBe(true)
      } finally {
        agent.dispose()
      }
    }
  })

  it('resolves true when the server finishes the compaction after 30 seconds', async () => {
    const { fetchMock, settle } = deferredFetch()
    const agent = await createAgent(fetchMock)

    try {
      const result = agent.prompt('/compact')
      const signal = promptSignalOf(fetchMock)

      await vi.advanceTimersByTimeAsync(30_276)
      expect(signal.aborted).toBe(false)

      settle()
      expect(await result).toBe(true)
      expect(agent.state.messages.map((message) => message.content)).toEqual(['/compact'])
      expect(agent.state.errorMessage).toBeUndefined()
    } finally {
      agent.dispose()
    }
  })
})
