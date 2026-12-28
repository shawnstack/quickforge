import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { applyAppLanguageFromSnapshot } from '../../src/lib/i18n'
import { ChatSurface, isSnapshotRefreshEvent, readAgentSnapshot } from '../../src/components/chat/surface/ChatSurface'
import type { Agent, AgentMessage, AssistantMessage as AssistantMessageType } from '../../src/components/chat/surface/ChatTypes'

beforeEach(() => applyAppLanguageFromSnapshot('en'))

function assistantMessage(): AssistantMessageType {
  return {
    role: 'assistant',
    content: [{ type: 'text', text: 'assistant reply body' }],
    api: 'anthropic-messages',
    provider: 'anthropic',
    model: 'claude-test',
    usage: {
      input: 10,
      output: 20,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 30,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.01 },
    },
    stopReason: 'stop',
    timestamp: 1,
  }
}

function fakeAgent(messages: AgentMessage[], overrides: Record<string, unknown> = {}): Agent {
  return {
    state: {
      systemPrompt: '',
      model: { id: 'claude-test', provider: 'anthropic', reasoning: false },
      thinkingLevel: 'off',
      tools: [],
      messages,
      isStreaming: false,
      pendingToolCalls: new Set<string>(),
    },
    subscribe: vi.fn(() => () => {}),
    abort: vi.fn(),
    prompt: vi.fn(async () => {}),
    ...overrides,
  } as unknown as Agent
}

describe('chat surface snapshot', () => {
  it('copies the mutable agent state into an immutable snapshot', () => {
    const messages: AgentMessage[] = [{ role: 'user', content: 'hi', timestamp: 1 }]
    const agent = fakeAgent(messages)

    const snapshot = readAgentSnapshot(agent)

    expect(snapshot.messages).toEqual(messages)
    expect(snapshot.messages).not.toBe(agent.state.messages)
    expect(snapshot.isStreaming).toBe(false)
    expect(snapshot.model?.id).toBe('claude-test')
    expect(snapshot.thinkingLevel).toBe('off')
    expect(snapshot.pendingToolCalls.size).toBe(0)
  })

  it('captures the streaming assistant message and pending tool calls', () => {
    const streaming = assistantMessage()
    const agent = fakeAgent([], {
      state: {
        systemPrompt: '',
        model: { id: 'm', provider: 'anthropic' },
        thinkingLevel: 'off',
        tools: [],
        messages: [],
        isStreaming: true,
        pendingToolCalls: new Set(['call-1']),
        streamingMessage: streaming,
      },
    })

    const snapshot = readAgentSnapshot(agent as Agent)

    expect(snapshot.isStreaming).toBe(true)
    expect(snapshot.streamingMessage).toEqual(streaming)
    expect(snapshot.pendingToolCalls.has('call-1')).toBe(true)
  })
})

describe('chat surface snapshot identity reuse (R1 F1a)', () => {
  it('reuses the previous array/Set identities when nothing observably changed', () => {
    const messages: AgentMessage[] = [{ role: 'user', content: 'hi', timestamp: 1 }]
    const agent = fakeAgent(messages, {
      state: {
        systemPrompt: '',
        model: { id: 'm', provider: 'anthropic' },
        thinkingLevel: 'off',
        tools: [],
        messages,
        isStreaming: false,
        pendingToolCalls: new Set(['call-1']),
      },
    })

    const first = readAgentSnapshot(agent as Agent)
    const second = readAgentSnapshot(agent as Agent, first)

    expect(second.messages).toBe(first.messages)
    expect(second.tools).toBe(first.tools)
    expect(second.pendingToolCalls).toBe(first.pendingToolCalls)
    expect(second).toBe(first)
  })

  it('reuses the previous messages identity for a fresh container with the same element references', () => {
    const agent = fakeAgent([{ role: 'user', content: 'hi', timestamp: 1 }])
    const first = readAgentSnapshot(agent)
    agent.state.messages = [...agent.state.messages]

    const second = readAgentSnapshot(agent, first)

    expect(second.messages).toBe(first.messages)
  })

  it('publishes a new messages identity when an element reference or the length changes', () => {
    const agent = fakeAgent([{ role: 'user', content: 'hi', timestamp: 1 }])
    const first = readAgentSnapshot(agent)

    agent.state.messages = [...agent.state.messages, { role: 'user', content: 'again', timestamp: 2 }]
    const second = readAgentSnapshot(agent, first)
    expect(second.messages).not.toBe(first.messages)
    expect(second.messages).toHaveLength(2)

    agent.state.messages = [...agent.state.messages.slice(0, 1), { role: 'user', content: 'edited', timestamp: 1 }]
    const third = readAgentSnapshot(agent, second)
    expect(third.messages).not.toBe(second.messages)
  })

  it('keeps copying the streaming partial body so the streaming container re-renders per event', () => {
    const streaming = assistantMessage()
    const agent = fakeAgent([], {
      state: {
        systemPrompt: '',
        model: { id: 'm', provider: 'anthropic' },
        thinkingLevel: 'off',
        tools: [],
        messages: [],
        isStreaming: true,
        pendingToolCalls: new Set<string>(),
        streamingMessage: streaming,
      },
    })

    const first = readAgentSnapshot(agent as Agent)
    const second = readAgentSnapshot(agent as Agent, first)

    expect(second.streamingMessage).not.toBe(first.streamingMessage)
    expect(second.streamingMessage).toEqual(streaming)
    expect(second).not.toBe(first)
  })
})

