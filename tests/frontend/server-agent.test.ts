import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { describe, expect, it, vi } from 'vitest'
import {
  createServerAgent,
  i18nState,
  latestEventSource,
  setupServerAgentTestLifecycle,
} from './helpers/server-agent-test-helpers'

describe('ServerAgent', () => {
  setupServerAgentTestLifecycle()

  it('reuses a handed-off optimistic message instead of appending it twice', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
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
      latestEventSource().emit('message_update', {
        sessionId: 'session-1',
        message: { role: 'assistant', content: [{ type: 'text', text: 'stale partial' }] },
      })
      expect(agent.state.streamingMessage).toMatchObject({ role: 'assistant' })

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

      await expect(agent.retryFailedPrompt(agent.state.messages.at(-1) as AgentMessage)).resolves.toBe('sent')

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

  it('retryFailedPrompt returns not-applicable for error entries without a stash', async () => {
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
      } as AgentMessage)).resolves.toBe('not-applicable')
    } finally {
      agent.dispose()
    }
  })

  it('retryFailedPrompt returns failed when resending a stashed prompt fails again', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: 'server unavailable' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const agent = await createServerAgent({
      sessionId: 'session-retry-fails-again',
      initialState: {
        model: { api: 'openai-completions', provider: 'mock', id: 'mock-model' },
        messages: [
          { role: 'user', content: 'old question', timestamp: 1 },
          { role: 'assistant', content: [{ type: 'text', text: 'old answer' }], timestamp: 2 },
        ] as AgentMessage[],
      },
    })
    try {
      await agent.prompt('new question')
      const firstError = agent.state.messages.at(-1) as AgentMessage
      expect(firstError).toMatchObject({ stopReason: 'error', errorMessage: 'server unavailable' })

      await expect(agent.retryFailedPrompt(firstError)).resolves.toBe('failed')
      expect(agent.state.messages.at(-1)).toMatchObject({
        stopReason: 'error',
        errorMessage: 'server unavailable',
        quickforgeFailedPrompt: expect.objectContaining({ role: 'user', content: 'new question' }),
      })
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

      await expect(agent.retryFailedPrompt(errorEntry)).resolves.toBe('failed')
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
})
