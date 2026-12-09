import type { AgentMessage } from '@earendil-works/pi-agent-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const wire = vi.hoisted(() => ({
  handler: undefined as ((event: Record<string, unknown>) => void) | undefined,
}))

vi.mock('../../src/lib/global-agent-sse-client', () => ({
  globalAgentSseClient: {
    subscribe: (_sessionId: string, _baseUrl: string, handler: (event: Record<string, unknown>) => void) => {
      wire.handler = handler
      return () => {}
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

const userMessage = (text: string): AgentMessage => ({ role: 'user', content: text, timestamp: 1 })

const toolResultMessage = (toolCallId: string, text: string): AgentMessage => ({
  role: 'toolResult',
  toolCallId,
  toolName: 'bash',
  content: [{ type: 'text', text }],
  isError: false,
  timestamp: 2,
})

const backgroundCommand = (taskId: string) => ({
  taskId,
  toolCallId: taskId,
  command: 'sleep 1',
  status: 'running' as const,
})

describe('ServerAgent background_commands frame message guard', () => {
  let agent: ServerAgent

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({}) }))
    agent = new ServerAgent({ sessionId: 'background-frame', initialState: { messages: [] } })
  })

  afterEach(() => {
    agent.dispose()
    vi.unstubAllGlobals()
  })

  it('replaces the whole list when the snapshot is longer', () => {
    agent.state.messages = [userMessage('local')]
    const incoming: AgentMessage[] = [userMessage('local'), userMessage('server extra')]

    send({ type: 'background_commands', messages: incoming })

    expect(agent.state.messages).toBe(incoming)
  })

  it('replaces the whole list when the snapshot has the same length', () => {
    agent.state.messages = [userMessage('local')]
    const incoming: AgentMessage[] = [userMessage('local updated')]

    send({ type: 'background_commands', messages: incoming })

    expect(agent.state.messages).toBe(incoming)
  })

  it('merges a terminal toolResult by toolCallId when the snapshot is shorter', () => {
    const optimisticUser = userMessage('just sent')
    const runningResult = toolResultMessage('call-1', 'running')
    agent.state.messages = [optimisticUser, runningResult, userMessage('older')]
    const terminalResult = toolResultMessage('call-1', 'exit 0')
    const incoming: AgentMessage[] = [userMessage('older'), terminalResult]

    expect(incoming.length).toBeLessThan(agent.state.messages.length)

    send({ type: 'background_commands', messages: incoming })

    expect(agent.state.messages).toHaveLength(3)
    expect(agent.state.messages[0]).toBe(optimisticUser)
    expect(agent.state.messages[1]).toBe(terminalResult)
    expect((agent.state.messages[2] as { content: unknown }).content).toBe('older')
  })

  it('leaves the local list untouched when no toolCallId matches', () => {
    const local = [userMessage('a'), toolResultMessage('call-1', 'running')]
    const localRef = local.slice()
    agent.state.messages = local
    const incoming: AgentMessage[] = [toolResultMessage('call-other', 'done')]

    send({ type: 'background_commands', messages: incoming })

    expect(agent.state.messages).toBe(local)
    expect(agent.state.messages).toEqual(localRef)
    expect(agent.state.messages[1]).toBe(localRef[1])
  })

  it('leaves the local list untouched when the snapshot carries no toolResult', () => {
    const local = [userMessage('a'), toolResultMessage('call-1', 'running')]
    agent.state.messages = local

    send({ type: 'background_commands', messages: [userMessage('a')] })

    expect(agent.state.messages).toBe(local)
    expect(agent.state.messages[1]).toBe(local[1])
  })

  it('always replaces backgroundCommands regardless of snapshot length', () => {
    const longer = [backgroundCommand('t1'), backgroundCommand('t2')]
    send({ type: 'background_commands', backgroundCommands: longer })
    expect(agent.state.backgroundCommands).toBe(longer)

    const shorter = [backgroundCommand('t1')]
    send({ type: 'background_commands', backgroundCommands: shorter })
    expect(agent.state.backgroundCommands).toBe(shorter)

    const empty: ReturnType<typeof backgroundCommand>[] = []
    send({ type: 'background_commands', backgroundCommands: empty })
    expect(agent.state.backgroundCommands).toBe(empty)

    send({ type: 'background_commands', messages: [] })
    expect(agent.state.backgroundCommands).toBe(empty)
  })
})