describe('chat surface snapshot refresh events', () => {
  it('refreshes for streaming lifecycle events', () => {
    for (const type of ['message_start', 'message_update', 'message_end', 'turn_start', 'turn_end', 'agent_start', 'agent_end']) {
      expect(isSnapshotRefreshEvent(type)).toBe(true)
    }
  })

  it('refreshes on messages_replaced (rollback/clear/compaction) and message_metadata_updated', () => {
    expect(isSnapshotRefreshEvent('messages_replaced')).toBe(true)
    expect(isSnapshotRefreshEvent('message_metadata_updated')).toBe(true)
  })

  it('refreshes on tool_execution frames so tool cards appear while running', () => {
    for (const type of ['tool_execution_start', 'tool_execution_update', 'tool_execution_end', 'background_commands']) {
      expect(isSnapshotRefreshEvent(type)).toBe(true)
    }
  })

  it('refreshes on goal updates so the goal strip re-renders', () => {
    expect(isSnapshotRefreshEvent('goal_updated')).toBe(true)
    expect(isSnapshotRefreshEvent('auto_compact_completed')).toBe(true)
  })

  it('ignores events that never change the rendered snapshot', () => {
    for (const type of ['title_updated', 'error', 'session_forked', 'unknown_event']) {
      expect(isSnapshotRefreshEvent(type)).toBe(false)
    }
  })
})

