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

/**
 * 运行状态（`state.isStreaming`）的单一权威回归。
 *
 * 场景来源：回滚后的 HTTP 响应先回到客户端、用户立刻点发送，而回滚广播的
 * `agent_end` 还在这条 SSE 连接上飞。那条帧描述的是**上一个回合**结束了，
 * 客户端却已经开了新的一轮——它不能把新回合的按钮打回「发送」。
 */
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
    // 回滚广播的收尾帧：只带截断后的旧历史，比本地少一条（本地已有乐观 user 消息）。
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

/**
 * `/compact` 的发送超时回归。
 *
 * 场景来源：答疑 bot 的会话有三万多条消息，一次 `/compact` 从发出到服务端
 * 回包要 60 秒以上（摘要生成 + 整表落库）。旧实现给所有发送请求统一套 30
 * 秒超时，于是客户端先放弃——把 `/compact` 恢复回输入框、提示「服务端未
 * 接受」——而服务端毫无察觉，30 秒后照常压完并成功落库。用户看到的就是
 * 「压缩成功了，但提示说没发出去」。
 *
 * 这里用假时钟把 30 秒快进过去，断言请求的 AbortSignal 没有被触发；再把时间
 * 推到 5 分钟，断言它这时才断开（超时不能取消，否则请求真挂死时界面永远
 * 停在「生成中」）。普通消息仍受 30 秒约束，这条也要钉住，防止放宽的范围
 * 悄悄扩大。
 */
describe('ServerAgent prompt timeout', () => {
  function deferredFetch() {
    let settle!: () => void
    // 只有 /prompt 挂起；watchdog 每 5 秒一次的 /status 探测必须立即回答
    // 「没在跑」，否则假时钟快进时它会和挂起的 fetch 互相等（上一轮探测没回，
    // 下一轮被去重挡掉），把用例拖到自己的超时。
    const fetchMock = vi.fn((url: unknown, init?: RequestInit) => {
      if (!String(url).endsWith('/prompt')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ isStreaming: true }) } as Response)
      }
      return new Promise<Response>((resolve, reject) => {
        settle = () => resolve({ ok: true, status: 200, json: async () => ({}) } as Response)
        // 真实 fetch 在 abort 时以 AbortError reject；mock 不响应 signal 的话，
        // 超时触发后 `await fetch(...)` 永远不返回，用例会挂在自己的超时上。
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

      // 服务端在客户端旧超时之后才回包：这正是线上日志里的 30185ms / 30276ms。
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
