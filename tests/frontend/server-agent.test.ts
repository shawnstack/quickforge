import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const i18nState = vi.hoisted(() => ({ language: 'en' as 'en' | 'zh' }))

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
  t: (key: string, params?: Record<string, unknown>) => {
    if (key === 'goalRefreshFailed') return `Failed to refresh goal state (HTTP ${params?.status})`
    if (key === 'goalRefreshUnsafe') return 'Cannot safely refresh the current goal state'
    const messages = {
      en: {
        generationAlreadyRunning: 'Generation is still running. Stop it or wait until it finishes.',
        generationStillRunning: 'Generation is still running. Stop it or wait until it finishes before rolling back.',
      },
      zh: {
        generationAlreadyRunning: '生成仍在进行中。请停止生成或等待完成。',
        generationStillRunning: '生成仍在进行中。请停止生成或等待完成后再回滚。',
      },
    }
    return messages[i18nState.language][key as keyof typeof messages.en] ?? key
  },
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

vi.mock('@/lib/tool-execution-events', async () => {
  const actual = await vi.importActual<typeof import('../../src/lib/tool-execution-events')>('../../src/lib/tool-execution-events')
  return actual
}, { virtual: true })


async function createServerAgent(config: ConstructorParameters<typeof import('../../src/lib/server-agent').ServerAgent>[0]) {
  const { ServerAgent } = await import('../../src/lib/server-agent')
  return new ServerAgent(config)
}

async function flushPromises(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

/** Flush the microtask AND macrotask queues so fire-and-forget SSE-driven
 *  reconciliation chains (multiple awaits through fetch mocks) fully settle. */
async function flushAllAsync(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setImmediate(resolve))
}

function latestEventSource(): MockEventSource {
  const eventSource = MockEventSource.instances.at(-1)
  if (!eventSource) throw new Error('Expected an EventSource instance')
  return eventSource
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => {
    resolve = next
  })
  return { promise, resolve }
}