describe('chat surface rendering', () => {
  it('renders an empty state without an agent', () => {
    const markup = renderToStaticMarkup(createElement(ChatSurface, {}))

    expect(markup).toContain('No session set')

    applyAppLanguageFromSnapshot('zh')
    expect(renderToStaticMarkup(createElement(ChatSurface, {}))).toContain('未设置会话')
  })

  it('renders messages, composer and assistant usage line for an agent session', () => {
    const messages: AgentMessage[] = [
      { role: 'user', content: 'user asks something', timestamp: 1 },
      assistantMessage(),
    ]
    const agent = fakeAgent(messages)

    const markup = renderToStaticMarkup(createElement(ChatSurface, { agent }))

    expect(markup).toContain('qf-chat-panel')
    expect(markup).toContain('qf-message-list')
    expect(markup).toContain('data-window-start="0"')
    expect(markup).toContain('user asks something')
    expect(markup).toContain('assistant reply body')
    expect(markup).toContain('qf-message-editor')
    expect(markup).toContain('claude-test')
    expect(markup).toContain('↑10 ↓20')
    expect(markup).toContain('qf-usage-spacer h-5')
  })

  it('renders the streaming container with the pulsing cursor while streaming', () => {
    const agent = fakeAgent([{ role: 'user', content: 'go', timestamp: 1 }], {
      state: {
        systemPrompt: '',
        model: { id: 'm', provider: 'anthropic' },
        thinkingLevel: 'off',
        tools: [],
        messages: [{ role: 'user', content: 'go', timestamp: 1 }],
        isStreaming: true,
        streamingMessage: assistantMessage(),
        pendingToolCalls: new Set<string>(),
      },
    })

    const markup = renderToStaticMarkup(createElement(ChatSurface, { agent: agent as Agent }))

    expect(markup).toContain('qf-streaming-message')
    expect(markup).toContain('animate-pulse')
    expect(markup).not.toContain('↑10')
  })

  it('renders the streaming assistant as the message list last row, ahead of the cursor container', () => {
    const streaming: AssistantMessageType = {
      ...assistantMessage(),
      timestamp: 42,
      content: [{ type: 'thinking', thinking: 'weighing options' }, { type: 'text', text: 'in flight' }],
    }
    const agent = fakeAgent([{ role: 'user', content: 'go', timestamp: 1 }], {
      state: {
        systemPrompt: '',
        model: { id: 'm', provider: 'anthropic' },
        thinkingLevel: 'off',
        tools: [],
        messages: [{ role: 'user', content: 'go', timestamp: 1 }],
        isStreaming: true,
        streamingMessage: streaming,
        pendingToolCalls: new Set<string>(),
      },
    })

    const markup = renderToStaticMarkup(createElement(ChatSurface, { agent: agent as Agent }))

    const listIndex = markup.indexOf('qf-message-list')
    const streamingRowIndex = markup.indexOf('qf-assistant-message')
    const cursorIndex = markup.indexOf('qf-streaming-message')
    expect(listIndex).toBeGreaterThanOrEqual(0)
    expect(streamingRowIndex).toBeGreaterThan(listIndex)
    expect(streamingRowIndex).toBeLessThan(cursorIndex)
    expect(markup).toContain('qf-thinking-block')
    expect(markup).toContain('in flight')
    expect(markup).toContain('animate-pulse')
  })

  it('renders streaming text but no pending tool cards in the streaming container', () => {
    const streaming: AssistantMessageType = {
      ...assistantMessage(),
      content: [
        { type: 'text', text: 'delegating to the subagent' },
        { type: 'toolCall', id: 'run-subagent-1', name: 'run_subagent', arguments: { task: 'explore' } },
      ],
    }
    const agent = fakeAgent([{ role: 'user', content: 'go', timestamp: 1 }], {
      state: {
        systemPrompt: '',
        model: { id: 'm', provider: 'anthropic' },
        thinkingLevel: 'off',
        tools: [],
        messages: [{ role: 'user', content: 'go', timestamp: 1 }],
        isStreaming: true,
        streamingMessage: streaming,
        pendingToolCalls: new Set(['run-subagent-1']),
      },
    })

    const markup = renderToStaticMarkup(createElement(ChatSurface, { agent: agent as Agent }))

    expect(markup).toContain('qf-streaming-message')
    expect(markup).toContain('delegating to the subagent')
    expect(markup).not.toContain('qf-tool-message')
  })

  it('renders the committed pending tool card from the message list while the turn keeps streaming', () => {
    const committed: AssistantMessageType = {
      ...assistantMessage(),
      timestamp: 2,
      content: [{ type: 'toolCall', id: 'run-subagent-1', name: 'run_subagent', arguments: { task: 'explore' } }],
    }
    const nextPartial: AssistantMessageType = {
      ...assistantMessage(),
      timestamp: 3,
      content: [{ type: 'text', text: 'waiting on the tool' }],
    }
    const agent = fakeAgent([
      { role: 'user', content: 'go', timestamp: 1 },
      committed,
    ], {
      state: {
        systemPrompt: '',
        model: { id: 'm', provider: 'anthropic' },
        thinkingLevel: 'off',
        tools: [],
        messages: [
          { role: 'user', content: 'go', timestamp: 1 },
          committed,
        ],
        isStreaming: true,
        streamingMessage: nextPartial,
        pendingToolCalls: new Set(['run-subagent-1']),
      },
    })

    const markup = renderToStaticMarkup(createElement(ChatSurface, { agent: agent as Agent }))

    const cardIndex = markup.indexOf('qf-tool-message')
    const streamingIndex = markup.indexOf('qf-streaming-message')
    expect(cardIndex).toBeGreaterThanOrEqual(0)
    expect(cardIndex).toBeLessThan(streamingIndex)
    expect(markup).toContain('aria-busy="true"')
    expect(markup).toContain('quickforge-tool-running-sweep')
    expect(markup).not.toContain('animate-spin')
    expect(markup).toContain('waiting on the tool')
  })

  it('renders only the thinking header by default (reasoning body collapsed)', () => {
    const thinking: AssistantMessageType = {
      ...assistantMessage(),
      content: [
        { type: 'thinking', thinking: 'internal reasoning trace' },
        { type: 'text', text: 'assistant reply body' },
      ],
    }
    const agent = fakeAgent([{ role: 'user', content: 'go', timestamp: 1 }, thinking])

    const markup = renderToStaticMarkup(createElement(ChatSurface, { agent }))

    expect(markup).toContain('quickforge-process-group')
    expect(markup).toContain('qf-thinking-block')
    expect(markup).toContain('Thinking')
    expect(markup).not.toContain('internal reasoning trace')
  })
})
