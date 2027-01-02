import { describe, expect, it, vi } from 'vitest'
import { readAgentSnapshot } from '../../src/components/chat/surface/ChatSurface'
import type { Agent, AgentMessage } from '../../src/components/chat/surface/ChatTypes'

function fakeAgent(messages: AgentMessage[], model: { id: string; provider: string }): Agent {
  return {
    state: {
      systemPrompt: '',
      model,
      thinkingLevel: 'off',
      tools: [],
      messages,
      isStreaming: false,
      pendingToolCalls: new Set<string>(),
    },
    subscribe: vi.fn(() => () => {}),
    abort: vi.fn(),
    prompt: vi.fn(async () => {}),
  } as unknown as Agent
}

describe('model refresh through chatPanelRevision', () => {
  it('re-reads the live agent state, so an in-place model switch lands in the next snapshot', () => {
    const agent = fakeAgent([{ role: 'user', content: 'hi', timestamp: 1 }], { id: 'old-model', provider: 'anthropic' })
    expect(readAgentSnapshot(agent).model?.id).toBe('old-model')

    agent.state.model = { id: 'new-model', provider: 'openai' }
    expect(readAgentSnapshot(agent).model?.id).toBe('new-model')
  })
})