describe('ServerAgent', () => {
  beforeEach(() => {
    vi.resetModules()
    i18nState.language = 'en'
    MockEventSource.instances = []
    vi.stubGlobal('EventSource', MockEventSource)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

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

  it('reuses a handed-off optimistic message instead of appending it twice', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
    // Deferred 会话交接来的消息已经在 state 里（见 useAgentManager 的
    // handoffMessages），prompt 不能再追加一遍，否则同一句话会出现两条。
    const handedOff = { role: 'user', content: 'hello', timestamp: 1 } as AgentMessage
    const agent = await createServerAgent({
      sessionId: 'session-handoff',
      initialState: { model: { provider: 'mock', id: 'mock' }, messages: [handedOff] },
    })

    try {
      await agent.prompt(handedOff, { messageAlreadyInState: true })

      expect(agent.state.messages).toEqual([handedOff])
      const promptCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/prompt')) as [string, RequestInit]
      expect(JSON.parse(String(promptCall[1].body)).message).toMatchObject({
        role: 'user',
        content: 'hello',
        timestamp: 1,
      })
    } finally {
      agent.dispose()
    }
  })

  it('sends selected capabilities once, decorates the optimistic user message, and coexists with file references', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({ sessionId: 'session-capabilities', initialState: { model: { provider: 'mock', id: 'mock' }, messages: [] } })
    const refs = [{ type: 'file' as const, projectId: 'project-1', path: 'src/main.ts' }]
    const capabilities = [
      { type: 'plugin' as const, pluginName: 'documents', name: 'documents', label: 'Documents', description: 'Create docs' },
      { type: 'plugin' as const, pluginName: 'documents', name: 'documents', label: 'Duplicate' },
      { type: 'tool' as const, pluginName: 'demo', name: 'lint', label: 'Lint' },
    ]

    try {
      agent.setNextPromptCapabilities(capabilities)
      agent.setNextPromptContextReferences(refs)
      await agent.prompt({ role: 'user', content: 'inspect this', details: { keep: true } } as AgentMessage)
      const firstCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/prompt')) as [string, RequestInit]
      const firstBody = JSON.parse(String(firstCall[1].body))
      expect(firstBody.selectedCapabilities).toEqual([
        capabilities[0],
        capabilities[2],
      ])
      expect(agent.state.messages[0]).toMatchObject({
        details: {
          keep: true,
          contextReferences: refs,
          selectedCapabilities: [
            { type: 'plugin', pluginName: 'documents', name: 'documents', label: 'Documents' },
            { type: 'tool', pluginName: 'demo', name: 'lint', label: 'Lint' },
          ],
        },
      })

      agent.state.isStreaming = false
      await agent.prompt('next')
      const promptCalls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/prompt')) as Array<[string, RequestInit]>
      const nextBody = JSON.parse(String(promptCalls[1][1].body))
      expect(nextBody.selectedCapabilities).toEqual([])
      expect(nextBody.message).not.toHaveProperty('details.selectedCapabilities')
    } finally {
      agent.dispose()
    }
  })

  it('sends file context references once and decorates the optimistic user message', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
    const agent = await createServerAgent({ sessionId: 'session-refs', initialState: { model: { provider: 'mock', id: 'mock' }, messages: [] } })
    const refs = [{ type: 'file' as const, projectId: 'project-1', path: 'src/main.ts' }]

    try {
      const consumed = vi.fn()
      agent.setNextPromptContextReferences(refs, consumed)
      await agent.prompt('inspect this')
      expect(consumed).toHaveBeenCalledOnce()
      const firstCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/prompt')) as [string, RequestInit]
      const firstBody = JSON.parse(String(firstCall[1].body))
      expect(firstBody.contextReferences).toEqual(refs)
      expect(agent.state.messages[0]).toMatchObject({ details: { contextReferences: refs } })

      agent.state.isStreaming = false
      await agent.prompt('next')
      const promptCalls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/prompt')) as Array<[string, RequestInit]>
      expect(JSON.parse(String(promptCalls[1][1].body)).contextReferences).toEqual([])
    } finally {
      agent.dispose()
    }
  })

  it('localizes a generation conflict from its stable error code', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({
        error: 'Generation is still running. Stop it or wait until it finishes.',
        code: 'GENERATION_ALREADY_RUNNING',
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    i18nState.language = 'zh'
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages: [{ role: 'user', content: 'hello' }] as AgentMessage[] },
    })

    try {
      await expect(agent.continue()).rejects.toThrow('生成仍在进行中。请停止生成或等待完成。')
    } finally {
      agent.dispose()
    }
  })

  it('appends the retry continuation message optimistically and sends it to the server', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ sessionId: 'session-1', status: 'running' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [
          { role: 'user', content: 'edit the file' },
          { role: 'assistant', content: [{ type: 'toolCall', id: 'call-1', name: 'edit' }], stopReason: 'toolUse' },
          { role: 'toolResult', toolCallId: 'call-1', toolName: 'edit', content: [{ type: 'text', text: 'done' }], isError: false },
          { role: 'assistant', content: [{ type: 'text', text: '' }], stopReason: 'error', errorMessage: 'upstream failed' },
        ] as AgentMessage[],
      },
    })

    try {
      const continuation = { role: 'user', content: '继续', timestamp: 1_700_000_000_000 } as AgentMessage
      await agent.continue(continuation)

      // The failed turn is kept and the continuation is appended instead of trimming.
      expect(agent.state.messages).toHaveLength(5)
      expect(agent.state.messages[2]).toMatchObject({ role: 'toolResult', toolCallId: 'call-1' })
      expect(agent.state.messages[4]).toMatchObject({ role: 'user', content: '继续', timestamp: 1_700_000_000_000 })
      expect(agent.state.isStreaming).toBe(true)

      const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/continue'))
      expect(call).toBeTruthy()
      expect(call?.[1]?.method).toBe('POST')
      expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
        message: { role: 'user', content: '继续', timestamp: 1_700_000_000_000 },
      })
    } finally {
      agent.dispose()
    }
  })

  it('rolls back the optimistic continuation message when the retry request fails', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: async () => ({ error: 'Generation is still running.', code: 'GENERATION_ALREADY_RUNNING' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        messages: [
          { role: 'user', content: 'hello' },
          { role: 'assistant', content: [{ type: 'text', text: '' }], stopReason: 'error', errorMessage: 'boom' },
        ] as AgentMessage[],
      },
    })

    try {
      await expect(
        agent.continue({ role: 'user', content: '继续', timestamp: 1 } as AgentMessage),
      ).rejects.toThrow()
      expect(agent.state.messages).toHaveLength(2)
      expect(agent.state.messages[1]).toMatchObject({ role: 'assistant' })
      expect(agent.state.isStreaming).toBe(false)
    } finally {
      agent.dispose()
    }
  })

  it('shows the concrete prompt HTTP error after rolling back the optimistic user message', async () => {
    const errorMessage = 'Selected model is not configured in QuickForge.'
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: errorMessage, code: 'model_not_configured' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        model: { api: 'openai-completions', provider: 'mock', id: 'mock-model' },
        messages: [{ role: 'assistant', content: 'ready' }] as AgentMessage[],
      },
    })
    const events: Array<Record<string, unknown>> = []
    agent.subscribe((event) => events.push(event as unknown as Record<string, unknown>))

    try {
      // Seed a live partial from an SSE stream: the failed prompt path must
      // clear it together with the rest of the optimistic streaming state.
      latestEventSource().emit('message_update', {
        sessionId: 'session-1',
        message: { role: 'assistant', content: [{ type: 'text', text: 'stale partial' }] },
      })
      expect(agent.state.streamingMessage).toMatchObject({ role: 'assistant' })

      // prompt 现在等得到服务端的明确答复：HTTP 失败即返回 false，
      // 乐观消息同时被回滚（不再靠微任务先后顺序）。
      await expect(agent.prompt('hello')).resolves.toBe(false)

      await vi.waitFor(() => {
        expect(agent.state.messages).toHaveLength(2)
        expect(agent.state.messages.at(-1)).toMatchObject({
          role: 'assistant',
          content: [{ type: 'text', text: '' }],
          api: 'openai-completions',
          provider: 'mock',
          model: 'mock-model',
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'error',
          errorMessage,
          timestamp: expect.any(Number),
        })
      })

      expect(agent.state.messages).not.toContainEqual(expect.objectContaining({ role: 'user', content: 'hello' }))
      expect(agent.state.messages.filter((message) => message.role === 'assistant' && message.stopReason === 'error')).toHaveLength(1)
      expect(agent.state.isStreaming).toBe(false)
      expect(agent.state.streamingMessage).toBeUndefined()
      expect(agent.state.errorMessage).toBe(errorMessage)
      expect(events).toContainEqual(expect.objectContaining({ type: 'error', error: errorMessage }))
      expect(events).toContainEqual(expect.objectContaining({
        type: 'agent_end',
        status: 'error',
        errorMessage,
        messages: agent.state.messages,
      }))
    } finally {
      agent.dispose()
      vi.clearAllTimers()
    }
  })

  it('resolves prompt with true only after the server accepts it', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: {
        model: { api: 'openai-completions', provider: 'mock', id: 'mock-model' },
        messages: [] as AgentMessage[],
      },
    })

    try {
      // 2xx 是「发出去了」的唯一依据：排队消息据此才会删条目。
      await expect(agent.prompt('hello')).resolves.toBe(true)
      expect(fetchMock).toHaveBeenCalled()
    } finally {
      agent.dispose()
      vi.clearAllTimers()
    }
  })

  it('attaches the failed prompt to the synthesized error message for retry', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: 'Selected model is not configured in QuickForge.', code: 'model_not_configured' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-failed-prompt-stash',
      initialState: {
        model: { api: 'openai-completions', provider: 'mock', id: 'mock-model' },
        messages: [{ role: 'assistant', content: 'ready' }] as AgentMessage[],
      },
    })
    try {
      await agent.prompt('hello')
      await vi.waitFor(() => {
        expect(agent.state.messages.at(-1)).toMatchObject({ stopReason: 'error', errorMessage: 'Selected model is not configured in QuickForge.' })
      })
      expect((agent.state.messages.at(-1) as unknown as Record<string, unknown>).quickforgeFailedPrompt).toMatchObject({
        role: 'user',
        content: 'hello',
      })
    } finally {
      agent.dispose()
    }
  })

  it('retryFailedPrompt re-sends the original message with its capability snapshot and drops the error entry', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ error: 'boom', code: 'model_not_configured' }),
      })
      .mockResolvedValue({ ok: true, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-retry-failed-prompt',
      initialState: {
        model: { api: 'openai-completions', provider: 'mock', id: 'mock-model' },
        messages: [{ role: 'assistant', content: 'ready' }] as AgentMessage[],
      },
    })
    try {
      agent.setNextPromptCapabilities([{ type: 'plugin', pluginName: 'documents', name: 'documents', label: 'Documents' }])
      await agent.prompt('hello')
      await vi.waitFor(() => {
        expect(agent.state.messages.at(-1)).toMatchObject({ stopReason: 'error', errorMessage: 'boom' })
      })
      expect(agent.state.messages).toHaveLength(2)

      await expect(agent.retryFailedPrompt(agent.state.messages.at(-1) as AgentMessage)).resolves.toBe(true)

      expect(agent.state.messages).toHaveLength(2)
      expect(agent.state.messages.at(-1)).toMatchObject({ role: 'user', content: 'hello' })
      expect(agent.state.messages.some((message) => (message as { stopReason?: string }).stopReason === 'error')).toBe(false)
      const resent = agent.state.messages.at(-1) as unknown as { details?: { selectedCapabilities?: Array<Record<string, unknown>> } }
      expect(resent.details?.selectedCapabilities).toEqual([
        { type: 'plugin', pluginName: 'documents', name: 'documents', label: 'Documents' },
      ])
      expect(fetchMock).toHaveBeenCalledTimes(2)
      const retryBody = JSON.parse(fetchMock.mock.calls[1][1].body as string) as {
        message: { content: string; details?: { selectedCapabilities?: unknown[] } }
      }
      expect(retryBody.message.content).toBe('hello')
      expect(retryBody.message.details?.selectedCapabilities).toHaveLength(1)
    } finally {
      agent.dispose()
    }
  })

  it('retryFailedPrompt returns false for error entries without a stash', async () => {
    const agent = await createServerAgent({
      sessionId: 'session-retry-no-stash',
      initialState: {
        model: { api: 'openai-completions', provider: 'mock', id: 'mock-model' },
        messages: [],
      },
    })
    try {
      await expect(agent.retryFailedPrompt({
        role: 'assistant',
        content: [{ type: 'text', text: '' }],
        stopReason: 'error',
        errorMessage: 'x',
      } as AgentMessage)).resolves.toBe(false)
    } finally {
      agent.dispose()
    }
  })

  it('retryFailedPrompt refuses to run while the agent is streaming', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ error: 'boom', code: 'model_not_configured' }),
      })
      .mockResolvedValue({ ok: true, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-retry-streaming',
      initialState: {
        model: { api: 'openai-completions', provider: 'mock', id: 'mock-model' },
        messages: [{ role: 'assistant', content: 'ready' }] as AgentMessage[],
      },
    })
    try {
      await agent.prompt('hello')
      await vi.waitFor(() => {
        expect(agent.state.messages.at(-1)).toMatchObject({ stopReason: 'error', errorMessage: 'boom' })
      })
      const errorEntry = agent.state.messages.at(-1) as AgentMessage

      await agent.prompt('second')
      expect(agent.state.isStreaming).toBe(true)

      await expect(agent.retryFailedPrompt(errorEntry)).resolves.toBe(false)
    } finally {
      agent.dispose()
    }
  })

  it('ignores duplicate prompts while already streaming', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetchMock)

    const messages = [{ role: 'user', content: 'first' }] as AgentMessage[]
    const agent = await createServerAgent({
      sessionId: 'session-1',
      initialState: { messages, isStreaming: true },
    })

    try {
      await agent.prompt('second')

      expect(fetchMock).not.toHaveBeenCalled()
      expect(agent.state.messages).toEqual(messages)
      expect(agent.state.isStreaming).toBe(true)
    } finally {
      agent.dispose()
      vi.useRealTimers()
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

      // Optimistic: the message is appended and the panel is notified before
      // the server has injected anything.
      expect(agent.state.messages.at(-1)).toBe(steered)
      expect(seenEvents).toContain('message_start')
      expect(fetchMock).toHaveBeenCalledWith('/api/agents/session-1/steer', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message: steered }),
      })

      // The server drains the steering queue at the next tool-round boundary
      // and echoes the identical message; the copy is replaced in place, not
      // duplicated.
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

      // The UI must never keep a message the server never accepted.
      expect(agent.state.messages).toEqual(before)
      // A second message_start nudges the panel to re-render without it.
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

      // A frame without `message` (older server) never clobbers the stream.
      source.emit('message_update', { sessionId: 'session-1', stateVersion: 2 })
      expect(agent.state.streamingMessage).toStrictEqual(partial)

      const final = { ...partial, content: [{ type: 'text', text: 'final body' }] } as AgentMessage
      source.emit('message_end', { sessionId: 'session-1', stateVersion: 3, message: final })
      expect(agent.state.messages.at(-1)).toStrictEqual(final)
      expect(agent.state.streamingMessage).toBeUndefined()

      // agent_end keeps the cleanup invariant.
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

  it('merges incremental message tails through the message log (single window coordinate)', async () => {
    const { applyMessageLogOp, createMessageLogWindow } = await import('../../src/lib/message-log')
    const base = [
      { role: 'user', content: 'a' },
      { role: 'assistant', content: 'b' },
    ] as AgentMessage[]
    const append = (after: number, tail: AgentMessage[], window = createMessageLogWindow(0, base, 0)) =>
      applyMessageLogOp(window, { kind: 'append' as const, after, messages: tail })

    // Pure append: positions beyond the current length are pushed.
    expect(append(2, [{ role: 'user', content: 'c' }]).window.messages.map((message) => message.content))
      .toEqual(['a', 'b', 'c'])

    // Overlapping tail (already applied via message_end upserts) is skipped.
    expect(append(1, [
      { role: 'assistant', content: 'b' },
      { role: 'user', content: 'c' },
    ]).window.messages.map((message) => message.content)).toEqual(['a', 'b', 'c'])

    // Same-position content change replaces the local version.
    expect(append(1, [{ role: 'assistant', content: 'b-edited' }]).window.messages.map((message) => message.content))
      .toEqual(['a', 'b-edited'])

    // Same message id but different content = the final assistant text arrived
    // after the streamed (thinking-only) version with the same id. The server's
    // version must replace the local partial or the final reply stays hidden
    // until a full refresh.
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
      // The incremental frame must not trigger a state refresh or message fetch.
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
      // 关键契约：只读通道绝不打 POST /restore（那会重建整个 agent 运行时）。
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
            // Tail window: only the last two messages, count says six exist.
            messages: full.slice(4),
            messagesSummary: { count: 6 },
          }),
        }
      }
      // /messages pages used by hydrateFullHistory.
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

      // The omitted prefix must come back — otherwise the surface can never
      // scroll above the window and silently hides older history.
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
      // Nothing is windowed, so no extra /messages round trip is issued.
      expect(fetchMock.mock.calls.length).toBe(callsBefore)
      expect(agent.state.messages).toHaveLength(1)
    } finally {
      agent.dispose()
    }
  })

  /**
   * 向前翻页（按需加载更早历史）：打开会话只带尾部，翻到顶才取一页。
   *
   * 这组用例钉的是「首屏之后不再自动全量」这条产品决策，以及三条数据保证：
   * 晚到的旧页不盖新状态、重复触发不重复请求、取页失败不等于「没有更早的了」。
   */
  describe('loadOlderMessages (paging older history on demand)', () => {
    /** 10 条消息的会话；首屏只带 [8, 10)。 */
    const transcript = Array.from({ length: 10 }, (_, index) => ({ role: index % 2 === 0 ? 'user' : 'assistant', content: `m${index}`, timestamp: index }))
    type Page = { fromSeq: number; toSeq: number; hasMore: boolean }
    const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

    function viewFetch(pages: Record<string, Page> | ((olderKey: number) => Page | 'fail' | Promise<Page>), opts: { failOlder?: boolean } = {}) {
      return vi.fn(async (url: string) => {
        const text = String(url)
        // 取更早一页走现成的 `/messages?from=&limit=`：`from` 是绝对 seq，
        // `limit` 是一页的条数上限。`pages` 按「这一页的结束 seq」（from+limit）
        // 索引——也就是客户端的头部坐标。
        if (text.includes('/messages?')) {
          if (opts.failOlder) throw new TypeError('network down')
          const params = new URL(text, 'http://localhost').searchParams
          const from = Number(params.get('from'))
          const limit = Number(params.get('limit'))
          const key = from + limit
          const resolved = typeof pages === 'function' ? pages(key) : pages[String(key)]
          const page = resolved instanceof Promise ? await resolved : resolved
          if (page === 'fail') throw new TypeError('network down')
          // 服务端只回「它有的那段」：这里允许返回比 limit 更短的一页（历史被清理过）。
          return ok({
            sessionId: 'pager',
            logVersion: 1,
            messages: transcript.slice(page.fromSeq, page.toSeq),
            messagesAfter: page.fromSeq,
            from,
            total: transcript.length,
            hasMore: page.hasMore,
          })
        }
        // 首屏只读视图：尾部 [8, 10)，总数 10。
        return ok({
          sessionId: 'pager',
          title: 'Pager',
          stateVersion: 1,
          logVersion: 1,
          messages: transcript.slice(8),
          messagesAfter: 8,
          messagesSummary: { count: 10, logVersion: 1 },
          tools: [],
        })
      })
    }

    async function openWindowed(fetchMock: ReturnType<typeof vi.fn>) {
      vi.stubGlobal('fetch', fetchMock)
      const { ServerAgent } = await import('../../src/lib/server-agent')
      const { agent } = await ServerAgent.loadView('pager')
      await flushAllAsync()
      return agent
    }

    it('does NOT fetch the full history after opening a tail-window view', async () => {
      const agent = await openWindowed(viewFetch({}))
      try {
        // 只读了首屏；没有任何「取更早一页」或「取全量」的请求。
        const olderCalls = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('/messages'))
        expect(olderCalls).toEqual([])
        expect(agent.state.messages).toHaveLength(2)
        expect(agent.messageOffset).toBe(8)
        expect(agent.hasOlderMessages).toBe(true)
      } finally {
        agent.dispose()
      }
    })

    it('loads one page on demand and splices it onto the head', async () => {
      const agent = await openWindowed(viewFetch({ 8: { fromSeq: 4, toSeq: 8, hasMore: true } }))
      try {
        const result = await agent.loadOlderMessages()
        expect(result.applied).toBe(true)
        expect(result.hasMore).toBe(true)
        // 谁都没被吞：新页在头部、原窗口原样在后。
        expect(agent.state.messages.map((entry) => (entry as { content: string }).content)).toEqual(['m4', 'm5', 'm6', 'm7', 'm8', 'm9'])
        expect(agent.messageOffset).toBe(4)
        expect(agent.hasOlderMessages).toBe(true)
      } finally {
        agent.dispose()
      }
    })

    it('calls beforeApply only after the page response is ready', async () => {
      const gate = deferred<Page>()
      const agent = await openWindowed(viewFetch(() => gate.promise))
      try {
        const beforeApply = vi.fn()
        const pending = agent.loadOlderMessages({ beforeApply })
        expect(beforeApply).not.toHaveBeenCalled()
        gate.resolve({ fromSeq: 4, toSeq: 8, hasMore: true })
        await pending
        expect(beforeApply).toHaveBeenCalledTimes(1)
      } finally {
        agent.dispose()
      }
    })

    it('stops issuing requests once the beginning has been reached', async () => {
      const fetchMock = viewFetch({ 8: { fromSeq: 0, toSeq: 8, hasMore: false } })
      const agent = await openWindowed(fetchMock)
      try {
        const first = await agent.loadOlderMessages()
        expect(first.applied).toBe(true)
        expect(first.hasMore).toBe(false)
        expect(agent.messageOffset).toBe(0)
        expect(agent.hasOlderMessages).toBe(false)
        const callsAfterFirst = fetchMock.mock.calls.length
        const again = await agent.loadOlderMessages()
        expect(again.applied).toBe(false)
        // 到头之后不再发请求。
        expect(fetchMock.mock.calls.length).toBe(callsAfterFirst)
      } finally {
        agent.dispose()
      }
    })

    it('dedupes concurrent triggers into a single request', async () => {
      const gate = deferred<Page>()
      const fetchMock = viewFetch(() => gate.promise)
      const agent = await openWindowed(fetchMock)
      try {
        const callsBefore = fetchMock.mock.calls.length
        const a = agent.loadOlderMessages()
        const b = agent.loadOlderMessages()
        const c = agent.loadOlderMessages()
        expect(a).toBe(b)
        expect(b).toBe(c)
        expect(fetchMock.mock.calls.length - callsBefore).toBe(1)
        gate.resolve({ fromSeq: 4, toSeq: 8, hasMore: true })
        const result = await a
        expect(result.applied).toBe(true)
        expect(agent.state.messages).toHaveLength(6)
      } finally {
        agent.dispose()
      }
    })

    it('drops a late page when the window head moved meanwhile (the older response must not win)', async () => {
      // 主动构造「先发后到」：翻页请求在飞时，来一个回滚快照把头部挪到 0；
      // 然后翻页请求才回来。晚到的那页对接不上，必须整段作废。
      const gate = deferred<Page>()
      const fetchMock = viewFetch(() => gate.promise)
      const agent = await openWindowed(fetchMock)
      try {
        const pending = agent.loadOlderMessages()
        // 翻页在飞：此时窗口仍是 [8, 10)。
        expect(agent.messageOffset).toBe(8)
        // 新状态到达：回滚帧把历史替换成只剩前两条，坐标整体变了。
        // 这是回滚的真实通道（`messages_replaced` → `replace`，坐标由
        // `messagesAfter` 重建）；`state` 帧带更短的列表会被版本守卫正确
        // 拒绝，不能用它来构造这个时序。
        const source = latestEventSource()
        source.emit('messages_replaced', {
          sessionId: 'pager',
          stateVersion: 5,
          logVersion: 2,
          messages: transcript.slice(0, 2),
          messagesAfter: 0,
          messagesSummary: { count: 2, logVersion: 2 },
        })
        await flushAllAsync()
        expect(agent.messageOffset).toBe(0)
        expect(agent.state.messages.map((entry) => (entry as { content: string }).content)).toEqual(['m0', 'm1'])
        // 旧页这才回来。
        gate.resolve({ fromSeq: 4, toSeq: 8, hasMore: true })
        const result = await pending
        expect(result.applied).toBe(false)
        // 新状态原样不动：旧页没有盖回去。
        expect(agent.state.messages.map((entry) => (entry as { content: string }).content)).toEqual(['m0', 'm1'])
        expect(agent.messageOffset).toBe(0)
      } finally {
        agent.dispose()
      }
    })

    it('keeps the paging entry open when a page fetch fails (not fetched is not "none left")', async () => {
      const fetchMock = viewFetch({}, { failOlder: true })
      const agent = await openWindowed(fetchMock)
      try {
        const result = await agent.loadOlderMessages()
        expect(result.applied).toBe(false)
        expect(agent.hasOlderMessages).toBe(true)
        expect(agent.state.messages).toHaveLength(2)
        // 失败之后仍可重试。
        expect(agent.loadOlderMessages).toBeTypeOf('function')
      } finally {
        agent.dispose()
      }
    })

    it('keeps absolute coordinates stable across two pages (nobody swallows the middle)', async () => {
      // 连续取两页：第一页把头部移到 4，第二页再移到 0。中间那条（m4）不能被吞，
      // 而且同一条消息在两页之间始终是同一个绝对 seq。
      const agent = await openWindowed(viewFetch((key) => (
        key === 8
          ? { fromSeq: 4, toSeq: 8, hasMore: true }
          : { fromSeq: 0, toSeq: 4, hasMore: false }
      )))
      try {
        await agent.loadOlderMessages()
        expect(agent.messageOffset).toBe(4)
        expect(agent.state.messages.map((entry) => (entry as { content: string }).content)).toEqual(['m4', 'm5', 'm6', 'm7', 'm8', 'm9'])
        await agent.loadOlderMessages()
        expect(agent.messageOffset).toBe(0)
        expect(agent.state.messages.map((entry) => (entry as { content: string }).content))
          .toEqual(['m0', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9'])
      } finally {
        agent.dispose()
      }
    })

    it('stops asking once the server answers with an empty page, even while the head is not at 0', async () => {
      // 服务端可以明确说「没有更早的了」而页起点仍 > 0（例如上游历史被清理过）。
      // 这时入口必须关死：`baseSeq > 0` 不再等于「还有更早的」。
      const fetchMock = viewFetch((key) => (
        key === 8
          ? { fromSeq: 6, toSeq: 8, hasMore: true }
          // 第二次请求（key = 6）：更早的那段已经被清理，服务端返回空页。
          : { fromSeq: 6, toSeq: 6, hasMore: false }
      ))
      const agent = await openWindowed(fetchMock)
      try {
        const first = await agent.loadOlderMessages()
        expect(first.applied).toBe(true)
        expect(agent.messageOffset).toBe(6)
        expect(agent.hasOlderMessages).toBe(true)
        const second = await agent.loadOlderMessages()
        expect(second.applied).toBe(false)
        expect(second.hasMore).toBe(false)
        expect(agent.messageOffset).toBe(6)
        expect(agent.hasOlderMessages).toBe(false)
        const callsAfterSecond = fetchMock.mock.calls.length
        const again = await agent.loadOlderMessages()
        expect(again.applied).toBe(false)
        // 头部不在开头，但服务端已说到头：不再发请求。
        expect(fetchMock.mock.calls.length).toBe(callsAfterSecond)
      } finally {
        agent.dispose()
      }
    })

    it('aborts an in-flight page request on dispose', async () => {
      const gate = deferred<Page>()
      const fetchMock = viewFetch(() => gate.promise)
      const agent = await openWindowed(fetchMock)
      const pending = agent.loadOlderMessages()
      agent.dispose()
      gate.resolve({ fromSeq: 4, toSeq: 8, hasMore: true })
      const result = await pending
      expect(result.applied).toBe(false)
    })

    /**
     * 翻页之后的权威快照：SSE 重连首帧 / `/state` 刷新都只带尾部窗口。
     * 它们必须**合进**已翻开的窗口，而不是把读者翻出来的头部整段盖掉。
     * 这组用例钉的是「尾部快照不得覆盖头部」——与「晚到的旧页不得盖回」
     * 正好是同一个不变量的两端。
     */
    describe('state snapshots arriving after the reader paged older history', () => {
      const contents = (agent: InstanceType<typeof import('../../src/lib/server-agent').ServerAgent>) =>
        agent.state.messages.map((entry) => (entry as { content: string }).content)

      async function openPaged(fetchMock: ReturnType<typeof vi.fn>) {
        const agent = await openWindowed(fetchMock)
        await agent.loadOlderMessages()
        // 前置：已翻到 [4, 10)。
        expect(agent.messageOffset).toBe(4)
        expect(contents(agent)).toEqual(['m4', 'm5', 'm6', 'm7', 'm8', 'm9'])
        return agent
      }

      it('keeps the paged head when an idle SSE state frame carries the tail window', async () => {
        const agent = await openPaged(viewFetch({ 8: { fromSeq: 4, toSeq: 8, hasMore: true } }))
        try {
          latestEventSource().emit('state', {
            sessionId: 'pager',
            stateVersion: 1,
            logVersion: 1,
            isStreaming: false,
            messages: transcript.slice(8),
            messagesAfter: 8,
            messagesSummary: { count: 10, logVersion: 1 },
          })
          await flushAllAsync()
          // 头部一条不少；总数没变，不多不少正好 6 条。
          expect(agent.messageOffset).toBe(4)
          expect(contents(agent)).toEqual(['m4', 'm5', 'm6', 'm7', 'm8', 'm9'])
        } finally {
          agent.dispose()
        }
      })

      it('appends the new rows of a grown SSE state frame without dropping the head or leaving a hole', async () => {
        const agent = await openPaged(viewFetch({ 8: { fromSeq: 4, toSeq: 8, hasMore: true } }))
        try {
          // 服务端多了两条：快照是尾窗 [9, 11)。修复前本地会只剩 ['m9', 'm10']，
          // 中间 [4, 9) 五条全丢——新消息合入了，但赢的是错的那份。
          // 版本号明显更大：这组用例测的是「采纳之后怎么合」，不是版本门闸。
          const grown = [...transcript, { role: 'user', content: 'm10', timestamp: 10 }]
          latestEventSource().emit('state', {
            sessionId: 'pager',
            stateVersion: 500,
            logVersion: 2,
            isStreaming: false,
            messages: grown.slice(9),
            messagesAfter: 9,
            messagesSummary: { count: 11, logVersion: 2 },
          })
          await flushAllAsync()
          expect(agent.messageOffset).toBe(4)
          expect(contents(agent)).toEqual(['m4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10'])
        } finally {
          agent.dispose()
        }
      })

      it('keeps the paged head through a /state refresh (syncState)', async () => {
        // 版本号明显更大：这组用例测的是「采纳之后怎么合」，不是版本门闸。
        let stateVersion = 500
        const base = viewFetch({ 8: { fromSeq: 4, toSeq: 8, hasMore: true } })
        const fetchMock = vi.fn(async (url: string, ...rest: unknown[]) => {
          const text = String(url)
          // GET /state：split 会话只带尾部窗口 + summary。
          if (/(?:^|\/)state(?:\?|$)/.test(text) && !text.includes('/sessions/')) {
            return ok({
              sessionId: 'pager',
              stateVersion,
              logVersion: 1,
              messages: transcript.slice(8),
              messagesAfter: 8,
              messagesSummary: { count: 10, logVersion: 1 },
              tools: [],
            })
          }
          return (base as unknown as (u: string, ...r: unknown[]) => Promise<unknown>)(url, ...rest)
        })
        const agent = await openPaged(fetchMock)
        try {
          stateVersion += 1
          await agent.syncState()
          await flushAllAsync()
          // `syncState` 带 forceMessages：修复前会无条件整段替换回尾窗。
          expect(agent.messageOffset).toBe(4)
          expect(contents(agent)).toEqual(['m4', 'm5', 'm6', 'm7', 'm8', 'm9'])
        } finally {
          agent.dispose()
        }
      })

      it('leaves the window alone when a state frame reports fewer rows (rollback has its own channel)', async () => {
        // `state` 帧带更短列表一直被守卫拒绝：回滚走 `messages_replaced`
        // （那条路按全量语义替换，另有用例）。这里钉的是「不越权」——
        // 修复没有顺手把这个既有契约改掉。
        const agent = await openPaged(viewFetch({ 8: { fromSeq: 4, toSeq: 8, hasMore: true } }))
        try {
          latestEventSource().emit('state', {
            sessionId: 'pager',
            stateVersion: 3,
            logVersion: 3,
            isStreaming: false,
            messages: transcript.slice(0, 2),
            messagesAfter: 0,
            messagesSummary: { count: 2, logVersion: 3 },
          })
          await flushAllAsync()
          expect(agent.messageOffset).toBe(4)
          expect(contents(agent)).toEqual(['m4', 'm5', 'm6', 'm7', 'm8', 'm9'])
        } finally {
          agent.dispose()
        }
      })

      it('replaces the window when a /state refresh reports fewer rows than the local end (rollback)', async () => {
        // `/state` 刷新带 forceMessages，没有「服务端不能更短」那道门：
        // 服务端比本地短 = 有内容被删，本地多出来的那截必须让位。
        // 版本号明显更大：这组用例测的是「采纳之后怎么合」，不是版本门闸。
        let stateVersion = 500
        const base = viewFetch({ 8: { fromSeq: 4, toSeq: 8, hasMore: true } })
        const fetchMock = vi.fn(async (url: string, ...rest: unknown[]) => {
          const text = String(url)
          if (/(?:^|\/)state(?:\?|$)/.test(text) && !text.includes('/sessions/')) {
            return ok({
              sessionId: 'pager',
              stateVersion,
              logVersion: 3,
              messages: transcript.slice(0, 2),
              messagesAfter: 0,
              messagesSummary: { count: 2, logVersion: 3 },
              tools: [],
            })
          }
          return (base as unknown as (u: string, ...r: unknown[]) => Promise<unknown>)(url, ...rest)
        })
        const agent = await openPaged(fetchMock)
        try {
          stateVersion += 1
          await agent.syncState()
          await flushAllAsync()
          expect(agent.messageOffset).toBe(0)
          expect(contents(agent)).toEqual(['m0', 'm1'])
          expect(agent.hasOlderMessages).toBe(false)
        } finally {
          agent.dispose()
        }
      })
    })
  })

  /**
   * 轮次索引（`GET /api/sessions/:id/turns`）：按 `logVersion` 缓存、并发去重、
   * 失败返回空而不是抛。
   */
  describe('loadTurnIndex (turn index for the navigation rail)', () => {
    const full = Array.from({ length: 4 }, (_, index) => ({ role: index % 2 === 0 ? 'user' : 'assistant', content: `m${index}`, timestamp: index }))
    const turnsBody = { turns: [{ seq: 0, userText: 'm0', answerText: 'm1', endSeq: 2 }, { seq: 2, userText: 'm2', answerText: 'm3', endSeq: 4 }], total: 4, logVersion: 1 }

    async function open(fetchMock: ReturnType<typeof vi.fn>) {
      vi.stubGlobal('fetch', fetchMock)
      const { ServerAgent } = await import('../../src/lib/server-agent')
      const { agent } = await ServerAgent.loadView('idx')
      await flushAllAsync()
      return agent
    }
    const turnsCalls = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url]) => String(url).includes('/turns')).length

    it('fetches once, caches by logVersion, and reuses across calls', async () => {
      const fetchMock = vi.fn(async (url: string) => String(url).includes('/turns')
        ? { ok: true, status: 200, json: async () => turnsBody }
        : { ok: true, status: 200, json: async () => ({ sessionId: 'idx', title: 'Idx', stateVersion: 1, logVersion: 1, messages: full, tools: [] }) })
      const agent = await open(fetchMock)
      try {
        expect(agent.peekTurnIndex()).toBeNull()
        const [a, b] = await Promise.all([agent.loadTurnIndex(), agent.loadTurnIndex()])
        expect(a).toBe(b)
        expect(turnsCalls(fetchMock)).toBe(1)
        expect(a.map((turn) => turn.seq)).toEqual([0, 2])
        expect(agent.peekTurnIndex()).toBe(a)
        expect(await agent.loadTurnIndex()).toBe(a)
        expect(turnsCalls(fetchMock)).toBe(1)
      } finally {
        agent.dispose()
      }
    })

    it('invalidates the cache when the message log version moves (new message / rollback)', async () => {
      const fetchMock = vi.fn(async (url: string) => String(url).includes('/turns')
        ? { ok: true, status: 200, json: async () => turnsBody }
        : { ok: true, status: 200, json: async () => ({ sessionId: 'idx', title: 'Idx', stateVersion: 1, logVersion: 1, messages: full, tools: [] }) })
      const agent = await open(fetchMock)
      try {
        await agent.loadTurnIndex()
        expect(agent.peekTurnIndex()).not.toBeNull()
        // 新消息到达：logVersion 推进，索引过期。
        latestEventSource().emit('message_end', {
          sessionId: 'idx',
          stateVersion: 2,
          logVersion: 2,
          messagesIncremental: true,
          messagesAfter: 4,
          messages: [{ role: 'user', content: 'new', timestamp: 9 }],
          messagesSummary: { count: 5, logVersion: 2 },
        })
        await flushAllAsync()
        expect(agent.peekTurnIndex()).toBeNull()
        await agent.loadTurnIndex()
        expect(turnsCalls(fetchMock)).toBe(2)
      } finally {
        agent.dispose()
      }
    })

    it('returns [] on failure instead of throwing (the rail falls back to local turns)', async () => {
      const fetchMock = vi.fn(async (url: string) => {
        if (String(url).includes('/turns')) throw new TypeError('network down')
        return { ok: true, status: 200, json: async () => ({ sessionId: 'idx', title: 'Idx', stateVersion: 1, logVersion: 1, messages: full, tools: [] }) }
      })
      const agent = await open(fetchMock)
      try {
        await expect(agent.loadTurnIndex()).resolves.toEqual([])
        expect(agent.peekTurnIndex()).toBeNull()
      } finally {
        agent.dispose()
      }
    })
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

      // Full state snapshots are authoritative: no flag means healthy again.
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

  describe('goal state', () => {
    const sampleGoal = {
      id: 'goal-1',
      sessionId: 'session-1',
      revision: 2,
      objective: 'Ship the goal UI',
      status: 'awaiting_confirmation',
      criteria: [{ id: 'c1', description: 'Builds', required: true, status: 'pending', evidenceIds: [] }],
      scope: ['src/**'],
      summary: '',
      budget: { maxIterations: 10, maxActiveDurationMs: 600000 },
      usage: { iterations: 0, activeDurationMs: 0 },
      evidence: [],
      updatedAt: '2026-01-01T00:00:00.000Z',
    }

    it.each(['split', 'full'])('notifies same-count %s goal markers after goal_updated, idempotently', async (storage) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ messages: [], count: 1 }) }))
      const message = { role: 'assistant', timestamp: 123, content: [{ type: 'text', text: 'answer' }], details: { keep: true } }
      const marker = { goalId: 'goal-1', kind: 'planning', iteration: 0, outcome: 'running', finishedAt: 456 }
      const agent = await createServerAgent({ sessionId: 'session-1', initialState: { messages: [message] as AgentMessage[], stateVersion: 1 } })
      const events: Array<Record<string, unknown>> = []
      agent.subscribe((event) => events.push(event as Record<string, unknown>))
      const localVersion = () => (agent as unknown as { stateVersion: number }).stateVersion
      try {
        const source = latestEventSource()
        const before = localVersion()
        source.emit('goal_updated', { sessionId: 'session-1', stateVersion: 2, goal: { ...sampleGoal, status: 'running', revision: 3 } })
        expect(localVersion()).toBe(before)
        const frame = {
          sessionId: 'session-1', stateVersion: 3,
          ...(storage === 'split'
            ? { messagesSummary: { count: 1 }, goalIterationMarkers: [{ index: 0, role: 'assistant', timestamp: 123, quickforgeGoalIteration: marker }] }
            : { messages: [{ ...message, details: { ...message.details, quickforgeGoalIteration: marker } }] }),
        }
        source.emit('state', frame)
        await flushAllAsync()
        expect(agent.state.messages).toHaveLength(1)
        expect(agent.state.messages[0]).toMatchObject({ details: { keep: true, quickforgeGoalIteration: marker } })
        expect(events.filter((event) => event.type === 'message_metadata_updated')).toHaveLength(1)
        expect(events.some((event) => event.type === 'messages_replaced')).toBe(false)
        expect(localVersion()).toBeGreaterThan(before)
        const applied = localVersion()
        source.emit('state', frame)
        source.emit('state', { ...frame, stateVersion: 1 })
        await flushAllAsync()
        expect(events.filter((event) => event.type === 'message_metadata_updated')).toHaveLength(1)
        expect(localVersion()).toBe(applied)
      } finally { agent.dispose() }
    })

    it.each(['ordinary-first', 'marker-first'])('replays latest markers when competing reconciles return %s', async (order) => {
      const ordinary = deferred<unknown>()
      const metadata = deferred<unknown>()
      vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(ordinary.promise).mockReturnValueOnce(metadata.promise))
      const message = { id: 'a1', role: 'assistant', timestamp: 100, content: 'answer' }
      const marker = { kind: 'execution', outcome: 'completed', finishedAt: 500 }
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        const source = latestEventSource()
        source.emit('agent_end', { sessionId: 'session-1', stateVersion: 1, messagesSummary: { count: 1 } })
        source.emit('state', { sessionId: 'session-1', stateVersion: 2, messagesSummary: { count: 1 }, goalIterationMarkers: [{ index: 0, id: 'a1', role: 'assistant', timestamp: 100, quickforgeGoalIteration: marker }] })
        const resolve = (pending: ReturnType<typeof deferred<unknown>>) => pending.resolve({ ok: true, json: async () => ({ messages: [message], count: 1 }) })
        resolve(order === 'ordinary-first' ? ordinary : metadata)
        await flushAllAsync()
        resolve(order === 'ordinary-first' ? metadata : ordinary)
        await flushAllAsync()
        expect(agent.state.messages).toEqual([{ ...message, details: { quickforgeGoalIteration: marker } }])
      } finally { agent.dispose() }
    })

    it.each(['message_end', 'messages_replaced', 'agent_end', 'turn_end'])('replays markers on marker-free %s before stale reconcile returns', async (type) => {
      const pending = deferred<unknown>()
      vi.stubGlobal('fetch', vi.fn().mockReturnValue(pending.promise))
      const message = { id: 'a1', role: 'assistant', timestamp: 100, content: 'newer' }
      const marker = { kind: 'execution', outcome: 'completed', finishedAt: 500 }
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        const source = latestEventSource()
        source.emit('state', { sessionId: 'session-1', stateVersion: 2, messagesSummary: { count: 1 }, goalIterationMarkers: [{ index: 0, id: 'a1', role: 'assistant', timestamp: 100, quickforgeGoalIteration: marker }] })
        source.emit(type, { sessionId: 'session-1', stateVersion: 3, ...(type === 'message_end' ? { message } : { messages: [message] }) })
        expect(agent.state.messages[0]).toMatchObject({ content: 'newer', details: { quickforgeGoalIteration: marker } })
        pending.resolve({ ok: true, json: async () => ({ messages: [{ ...message, content: 'stale' }], count: 1 }) })
        await flushAllAsync()
        expect(agent.state.messages[0]).toMatchObject({ content: 'newer', details: { quickforgeGoalIteration: marker } })
      } finally { agent.dispose() }
    })

    it.each(['SSE', 'GET'])('merges full %s markers while preserving same-count streaming content', async (transport) => {
      const message = { id: 'a1', role: 'assistant', timestamp: 100, content: 'live', details: { keep: true } }
      const marker = { kind: 'execution', outcome: 'completed', finishedAt: 500 }
      const snapshot = { sessionId: 'session-1', stateVersion: 2, isStreaming: false, messages: [{ ...message, content: 'snapshot', details: { quickforgeGoalIteration: marker } }] }
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => snapshot }))
      const agent = await createServerAgent({ sessionId: 'session-1', initialState: { messages: [message] as AgentMessage[], isStreaming: true } })
      const events: Array<Record<string, unknown>> = []
      agent.subscribe((event) => events.push(event as Record<string, unknown>))
      try {
        if (transport === 'SSE') latestEventSource().emit('state', snapshot)
        else await (agent as unknown as { refreshStateFromServer: () => Promise<void> }).refreshStateFromServer()
        expect(agent.state.isStreaming).toBe(false)
        expect(agent.state.messages).toEqual([{ ...message, details: { keep: true, quickforgeGoalIteration: marker } }])
        expect(events.filter((event) => event.type === 'message_metadata_updated')).toHaveLength(1)
      } finally { agent.dispose() }
    })

    it.each(['SSE', 'GET'])('rejects mismatched full %s marker identities while streaming', async (transport) => {
      const message = { id: 'a1', role: 'assistant', timestamp: 100, content: 'live' }
      const snapshot = { sessionId: 'session-1', stateVersion: 2, isStreaming: false, messages: [{ ...message, id: 'different', details: { quickforgeGoalIteration: { kind: 'execution', finishedAt: 500 } } }] }
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => snapshot }))
      const agent = await createServerAgent({ sessionId: 'session-1', initialState: { messages: [message] as AgentMessage[], isStreaming: true } })
      try {
        if (transport === 'SSE') latestEventSource().emit('state', snapshot)
        else await (agent as unknown as { refreshStateFromServer: () => Promise<void> }).refreshStateFromServer()
        expect(agent.state.messages).toEqual([message])
      } finally { agent.dispose() }
    })

    it.each(['cleared', 'newer', 'different-identity'])('replays only the latest matching snapshot on replacement (%s)', async (mode) => {
      const pending = deferred<unknown>()
      vi.stubGlobal('fetch', vi.fn().mockReturnValue(pending.promise))
      const message = { id: 'a1', role: 'assistant', timestamp: 100, content: 'answer' }
      const marker = { kind: 'execution', outcome: 'completed', finishedAt: 500 }
      const newer = { ...marker, outcome: 'paused', finishedAt: 600 }
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        const source = latestEventSource()
        const snapshot = { sessionId: 'session-1', stateVersion: 2, messagesSummary: { count: 1 }, goalIterationMarkers: [{ index: 0, id: 'a1', role: 'assistant', timestamp: 100, quickforgeGoalIteration: marker }] }
        source.emit('state', snapshot)
        if (mode !== 'different-identity') source.emit('state', { ...snapshot, stateVersion: 3, goalIterationMarkers: mode === 'cleared' ? [] : [{ ...snapshot.goalIterationMarkers[0], quickforgeGoalIteration: newer }] })
        const replacement = mode === 'different-identity' ? { ...message, id: 'a2' } : message
        source.emit('messages_replaced', { sessionId: 'session-1', stateVersion: 4, messages: [replacement] })
        pending.resolve({ ok: true, json: async () => ({ messages: [message], count: 1 }) })
        await flushAllAsync()
        expect(agent.state.messages).toEqual([mode === 'newer' ? { ...message, details: { quickforgeGoalIteration: newer } } : replacement])
      } finally { agent.dispose() }
    })

    it('adopts markers from a same-version split GET reconnect snapshot without message fetch', async () => {
      const message = { role: 'assistant', timestamp: 100, content: 'answer' }
      const marker = { goalId: 'goal-1', kind: 'execution', iteration: 1, outcome: 'completed', finishedAt: 500 }
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ stateVersion: 2, messagesSummary: { count: 1 }, goalIterationMarkers: [{ index: 0, role: 'assistant', timestamp: 100, quickforgeGoalIteration: marker }] }) })
      vi.stubGlobal('fetch', fetchMock)
      const agent = await createServerAgent({ sessionId: 'session-1', initialState: { messages: [message] as AgentMessage[], stateVersion: 2 } })
      const events: Array<Record<string, unknown>> = []
      agent.subscribe((event) => events.push(event as Record<string, unknown>))
      try {
        await (agent as unknown as { refreshStateFromServer: () => Promise<void> }).refreshStateFromServer()
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(agent.state.messages[0]).toMatchObject({ details: { quickforgeGoalIteration: marker } })
        expect(events.filter((event) => event.type === 'message_metadata_updated')).toHaveLength(1)
      } finally { agent.dispose() }
    })

    it.each([false, true])('restores split snapshot markers without regressing a newer messages page (newer=%s)', async (newer) => {
      const marker = { goalId: 'goal-1', kind: 'execution', iteration: 1, outcome: 'completed', finishedAt: 500 }
      const pageMarker = { ...marker, outcome: 'paused', finishedAt: 600 }
      vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, status: 200, json: async () => url.endsWith('/restore')
        ? { sessionId: 'session-1', stateVersion: 2, messagesSummary: { count: 1 }, goalIterationMarkers: [{ index: 0, role: 'assistant', timestamp: 100, quickforgeGoalIteration: marker }] }
        : { messages: [{ role: 'assistant', timestamp: 100, content: 'answer', ...(newer ? { details: { quickforgeGoalIteration: pageMarker } } : {}) }], count: 1 } })))
      const { ServerAgent } = await import('../../src/lib/server-agent')
      const { agent, snapshot } = await ServerAgent.restore('session-1')
      try {
        expect(agent.state.messages[0]).toMatchObject({ details: { quickforgeGoalIteration: newer ? pageMarker : marker } })
        expect(snapshot.messages).toEqual(agent.state.messages)
      } finally { agent.dispose() }
    })

    it.each(['planning', 'execution', undefined])('restores %s markers from GET state after missing messages reconcile', async (kind) => {
      const marker = { goalId: 'goal-1', ...(kind ? { kind } : {}), iteration: 1, outcome: 'completed', finishedAt: 500 }
      vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, status: 200, json: async () => url.endsWith('/state')
        ? { stateVersion: 2, messagesSummary: { count: 1 }, goalIterationMarkers: [{ index: 0, role: 'assistant', id: 'a1', timestamp: 100, quickforgeGoalIteration: marker }] }
        : { messages: [{ id: 'a1', role: 'assistant', timestamp: 100, content: 'answer' }], count: 1 } })))
      const agent = await createServerAgent({ sessionId: 'session-1' })
      const events: Array<Record<string, unknown>> = []
      agent.subscribe((event) => events.push(event as Record<string, unknown>))
      try {
        await agent.syncState()
        expect(agent.state.messages).toHaveLength(1)
        expect(agent.state.messages[0]).toMatchObject({ details: { quickforgeGoalIteration: marker } })
        expect(events.filter((event) => event.type === 'message_metadata_updated')).toHaveLength(1)
      } finally { agent.dispose() }
    })

    it.each([
      { index: -1, role: 'assistant', timestamp: 100 },
      { index: 9, role: 'assistant', timestamp: 100 },
      { index: 0.5, role: 'assistant', timestamp: 100 },
      { index: 0, role: 'user', timestamp: 100 },
      { index: 0, role: 'assistant', timestamp: 999 },
      { index: 0, role: 'assistant', timestamp: 100, id: 'other' },
      { index: 0, role: 'assistant' },
    ])('ignores invalid marker position or identity: %j', async (identity) => {
      const message = { id: 'a1', role: 'assistant', timestamp: 100, content: 'answer' }
      const agent = await createServerAgent({ sessionId: 'session-1', initialState: { messages: [message] as AgentMessage[] } })
      try {
        latestEventSource().emit('state', { sessionId: 'session-1', stateVersion: 2, messagesSummary: { count: 1 }, goalIterationMarkers: [{ ...identity, quickforgeGoalIteration: { kind: 'execution' } }] })
        await flushAllAsync()
        expect(agent.state.messages).toEqual([message])
      } finally { agent.dispose() }
    })

    it.each(['goal', 'message', 'snapshot'])('guards missing-message marker reconcile against concurrent %s updates', async (concurrent) => {
      const pending = deferred<unknown>()
      const nextPending = deferred<unknown>()
      vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(pending.promise).mockReturnValueOnce(nextPending.promise))
      const marker = { goalId: 'goal-1', kind: 'execution', iteration: 1, outcome: 'completed', finishedAt: 500 }
      const message = { role: 'assistant', timestamp: 100, content: 'answer' }
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        const source = latestEventSource()
        const snapshot = { sessionId: 'session-1', stateVersion: 2, messagesSummary: { count: 1 }, goalIterationMarkers: [{ index: 0, role: 'assistant', timestamp: 100, quickforgeGoalIteration: marker }] }
        source.emit('state', snapshot)
        if (concurrent === 'goal') source.emit('goal_updated', { sessionId: 'session-1', stateVersion: 3, goal: sampleGoal })
        if (concurrent === 'message') source.emit('message_end', { sessionId: 'session-1', stateVersion: 3, message: { ...message, content: 'newer', details: { quickforgeGoalIteration: { ...marker, outcome: 'paused' } } } })
        if (concurrent === 'snapshot') source.emit('state', { ...snapshot, stateVersion: 3, goalIterationMarkers: [] })
        pending.resolve({ ok: true, json: async () => ({ messages: [message], count: 1 }) })
        await flushAllAsync()
        if (concurrent === 'goal') expect(agent.state.messages[0]).toMatchObject({ details: { quickforgeGoalIteration: marker } })
        if (concurrent === 'message') expect(agent.state.messages[0]).toMatchObject({ content: 'newer', details: { quickforgeGoalIteration: { outcome: 'paused' } } })
        if (concurrent === 'snapshot') {
          expect(agent.state.messages).toHaveLength(0)
          nextPending.resolve({ ok: true, json: async () => ({ messages: [message], count: 1 }) })
          await flushAllAsync()
          expect(agent.state.messages).toEqual([message])
        }
      } finally { agent.dispose() }
    })

    it.each([2, 4])('does not let deferred GET v%s overwrite newer same-count SSE metadata', async (stateVersion) => {
      const pending = deferred<unknown>()
      vi.stubGlobal('fetch', vi.fn().mockReturnValue(pending.promise))
      const message = { role: 'assistant', timestamp: 100, content: 'answer' }
      const agent = await createServerAgent({ sessionId: 'session-1', initialState: { messages: [message] as AgentMessage[] } })
      try {
        const refresh = agent.syncState()
        const marker = { kind: 'execution', outcome: 'completed', finishedAt: 500 }
        latestEventSource().emit('state', { sessionId: 'session-1', stateVersion: 3, messagesSummary: { count: 1 }, goalIterationMarkers: [{ index: 0, role: 'assistant', timestamp: 100, quickforgeGoalIteration: marker }] })
        pending.resolve({ ok: true, status: 200, json: async () => ({ stateVersion, messages: [message] }) })
        await refresh
        expect(agent.state.messages[0]).toMatchObject({ details: { quickforgeGoalIteration: marker } })
      } finally { agent.dispose() }
    })

    it('adopts the goal from state frames and clears it on an explicit null', async () => {
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        const source = latestEventSource()
        source.emit('state', { sessionId: 'session-1', stateVersion: 2, goal: sampleGoal })
        expect(agent.state.goal).toMatchObject({ id: 'goal-1', status: 'awaiting_confirmation', revision: 2 })

        source.emit('state', { sessionId: 'session-1', stateVersion: 3, goal: null })
        expect(agent.state.goal).toBeNull()

        // Older servers may omit the field entirely; keep the last known goal.
        source.emit('state', { sessionId: 'session-1', stateVersion: 4, goal: sampleGoal })
        source.emit('state', { sessionId: 'session-1', stateVersion: 5 })
        expect(agent.state.goal).toMatchObject({ id: 'goal-1' })
      } finally {
        agent.dispose()
      }
    })

    it('applies and forwards goal_updated events', async () => {
      const agent = await createServerAgent({ sessionId: 'session-1' })
      const events: Array<Record<string, unknown>> = []
      const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
      try {
        latestEventSource().emit('goal_updated', {
          sessionId: 'session-1',
          goal: { ...sampleGoal, status: 'running', revision: 3 },
        })
        expect(agent.state.goal).toMatchObject({ status: 'running', revision: 3 })
        expect(events.at(-1)).toMatchObject({ type: 'goal_updated' })
      } finally {
        unsubscribe()
        agent.dispose()
      }
    })

    it('picks up the goal through a /state refresh', async () => {
      const fetchMock = vi.fn(async (url: string) => {
        if (url === '/api/agents/session-1/state') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ stateVersion: 2, messages: [{ role: 'user', content: 'first' }], goal: sampleGoal }),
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
        expect(agent.state.goal).toMatchObject({ id: 'goal-1' })
      } finally {
        agent.dispose()
      }
    })

    it.each([
      ['resume', 'awaiting_confirmation', false],
      ['extend_resume', 'awaiting_confirmation', false],
      ['extend_resume', 'paused', true],
    ] as const)('adopts authoritative %s response %s without assuming execution', async (action, status, planConfirmed) => {
      const { buildGoalCardViewModel } = await import('../../src/components/chat/panel-decoration/goal-card')
      const { runGoalUiAction, getGoalUiState, clearGoalUi } = await import('../../src/lib/goal-ui')
      const initial = { ...sampleGoal, status: 'paused', planConfirmed, usage: { iterations: 99, activeDurationMs: 99_000_000 } }
      const returned = { ...initial, status, revision: initial.revision + 1,
        budget: { maxIterations: 16, maxActiveDurationMs: 3_600_000 } }
      const response = (goal: unknown) => ({ ok: true, status: 200, json: async () => ({ goal, isStreaming: false }) })
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: initial })
        const fetchMock = vi.fn()
        if (action === 'extend_resume') fetchMock.mockResolvedValueOnce(response(initial))
        fetchMock.mockResolvedValueOnce(response(returned))
        vi.stubGlobal('fetch', fetchMock)
        const pending = runGoalUiAction('session-1', initial.id, action, async () => {
          const result = await agent.updateGoal(action, undefined, { goalId: initial.id, expectedRevision: initial.revision })
          expect(result).toMatchObject({ status, planConfirmed, revision: returned.revision })
        })
        expect(getGoalUiState('session-1', initial.id).pending).toBe(true)
        expect(agent.state.goal).toMatchObject({ status: 'paused', planConfirmed })
        await pending
        expect(getGoalUiState('session-1', initial.id)).toMatchObject({ pending: false, error: null })
        expect(agent.state.goal).toMatchObject(returned)
        const model = buildGoalCardViewModel(agent.state.goal!)
        expect(model.resumable).toBe(status === 'paused' || status === 'awaiting_confirmation')
        expect(model.pausable).toBe(false)
        expect(fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST')).toHaveLength(1)
      } finally { agent.dispose(); clearGoalUi('session-1', initial.id) }
    })

    it('attaches the machine error code to the thrown goal-action HTTP failure', async () => {
      const response = (body: unknown, status: number) => ({ ok: status === 200, status, json: async () => body })
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        const fetchMock = vi.fn().mockResolvedValueOnce(response({ error: 'x', code: 'GOAL_ACTIVE' }, 409))
        vi.stubGlobal('fetch', fetchMock)
        await expect(agent.updateGoal('pause')).rejects.toMatchObject({ message: 'x', code: 'GOAL_ACTIVE' })
      } finally { agent.dispose() }
    })

    it('keeps the goal-action HTTP failure code-less when the body has no code', async () => {
      const response = (body: unknown, status: number) => ({ ok: status === 200, status, json: async () => body })
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        const fetchMock = vi.fn().mockResolvedValueOnce(response({ error: 'x' }, 409))
        vi.stubGlobal('fetch', fetchMock)
        const failure = await agent.updateGoal('pause').then(() => null, (error: unknown) => error)
        expect(failure).toBeInstanceOf(Error)
        expect((failure as Error).message).toBe('x')
        expect('code' in (failure as object)).toBe(false)
      } finally { agent.dispose() }
    })

    describe('extend_resume', () => {
      const exhausted = { ...sampleGoal, status: 'paused', usage: { iterations: 99, activeDurationMs: 99_000_000 } }
      const options = { goalId: exhausted.id, expectedRevision: exhausted.revision }
      const response = (body: unknown, status = 200) => ({ ok: status === 200, status, json: async () => body })

      it('strictly preflights GET then posts exactly three fields, never objective', async () => {
        const agent = await createServerAgent({ sessionId: 'session-1' })
        try {
          latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: exhausted })
          const fetchMock = vi.fn().mockResolvedValueOnce(response({ goal: exhausted, isStreaming: false }))
            .mockResolvedValueOnce(response({ goal: { ...exhausted, revision: exhausted.revision + 1, status: 'running' } }))
          vi.stubGlobal('fetch', fetchMock)
          await agent.updateGoal('extend_resume', 'must not send', options)
          expect(fetchMock).toHaveBeenCalledTimes(2)
          expect(fetchMock.mock.calls[0][0]).toBe('/api/agents/session-1/state')
          expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: 'no-store' })
          expect(fetchMock.mock.calls[1][0]).toBe('/api/agents/session-1/goal')
          expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ action: 'extend_resume', ...options })
          expect(agent.state.goal?.status).toBe('running')
        } finally { agent.dispose() }
      })

      it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN])('rejects unsafe revision %s before any fetch', async (expectedRevision) => {
        const agent = await createServerAgent({ sessionId: 'session-1' })
        try {
          latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: exhausted })
          const fetchMock = vi.fn()
          vi.stubGlobal('fetch', fetchMock)
          await expect(agent.updateGoal('extend_resume', undefined, { ...options, expectedRevision })).rejects.toThrow()
          expect(fetchMock).not.toHaveBeenCalled()
        } finally { agent.dispose() }
      })

      it.each([
        { goal: { ...exhausted, revision: exhausted.revision - 1 }, isStreaming: false },
        { goal: { ...exhausted, revision: exhausted.revision + 1 }, isStreaming: false },
        { goal: { ...exhausted, id: 'other' }, isStreaming: false },
        { goal: { ...exhausted, sessionId: 'other' }, isStreaming: false },
        { goal: exhausted },
        { goal: exhausted, isStreaming: true },
        { goal: { ...exhausted, status: 'running' }, isStreaming: false },
        { goal: { ...exhausted, usage: { iterations: 0, activeDurationMs: 0 } }, isStreaming: false },
      ])('refuses unsafe preflight without POST or retries: %j', async (snapshot) => {
        const agent = await createServerAgent({ sessionId: 'session-1' })
        try {
          latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: exhausted })
          const fetchMock = vi.fn().mockResolvedValue(response(snapshot))
          vi.stubGlobal('fetch', fetchMock)
          await expect(agent.updateGoal('extend_resume', undefined, options)).rejects.toThrow()
          expect(fetchMock).toHaveBeenCalledTimes(1)
        } finally { agent.dispose() }
      })

      it.each([false, true])('reconciles failed POST once without retry (network=%s)', async (network) => {
        const agent = await createServerAgent({ sessionId: 'session-1' })
        try {
          latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: exhausted })
          const fetchMock = vi.fn().mockResolvedValueOnce(response({ goal: exhausted, isStreaming: false }))
          if (network) fetchMock.mockRejectedValueOnce(new Error('offline'))
          else fetchMock.mockResolvedValueOnce(response({ error: 'conflict' }, 409))
          fetchMock.mockResolvedValueOnce(response({ goal: { ...exhausted, revision: exhausted.revision + 1 }, isStreaming: false }))
          vi.stubGlobal('fetch', fetchMock)
          await expect(agent.updateGoal('extend_resume', undefined, options)).rejects.toThrow(network ? 'offline' : 'conflict')
          expect(fetchMock).toHaveBeenCalledTimes(3)
          expect(fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST')).toHaveLength(1)
          expect(agent.state.goal?.revision).toBe(exhausted.revision + 1)
        } finally { agent.dispose() }
      })

      it.each([false, true])('fails closed on HTTP GET errors (after POST=%s)', async (afterPost) => {
        const agent = await createServerAgent({ sessionId: 'session-1' })
        try {
          latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: exhausted })
          const fetchMock = vi.fn()
          if (afterPost) fetchMock.mockResolvedValueOnce(response({ goal: exhausted, isStreaming: false }))
            .mockResolvedValueOnce(response({ error: 'conflict' }, 409))
          fetchMock.mockResolvedValue(response({}, 503))
          vi.stubGlobal('fetch', fetchMock)
          await expect(agent.updateGoal('extend_resume', undefined, options)).rejects.toThrow(afterPost ? 'goalBudgetReconcileFailed' : 'HTTP 503')
          expect(fetchMock).toHaveBeenCalledTimes(afterPost ? 3 : 1)
          expect(fetchMock.mock.calls.filter((call) => call[1]?.method === 'POST')).toHaveLength(afterPost ? 1 : 0)
        } finally { agent.dispose() }
      })

      it('cancels during preflight without dispatch even if fetch ignores abort', async () => {
        const agent = await createServerAgent({ sessionId: 'session-1' })
        try {
          latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: exhausted })
          const controller = new AbortController()
          const fetchMock = vi.fn(async () => {
            controller.abort()
            return response({ goal: exhausted, isStreaming: false })
          })
          vi.stubGlobal('fetch', fetchMock)
          await expect(agent.updateGoal('extend_resume', undefined, { ...options, signal: controller.signal })).rejects.toThrow()
          expect(fetchMock).toHaveBeenCalledTimes(1)
        } finally { agent.dispose() }
      })

      it('keeps shared pending after closing until an already dispatched POST settles', async () => {
        const { runGoalUiAction, getGoalUiState, clearGoalUi } = await import('../../src/lib/goal-ui')
        const agent = await createServerAgent({ sessionId: 'session-1' })
        try {
          latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: exhausted })
          let finish!: (value: unknown) => void
          const fetchMock = vi.fn().mockResolvedValueOnce(response({ goal: exhausted, isStreaming: false }))
            .mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
          vi.stubGlobal('fetch', fetchMock)
          const controller = new AbortController()
          const action = runGoalUiAction('session-1', exhausted.id, 'extend_resume', () => agent.updateGoal('extend_resume', undefined, { ...options, signal: controller.signal }))
          await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
          controller.abort()
          expect(getGoalUiState('session-1', exhausted.id).pending).toBe(true)
          expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(false)
          finish(response({ goal: exhausted }))
          await action
          expect(getGoalUiState('session-1', exhausted.id).pending).toBe(false)
        } finally { clearGoalUi('session-1', exhausted.id); agent.dispose() }
      })
    })

    it('posts a goal action and adopts the authoritative response', async () => {
      const fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ goal: { ...sampleGoal, status: 'paused', revision: 4 } }),
      }))
      vi.stubGlobal('fetch', fetchMock)
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        const goal = await agent.updateGoal('pause')
        expect(fetchMock).toHaveBeenCalledWith(
          '/api/agents/session-1/goal',
          expect.objectContaining({ method: 'POST', body: JSON.stringify({ action: 'pause' }) }),
        )
        expect(goal).toMatchObject({ status: 'paused', revision: 4 })
        expect(agent.state.goal).toMatchObject({ status: 'paused', revision: 4 })
      } finally {
        agent.dispose()
      }
    })

    it('sends the revised objective and surfaces HTTP failures without dropping the goal', async () => {
      const { normalizeGoalState } = await import('../../src/lib/goal')
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        agent.state.goal = normalizeGoalState(sampleGoal)

        const reviseFetch = vi.fn(async () => ({
          ok: true,
          status: 200,
          json: async () => ({ goal: { ...sampleGoal, objective: 'New scope', revision: 5 } }),
        }))
        vi.stubGlobal('fetch', reviseFetch)
        await agent.updateGoal('revise', 'New scope')
        expect(reviseFetch).toHaveBeenCalledWith(
          '/api/agents/session-1/goal',
          expect.objectContaining({ body: JSON.stringify({ action: 'revise', objective: 'New scope' }) }),
        )
        expect(agent.state.goal).toMatchObject({ objective: 'New scope', revision: 5 })

        const failingFetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: 'goal update failed' }) }))
        vi.stubGlobal('fetch', failingFetch)
        await expect(agent.updateGoal('confirm')).rejects.toThrow('goal update failed')
        // The previous authoritative goal stays on screen.
        expect(agent.state.goal).toMatchObject({ objective: 'New scope', revision: 5 })
      } finally {
        agent.dispose()
      }
    })

    it('never lets a stale HTTP action response overwrite a newer goal', async () => {
      const fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ goal: { ...sampleGoal, status: 'paused', revision: 1 } }),
      }))
      vi.stubGlobal('fetch', fetchMock)
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        latestEventSource().emit('goal_updated', {
          sessionId: 'session-1',
          goal: { ...sampleGoal, status: 'running', revision: 5 },
        })
        expect(agent.state.goal).toMatchObject({ status: 'running', revision: 5 })

        const goal = await agent.updateGoal('pause')
        expect(goal).toMatchObject({ status: 'running', revision: 5 })
        expect(agent.state.goal).toMatchObject({ status: 'running', revision: 5 })
      } finally {
        agent.dispose()
      }
    })

    it('does not let an in-flight action response overwrite a newer goal identity', async () => {
      let releaseGoal: (() => void) | null = null
      const fetchMock = vi.fn(async () => await new Promise((resolve) => {
        releaseGoal = () => resolve({
          ok: true,
          status: 200,
          json: async () => ({ goal: { ...sampleGoal, status: 'paused', revision: 9 } }),
        })
      }))
      vi.stubGlobal('fetch', fetchMock)
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        const source = latestEventSource()
        source.emit('goal_updated', { sessionId: 'session-1', goal: sampleGoal })
        const pending = agent.updateGoal('pause')
        await flushAllAsync()
        expect(releaseGoal).not.toBeNull()

        // A different goal replaces goal-1 while the request is in flight.
        source.emit('goal_updated', {
          sessionId: 'session-1',
          goal: { ...sampleGoal, id: 'goal-2', status: 'running', revision: 1 },
        })
        expect(agent.state.goal).toMatchObject({ id: 'goal-2', status: 'running' })

        releaseGoal?.()
        const goal = await pending
        // The stale goal-1 response is rejected by the goal watermark.
        expect(agent.state.goal).toMatchObject({ id: 'goal-2', status: 'running' })
        expect(goal).toMatchObject({ id: 'goal-2' })
      } finally {
        agent.dispose()
      }
    })

    it('does not let an in-flight action response resurrect a cleared goal', async () => {
      let releaseGoal: (() => void) | null = null
      const fetchMock = vi.fn(async () => await new Promise((resolve) => {
        releaseGoal = () => resolve({
          ok: true,
          status: 200,
          json: async () => ({ goal: { ...sampleGoal, status: 'cancelled', revision: 9 } }),
        })
      }))
      vi.stubGlobal('fetch', fetchMock)
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        const source = latestEventSource()
        source.emit('goal_updated', { sessionId: 'session-1', goal: sampleGoal })
        const pending = agent.updateGoal('cancel')
        await flushAllAsync()

        source.emit('goal_updated', { sessionId: 'session-1', goal: null })
        expect(agent.state.goal).toBeNull()

        releaseGoal?.()
        const goal = await pending
        expect(agent.state.goal).toBeNull()
        expect(goal).toBeNull()
      } finally {
        agent.dispose()
      }
    })

    it.each([503, 200])('reports a translated save refresh error for HTTP %s', async (status) => {
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: sampleGoal })
        vi.stubGlobal('fetch', vi.fn(async () => ({ ok: status === 200, status, json: async () => ({}) })))
        await expect(agent.refreshGoalForSave(sampleGoal.id, new AbortController().signal)).rejects.toThrow(
          status === 503 ? 'Failed to refresh goal state (HTTP 503)' : 'Cannot safely refresh the current goal state',
        )
      } finally {
        agent.dispose()
      }
    })

    it('times out a hung goal action instead of leaving the card pending forever', async () => {
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        // The request never resolves; only the bounded timeout can reject it.
        const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        }))
        vi.stubGlobal('fetch', fetchMock)
        vi.useFakeTimers()
        const pending = agent.updateGoal('accept')
        const assertion = expect(pending).rejects.toThrow('timed out')
        await vi.advanceTimersByTimeAsync(30_000)
        await assertion
        expect(fetchMock).toHaveBeenCalledWith(
          '/api/agents/session-1/goal',
          expect.objectContaining({ method: 'POST', body: JSON.stringify({ action: 'accept' }) }),
        )
      } finally {
        agent.dispose()
      }
    })

    it('does not let a late /state null clear a newer goal_updated frame', async () => {
      let releaseState: (() => void) | null = null
      const fetchMock = vi.fn(async (url: string) => {
        if (url === '/api/agents/session-1/state') {
          return await new Promise((resolve) => {
            releaseState = () => resolve({
              ok: true,
              status: 200,
              json: async () => ({ stateVersion: 2, messages: [], goal: null }),
            })
          })
        }
        return { ok: true, status: 200, json: async () => ({}) }
      })
      vi.stubGlobal('fetch', fetchMock)
      const agent = await createServerAgent({ sessionId: 'session-1', initialState: { stateVersion: 1 } })
      try {
        const pending = agent.syncState()
        await flushAllAsync()
        expect(releaseState).not.toBeNull()

        latestEventSource().emit('goal_updated', { sessionId: 'session-1', goal: sampleGoal })
        expect(agent.state.goal).toMatchObject({ id: 'goal-1' })

        releaseState?.()
        await pending
        // The snapshot's null goal is superseded; the SSE goal stays.
        expect(agent.state.goal).toMatchObject({ id: 'goal-1', revision: 2 })
      } finally {
        agent.dispose()
      }
    })

    it('prefers a goal_updated frame over a late /state snapshot but still applies its messages', async () => {
      let releaseState: (() => void) | null = null
      const fetchMock = vi.fn(async (url: string) => {
        if (url === '/api/agents/session-1/state') {
          return await new Promise((resolve) => {
            releaseState = () => resolve({
              ok: true,
              status: 200,
              json: async () => ({
                stateVersion: 2,
                messages: [
                  { role: 'user', content: 'first' },
                  { role: 'assistant', content: 'second' },
                ],
                goal: { ...sampleGoal, status: 'running', revision: 1 },
              }),
            })
          })
        }
        return { ok: true, status: 200, json: async () => ({}) }
      })
      vi.stubGlobal('fetch', fetchMock)
      const agent = await createServerAgent({ sessionId: 'session-1', initialState: { stateVersion: 1 } })
      try {
        const pending = agent.syncState()
        await flushAllAsync()
        expect(releaseState).not.toBeNull()

        latestEventSource().emit('goal_updated', {
          sessionId: 'session-1',
          goal: { ...sampleGoal, status: 'running', revision: 5 },
        })
        expect(agent.state.goal).toMatchObject({ revision: 5 })

        releaseState?.()
        await pending
        expect(agent.state.goal).toMatchObject({ status: 'running', revision: 5 })
        expect(agent.state.messages.map((message) => message.content)).toEqual(['first', 'second'])
      } finally {
        agent.dispose()
      }
    })

    it('preserves the goal when an action response omits the payload', async () => {
      const { normalizeGoalState } = await import('../../src/lib/goal')
      const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }))
      vi.stubGlobal('fetch', fetchMock)
      const agent = await createServerAgent({ sessionId: 'session-1' })
      try {
        agent.state.goal = normalizeGoalState(sampleGoal)
        const goal = await agent.updateGoal('pause')
        expect(goal).toMatchObject({ id: 'goal-1', revision: 2, status: 'awaiting_confirmation' })
        expect(agent.state.goal).toMatchObject({ id: 'goal-1', revision: 2 })
      } finally {
        agent.dispose()
      }
    })

    it('keeps an in-flight message reconcile when a goal frame arrives', async () => {
      let releaseMessages: (() => void) | null = null
      const fetchMock = vi.fn(async (url: string) => {
        if (url.startsWith('/api/agents/session-1/messages')) {
          return await new Promise((resolve) => {
            releaseMessages = () => resolve({
              ok: true,
              status: 200,
              json: async () => ({
                after: 2,
                count: 4,
                hasMore: false,
                messages: [
                  { role: 'user', content: 'third' },
                  { role: 'assistant', content: 'fourth' },
                ],
              }),
            })
          })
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
        await flushAllAsync()
        expect(releaseMessages).not.toBeNull()

        // goal_updated must NOT bump the message stateVersion; if it did, the
        // reconcile below would discard the fetched tail (lost messages).
        source.emit('goal_updated', { sessionId: 'session-1', goal: { ...sampleGoal, revision: 7 } })
        releaseMessages?.()
        await flushAllAsync()

        expect(agent.state.messages.map((message) => message.content)).toEqual(['first', 'second', 'third', 'fourth'])
        expect(agent.state.goal).toMatchObject({ revision: 7 })
      } finally {
        agent.dispose()
      }
    })

    it('exposes the authoritative session source and tracks it from state frames', async () => {
      const agent = await createServerAgent({ sessionId: 'session-1', initialState: { source: 'acp' } })
      try {
        expect(agent.sessionSource).toBe('acp')
        latestEventSource().emit('state', { sessionId: 'session-1', stateVersion: 1, source: 'acp' })
        expect(agent.sessionSource).toBe('acp')
      } finally {
        agent.dispose()
      }
    })

    it('notifies goal subscribers when a goal-only state frame changes the goal', async () => {
      const agent = await createServerAgent({ sessionId: 'session-1' })
      const events: Array<Record<string, unknown>> = []
      const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
      const goalEvents = () => events.filter((event) => event.type === 'goal_updated')
      try {
        const source = latestEventSource()
        expect(goalEvents()).toHaveLength(0)

        // Resting snapshot: the frame touches nothing but the goal, and it must
        // still be broadcast (the state path returns without forwarding).
        source.emit('state', { sessionId: 'session-1', stateVersion: 2, goal: sampleGoal })
        expect(agent.state.goal).toMatchObject({ id: 'goal-1', revision: 2 })
        expect(goalEvents()).toHaveLength(1)
        expect(goalEvents()[0]).toMatchObject({ type: 'goal_updated', goal: { id: 'goal-1', revision: 2 } })

        // Repeat snapshot and a stale revision stay silent instead of forcing a
        // no-op re-render.
        source.emit('state', { sessionId: 'session-1', stateVersion: 3, goal: { ...sampleGoal } })
        source.emit('state', { sessionId: 'session-1', stateVersion: 4, goal: { ...sampleGoal, revision: 1 } })
        expect(agent.state.goal).toMatchObject({ revision: 2 })
        expect(goalEvents()).toHaveLength(1)

        // A real transition (new revision) is broadcast again.
        source.emit('state', { sessionId: 'session-1', stateVersion: 5, goal: { ...sampleGoal, status: 'running', revision: 3 } })
        expect(goalEvents()).toHaveLength(2)
        expect(goalEvents()[1]).toMatchObject({ type: 'goal_updated', goal: { status: 'running', revision: 3 } })

        // An explicit null clears the goal and notifies subscribers.
        source.emit('state', { sessionId: 'session-1', stateVersion: 6, goal: null })
        expect(agent.state.goal).toBeNull()
        expect(goalEvents()).toHaveLength(3)
        expect(goalEvents()[2]).toMatchObject({ type: 'goal_updated', goal: null })

        // A repeated clear snapshot is a no-op.
        source.emit('state', { sessionId: 'session-1', stateVersion: 7, goal: null })
        expect(goalEvents()).toHaveLength(3)
      } finally {
        unsubscribe()
        agent.dispose()
      }
    })

    it('notifies goal subscribers for an HTTP goal action without any SSE frame', async () => {
      const fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ goal: { ...sampleGoal, status: 'paused', revision: 4 } }),
      }))
      vi.stubGlobal('fetch', fetchMock)
      const agent = await createServerAgent({ sessionId: 'session-1' })
      const events: Array<Record<string, unknown>> = []
      const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
      try {
        await agent.updateGoal('pause')
        expect(agent.state.goal).toMatchObject({ id: 'goal-1', status: 'paused', revision: 4 })
        const goalEvents = events.filter((event) => event.type === 'goal_updated')
        expect(goalEvents).toHaveLength(1)
        expect(goalEvents[0]).toMatchObject({ type: 'goal_updated', goal: { id: 'goal-1', status: 'paused', revision: 4 } })
      } finally {
        unsubscribe()
        agent.dispose()
      }
    })

    it('notifies goal subscribers when a /state refresh changes the goal', async () => {
      const fetchMock = vi.fn(async (url: string) => {
        if (url === '/api/agents/session-1/state') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ stateVersion: 2, messages: [{ role: 'user', content: 'first' }], goal: sampleGoal }),
          }
        }
        return { ok: true, status: 200, json: async () => ({}) }
      })
      vi.stubGlobal('fetch', fetchMock)
      const agent = await createServerAgent({
        sessionId: 'session-1',
        initialState: { messages: [{ role: 'user', content: 'first' }] as AgentMessage[], stateVersion: 1 },
      })
      const events: Array<Record<string, unknown>> = []
      const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
      try {
        await agent.syncState()
        const goalEvents = () => events.filter((event) => event.type === 'goal_updated')
        expect(goalEvents()).toHaveLength(1)
        expect(goalEvents()[0]).toMatchObject({ type: 'goal_updated', goal: { id: 'goal-1', revision: 2 } })

        // Refreshing the identical snapshot stays silent.
        await agent.syncState()
        expect(goalEvents()).toHaveLength(1)
      } finally {
        unsubscribe()
        agent.dispose()
      }
    })

    it('does not notify goal subscribers for a superseded HTTP goal response', async () => {
      let releaseGoal: (() => void) | null = null
      const fetchMock = vi.fn(async () => await new Promise((resolve) => {
        releaseGoal = () => resolve({
          ok: true,
          status: 200,
          json: async () => ({ goal: { ...sampleGoal, status: 'paused', revision: 9 } }),
        })
      }))
      vi.stubGlobal('fetch', fetchMock)
      const agent = await createServerAgent({ sessionId: 'session-1' })
      const events: Array<Record<string, unknown>> = []
      const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
      try {
        const source = latestEventSource()
        source.emit('goal_updated', { sessionId: 'session-1', goal: sampleGoal })
        const pending = agent.updateGoal('pause')
        await flushAllAsync()
        expect(releaseGoal).not.toBeNull()

        // A different goal replaces goal-1 while the action response is in flight.
        source.emit('goal_updated', {
          sessionId: 'session-1',
          goal: { ...sampleGoal, id: 'goal-2', status: 'running', revision: 1 },
        })
        releaseGoal?.()
        const goal = await pending
        expect(goal).toMatchObject({ id: 'goal-2' })

        // Only the two genuine SSE frames were broadcast: the superseded HTTP
        // response must not re-render the card with a stale goal.
        const goalEvents = events.filter((event) => event.type === 'goal_updated')
        expect(goalEvents).toHaveLength(2)
        expect(goalEvents.at(-1)).toMatchObject({ type: 'goal_updated', goal: { id: 'goal-2' } })
      } finally {
        unsubscribe()
        agent.dispose()
      }
    })

    it('keeps an in-flight message reconcile when a state frame changes the goal', async () => {
      let releaseMessages: (() => void) | null = null
      const fetchMock = vi.fn(async (url: string) => {
        if (url.startsWith('/api/agents/session-1/messages')) {
          return await new Promise((resolve) => {
            releaseMessages = () => resolve({
              ok: true,
              status: 200,
              json: async () => ({
                after: 2,
                count: 4,
                hasMore: false,
                messages: [
                  { role: 'user', content: 'third' },
                  { role: 'assistant', content: 'fourth' },
                ],
              }),
            })
          })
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
      const events: Array<Record<string, unknown>> = []
      const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
      try {
        const source = latestEventSource()
        source.emit('state', { sessionId: 'session-1', stateVersion: 2, messagesSummary: { count: 4 } })
        await flushAllAsync()
        expect(releaseMessages).not.toBeNull()

        // The goal-only frame is broadcast WITHOUT bumping the message version;
        // if it did, the fetched tail below would be discarded (lost messages).
        source.emit('state', { sessionId: 'session-1', stateVersion: 3, goal: sampleGoal })
        expect(events.filter((event) => event.type === 'goal_updated')).toHaveLength(1)

        releaseMessages?.()
        await flushAllAsync()

        expect(agent.state.messages.map((message) => message.content)).toEqual(['first', 'second', 'third', 'fourth'])
        expect(agent.state.goal).toMatchObject({ id: 'goal-1', revision: 2 })
      } finally {
        unsubscribe()
        agent.dispose()
      }
    })

    it('adopts a newer same-goal revision even when SSE already made the messages newest', async () => {
      const { normalizeGoalState } = await import('../../src/lib/goal')
      const stateSnapshot = deferred<Record<string, unknown>>()
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => stateSnapshot.promise,
      })
      vi.stubGlobal('fetch', fetchMock)
      const agent = await createServerAgent({
        sessionId: 'session-1',
        initialState: {
          messages: [{ role: 'user', content: 'cached' }] as AgentMessage[],
          stateVersion: 1,
          goal: normalizeGoalState({ ...sampleGoal, status: 'running', revision: 2 }),
        },
      })
      const events: Array<Record<string, unknown>> = []
      const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
      try {
        const pending = agent.syncState()
        await flushAllAsync()

        // SSE wins the race: the client keeps the frame's messages and the
        // server version watermark moves past the in-flight snapshot.
        latestEventSource().emit('state', {
          sessionId: 'session-1',
          stateVersion: 5,
          messages: [
            { role: 'user', content: 'cached' },
            { role: 'assistant', content: 'sse-newest' },
          ],
        })
        expect(agent.state.messages.map((message) => message.content)).toEqual(['cached', 'sse-newest'])

        // The snapshot resolves behind that version with a paused goal at
        // revision+1. The message list must stay SSE-newest, but the goal change
        // must not be dropped by the version regression guard.
        stateSnapshot.resolve({
          stateVersion: 2,
          messages: [
            { role: 'user', content: 'cached' },
            { role: 'assistant', content: 'stale' },
          ],
          goal: { ...sampleGoal, status: 'paused', revision: 3 },
        })
        await pending

        expect(agent.state.messages.map((message) => message.content)).toEqual(['cached', 'sse-newest'])
        expect(agent.state.goal).toMatchObject({ id: 'goal-1', status: 'paused', revision: 3 })
        expect(events.filter((event) => event.type === 'goal_updated')).toHaveLength(1)
      } finally {
        unsubscribe()
        agent.dispose()
      }
    })

    it('adopts a newer same-goal revision when a local message change supersedes the snapshot', async () => {
      const { normalizeGoalState } = await import('../../src/lib/goal')
      const stateSnapshot = deferred<Record<string, unknown>>()
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => stateSnapshot.promise,
      })
      vi.stubGlobal('fetch', fetchMock)
      const agent = await createServerAgent({
        sessionId: 'session-1',
        initialState: {
          messages: [] as AgentMessage[],
          stateVersion: 1,
          goal: normalizeGoalState({ ...sampleGoal, status: 'running', revision: 2 }),
        },
      })
      const events: Array<Record<string, unknown>> = []
      const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
      try {
        const pending = agent.syncState()
        await flushAllAsync()

        // The frame advances BOTH the local message version and the server
        // watermark to 5, so the snapshot below is not a server-version
        // regression — it loses the race on the local message guard instead.
        latestEventSource().emit('state', {
          sessionId: 'session-1',
          stateVersion: 5,
          messages: [{ role: 'user', content: 'sse-newest' }],
        })
        expect(agent.state.messages.map((message) => message.content)).toEqual(['sse-newest'])

        stateSnapshot.resolve({
          stateVersion: 5,
          messages: [{ role: 'user', content: 'stale' }],
          goal: { ...sampleGoal, status: 'paused', revision: 3 },
        })
        await pending

        expect(agent.state.messages.map((message) => message.content)).toEqual(['sse-newest'])
        expect(agent.state.goal).toMatchObject({ id: 'goal-1', status: 'paused', revision: 3 })
        expect(events.filter((event) => event.type === 'goal_updated')).toHaveLength(1)
      } finally {
        unsubscribe()
        agent.dispose()
      }
    })

    it('keeps an older revision, a cross-id goal and an explicit null behind the version guard', async () => {
      const { normalizeGoalState } = await import('../../src/lib/goal')
      const blocked: Array<{ label: string; goal: unknown }> = [
        { label: 'an older revision', goal: { ...sampleGoal, status: 'paused', revision: 1 } },
        { label: 'a cross-id goal', goal: { ...sampleGoal, id: 'goal-2', revision: 9 } },
        { label: 'an explicit null clear', goal: null },
      ]
      for (const { label, goal } of blocked) {
        const stateSnapshot = deferred<Record<string, unknown>>()
        const fetchMock = vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: () => stateSnapshot.promise,
        })
        vi.stubGlobal('fetch', fetchMock)
        const agent = await createServerAgent({
          sessionId: 'session-1',
          initialState: {
            messages: [{ role: 'user', content: 'cached' }] as AgentMessage[],
            stateVersion: 1,
            goal: normalizeGoalState({ ...sampleGoal, status: 'running', revision: 2 }),
          },
        })
        const events: Array<Record<string, unknown>> = []
        const unsubscribe = agent.subscribe((event) => events.push(event as Record<string, unknown>))
        try {
          const pending = agent.syncState()
          await flushAllAsync()
          latestEventSource().emit('state', {
            sessionId: 'session-1',
            stateVersion: 5,
            messages: [
              { role: 'user', content: 'cached' },
              { role: 'assistant', content: 'sse-newest' },
            ],
          })
          stateSnapshot.resolve({
            stateVersion: 2,
            messages: [{ role: 'user', content: 'stale' }],
            goal,
          })
          await pending

          expect(agent.state.goal, label).toMatchObject({ id: 'goal-1', status: 'running', revision: 2 })
          expect(events.filter((event) => event.type === 'goal_updated'), label).toHaveLength(0)
        } finally {
          unsubscribe()
          agent.dispose()
        }
      }
    })

    it('rejects a deferred snapshot whose goal was superseded by a goal frame mid-flight', async () => {
      const { normalizeGoalState } = await import('../../src/lib/goal')
      const stateSnapshot = deferred<Record<string, unknown>>()
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => stateSnapshot.promise,
      })
      vi.stubGlobal('fetch', fetchMock)
      const agent = await createServerAgent({
        sessionId: 'session-1',
        initialState: {
          messages: [{ role: 'user', content: 'cached' }] as AgentMessage[],
          stateVersion: 1,
          goal: normalizeGoalState({ ...sampleGoal, status: 'running', revision: 2 }),
        },
      })
      try {
        const pending = agent.syncState()
        await flushAllAsync()

        latestEventSource().emit('state', {
          sessionId: 'session-1',
          stateVersion: 5,
          messages: [
            { role: 'user', content: 'cached' },
            { role: 'assistant', content: 'sse-newest' },
          ],
        })
        // A goal frame lands during the gap and advances the goal watermark.
        latestEventSource().emit('goal_updated', {
          sessionId: 'session-1',
          goal: { ...sampleGoal, status: 'running', revision: 5 },
        })
        expect(agent.state.goal).toMatchObject({ id: 'goal-1', revision: 5 })

        // The snapshot's same-goal revision 6 looks newer than the local goal,
        // but the goal watermark moved during the gap, so the capture rejects it.
        stateSnapshot.resolve({
          stateVersion: 2,
          messages: [{ role: 'user', content: 'stale' }],
          goal: { ...sampleGoal, status: 'paused', revision: 6 },
        })
        await pending

        expect(agent.state.goal).toMatchObject({ id: 'goal-1', status: 'running', revision: 5 })
      } finally {
        agent.dispose()
      }
    })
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

  describe('SSE reconnect connection state', () => {
  it('counts attempts with backoff and notifies reconnecting progress', async () => {
    vi.useFakeTimers()
    const statuses: Array<Record<string, unknown>> = []
    const { subscribeSseConnectionState } = await import('../../src/lib/server-agent')
    const agent = await createServerAgent({ sessionId: 'sse-reconnect-1' })
    const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

    try {
      const first = latestEventSource()
      first.onerror?.(new Event('error'))
      expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1, maxAttempts: 10 })
      expect((statuses.at(-1)!.nextRetryAt as number) - Date.now()).toBeLessThanOrEqual(1000)

      vi.advanceTimersByTime(1000)
      const second = latestEventSource()
      expect(second).not.toBe(first)
      second.onerror?.(new Event('error'))
      expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 2, maxAttempts: 10 })
      expect((statuses.at(-1)!.nextRetryAt as number) - Date.now()).toBeLessThanOrEqual(2000)
    } finally {
      unsubscribe()
      agent.dispose()
      vi.useRealTimers()
    }
  })

  it('stops auto-reconnecting with a failed status after the attempt cap', async () => {
    vi.useFakeTimers()
    const statuses: Array<Record<string, unknown>> = []
    const { subscribeSseConnectionState, MAX_SSE_RECONNECT_ATTEMPTS } = await import('../../src/lib/server-agent')
    const agent = await createServerAgent({ sessionId: 'sse-reconnect-2' })
    const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

    try {
      const instanceCount = () => MockEventSource.instances.length
      // Backoff ladder: 1s, 2s, 4s, 8s, 16s, 30s… — advance by each delay before the next error.
      let delay = 1000
      for (let attempt = 1; attempt <= MAX_SSE_RECONNECT_ATTEMPTS; attempt++) {
        latestEventSource().onerror?.(new Event('error'))
        expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt })
        vi.advanceTimersByTime(delay)
        delay = Math.min(delay * 2, 30000)
      }
      const instancesAtCap = instanceCount()
      latestEventSource().onerror?.(new Event('error'))
      expect(statuses.at(-1)).toEqual({ status: 'failed', maxAttempts: MAX_SSE_RECONNECT_ATTEMPTS })

      vi.advanceTimersByTime(60000)
      expect(instanceCount()).toBe(instancesAtCap)
    } finally {
      unsubscribe()
      agent.dispose()
      vi.useRealTimers()
    }
  })

  it('reports a recovered connection on open and resets the attempt counter', async () => {
    vi.useFakeTimers()
    const statuses: Array<Record<string, unknown>> = []
    const { subscribeSseConnectionState } = await import('../../src/lib/server-agent')
    const agent = await createServerAgent({ sessionId: 'sse-reconnect-3' })
    const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

    try {
      latestEventSource().onerror?.(new Event('error'))
      expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1 })

      vi.advanceTimersByTime(1000)
      latestEventSource().onopen?.(new Event('open'))
      expect(statuses.at(-1)).toEqual({ status: 'connected', recovered: true })

      latestEventSource().onerror?.(new Event('error'))
      expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1 })
    } finally {
      unsubscribe()
      agent.dispose()
      vi.useRealTimers()
    }
  })

  it('retries immediately from the failed state via requestSseReconnectNow', async () => {
    vi.useFakeTimers()
    const statuses: Array<Record<string, unknown>> = []
    const { subscribeSseConnectionState, requestSseReconnectNow } = await import('../../src/lib/server-agent')
    const agent = await createServerAgent({ sessionId: 'sse-reconnect-4' })
    const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

    try {
      let delay = 1000
      for (let i = 0; i <= 10; i++) {
        latestEventSource().onerror?.(new Event('error'))
        if (i < 10) {
          vi.advanceTimersByTime(delay)
          delay = Math.min(delay * 2, 30000)
        }
      }
      expect(statuses.at(-1)).toMatchObject({ status: 'failed' })

      const instancesBeforeRetry = MockEventSource.instances.length
      requestSseReconnectNow()
      expect(MockEventSource.instances.length).toBe(instancesBeforeRetry + 1)
      const reopened = latestEventSource()

      reopened.onerror?.(new Event('error'))
      expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1 })
    } finally {
      unsubscribe()
      agent.dispose()
      vi.useRealTimers()
    }
  })

  // --- 重连期间 /api/health 后台探测（unreachable 持续重试 + bootId 重启检测） ---

  /** 冲刷微任务队列，让 fire-and-forget 的 health 探测链路（fetch → json → then）落定。 */
  async function settleHealthProbe() {
    for (let i = 0; i < 10; i++) await Promise.resolve()
  }

  /** /api/health 可控 fetch mock；其余 URL 一律 200 空对象，避免误伤其它调用。 */
  function stubHealthFetch(health: () => { ok: boolean; status: number; json: () => unknown }) {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/api/health')) return health()
      return { ok: true, status: 200, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('keeps retrying past the cap with an unreachable flag when the health probe fails', async () => {
    vi.useFakeTimers()
    const statuses: Array<Record<string, unknown>> = []
    const { subscribeSseConnectionState, MAX_SSE_RECONNECT_ATTEMPTS } = await import('../../src/lib/server-agent')
    stubHealthFetch(() => ({ ok: false, status: 503, json: async () => ({}) }))
    const agent = await createServerAgent({ sessionId: 'sse-health-unreachable-1' })
    const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

    try {
      // 探测结果落地：仍处重连中 → 广播带 unreachable:true。
      latestEventSource().onerror?.(new Event('error'))
      await settleHealthProbe()
      expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1, unreachable: true })

      // 走完退避梯子并超出 10 次上限：不可达时仍不进 failed、持续自动重连。
      let delay = 1000
      for (let attempt = 2; attempt <= MAX_SSE_RECONNECT_ATTEMPTS + 1; attempt++) {
        vi.advanceTimersByTime(delay)
        delay = Math.min(delay * 2, 30000)
        latestEventSource().onerror?.(new Event('error'))
        await settleHealthProbe()
        expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt, unreachable: true })
      }
      expect(statuses.some((status) => status.status === 'failed')).toBe(false)

      const instancesAtCap = MockEventSource.instances.length
      vi.advanceTimersByTime(30000)
      expect(MockEventSource.instances.length).toBe(instancesAtCap + 1)
    } finally {
      unsubscribe()
      agent.dispose()
      vi.useRealTimers()
    }
  })

  it('still stops at the failed cap when the backend health check stays reachable', async () => {
    vi.useFakeTimers()
    const statuses: Array<Record<string, unknown>> = []
    const { subscribeSseConnectionState, MAX_SSE_RECONNECT_ATTEMPTS } = await import('../../src/lib/server-agent')
    stubHealthFetch(() => ({ ok: true, status: 200, json: async () => ({ ok: true, bootId: 'boot-green' }) }))
    const agent = await createServerAgent({ sessionId: 'sse-health-reachable-1' })
    const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

    try {
      let delay = 1000
      for (let attempt = 1; attempt <= MAX_SSE_RECONNECT_ATTEMPTS; attempt++) {
        latestEventSource().onerror?.(new Event('error'))
        await settleHealthProbe()
        vi.advanceTimersByTime(delay)
        delay = Math.min(delay * 2, 30000)
      }
      latestEventSource().onerror?.(new Event('error'))
      expect(statuses.at(-1)).toEqual({ status: 'failed', maxAttempts: MAX_SSE_RECONNECT_ATTEMPTS })
      // health 可达时所有 reconnecting 广播都不携带 unreachable 字段。
      for (const status of statuses) {
        if (status.status === 'reconnecting') expect(status.unreachable).toBeUndefined()
      }
    } finally {
      unsubscribe()
      agent.dispose()
      vi.useRealTimers()
    }
  })

  it('notifies restarted on recovery when the server bootId changed', async () => {
    vi.useFakeTimers()
    const statuses: Array<Record<string, unknown>> = []
    const { subscribeSseConnectionState } = await import('../../src/lib/server-agent')
    let bootId = 'boot-1'
    stubHealthFetch(() => ({ ok: true, status: 200, json: async () => ({ ok: true, bootId }) }))
    const agent = await createServerAgent({ sessionId: 'sse-health-bootid-1' })
    const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

    try {
      // 首次连接：仅记录 bootId 基线，不广播。
      latestEventSource().onopen?.(new Event('open'))
      await settleHealthProbe()
      expect(statuses).toHaveLength(0)

      latestEventSource().onerror?.(new Event('error'))
      await settleHealthProbe()
      expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1 })

      vi.advanceTimersByTime(1000)
      bootId = 'boot-2'
      latestEventSource().onopen?.(new Event('open'))
      expect(statuses.at(-1)).toEqual({ status: 'connected', recovered: true })
      await settleHealthProbe()
      // 基线 boot-1 ≠ 新 boot-2 → 补播一次 restarted。
      expect(statuses.at(-1)).toEqual({ status: 'connected', recovered: true, restarted: true })
    } finally {
      unsubscribe()
      agent.dispose()
      vi.useRealTimers()
    }
  })

  it('does not flag restarted when the bootId is unchanged on recovery', async () => {
    vi.useFakeTimers()
    const statuses: Array<Record<string, unknown>> = []
    const { subscribeSseConnectionState } = await import('../../src/lib/server-agent')
    stubHealthFetch(() => ({ ok: true, status: 200, json: async () => ({ ok: true, bootId: 'boot-same' }) }))
    const agent = await createServerAgent({ sessionId: 'sse-health-bootid-2' })
    const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

    try {
      latestEventSource().onopen?.(new Event('open'))
      await settleHealthProbe()

      latestEventSource().onerror?.(new Event('error'))
      await settleHealthProbe()
      vi.advanceTimersByTime(1000)
      latestEventSource().onopen?.(new Event('open'))
      await settleHealthProbe()

      expect(statuses.at(-1)).toEqual({ status: 'connected', recovered: true })
      expect(statuses.some((status) => status.restarted === true)).toBe(false)
    } finally {
      unsubscribe()
      agent.dispose()
      vi.useRealTimers()
    }
  })

  it('stamps unreachableSince once per outage and clears it on recovery', async () => {
    vi.useFakeTimers()
    const statuses: Array<Record<string, unknown>> = []
    const { subscribeSseConnectionState } = await import('../../src/lib/server-agent')
    let reachable = false
    stubHealthFetch(() => ({ ok: reachable, status: reachable ? 200 : 503, json: async () => (reachable ? { ok: true, bootId: 'boot-since' } : {}) }))
    const agent = await createServerAgent({ sessionId: 'sse-health-since-1' })
    const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

    try {
      const startedAt = Date.now()
      latestEventSource().onerror?.(new Event('error'))
      await settleHealthProbe()
      // 不可达广播携带窗口起始时间戳（false→true 沿记录一次）。
      const since = statuses.at(-1)!.unreachableSince
      expect(since).toBeTypeOf('number')
      expect(since as number).toBeGreaterThanOrEqual(startedAt)
      expect(since as number).toBeLessThanOrEqual(Date.now())

      vi.advanceTimersByTime(1000)
      latestEventSource().onerror?.(new Event('error'))
      await settleHealthProbe()
      // 同一轮不可达期间时间戳保持不变（后续重试广播复用）。
      expect(statuses.at(-1)!.unreachableSince).toBe(since)

      // 恢复：onopen 广播 connected 并清除不可达窗口。
      reachable = true
      vi.advanceTimersByTime(2000)
      latestEventSource().onopen?.(new Event('open'))
      expect(statuses.at(-1)).toEqual({ status: 'connected', recovered: true })
      await settleHealthProbe()

      // 再次断连且 health 可达：reconnecting 广播不再携带 unreachable/unreachableSince。
      latestEventSource().onerror?.(new Event('error'))
      await settleHealthProbe()
      expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1 })
      expect(statuses.at(-1)!.unreachable).toBeUndefined()
      expect(statuses.at(-1)!.unreachableSince).toBeUndefined()
    } finally {
      unsubscribe()
      agent.dispose()
      vi.useRealTimers()
    }
  })

  it('treats health probe fetch failures and timeouts as unreachable', async () => {
    vi.useFakeTimers()
    const statuses: Array<Record<string, unknown>> = []
    const { subscribeSseConnectionState } = await import('../../src/lib/server-agent')
    const agent = await createServerAgent({ sessionId: 'sse-health-error-1' })
    const unsubscribe = subscribeSseConnectionState((status) => statuses.push(status as Record<string, unknown>))

    try {
      // fetch 直接抛错 → reachable:false。
      vi.stubGlobal('fetch', vi.fn(async () => {
        throw new TypeError('fetch failed')
      }))
      latestEventSource().onerror?.(new Event('error'))
      await settleHealthProbe()
      expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 1, unreachable: true })

      // fetch 挂起直到 abort 超时（SSE_HEALTH_PROBE_TIMEOUT_MS=5000）→ reachable:false。
      vi.advanceTimersByTime(1000)
      vi.stubGlobal('fetch', vi.fn((_input: unknown, init?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        })))
      latestEventSource().onerror?.(new Event('error'))
      vi.advanceTimersByTime(5000)
      await settleHealthProbe()
      expect(statuses.at(-1)).toMatchObject({ status: 'reconnecting', attempt: 2, unreachable: true })
    } finally {
      unsubscribe()
      agent.dispose()
      vi.useRealTimers()
    }
  })
})
})
