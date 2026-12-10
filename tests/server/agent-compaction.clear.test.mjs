import { describe, expect, it } from 'vitest'
import {
  clearSession,
  emitSessionEvent,
  emittedTypes,
  findBotBySessionId,
  makeSession,
  persistSession,
  setupCompactionTestHooks,
  textMessage,
} from './helpers/agent-compaction-test-helpers.mjs'

setupCompactionTestHooks()

describe('clearSession', () => {
  it('rejects clearing while a generation is streaming', async () => {
    const session = makeSession()
    session.agent.state.isStreaming = true

    const result = await clearSession(session)

    expect(session.agent.state.messages.at(-1).text).toMatch(/Cannot clear while a generation is still running/)
    expect(emittedTypes()).toEqual(['message_end', 'agent_end'])
    expect(result).toEqual({ sessionId: 'session-1', status: 'idle' })
  })

  it('clears messages, compaction state and resets the title', async () => {
    const session = makeSession({
      status: 'running',
      startedAt: '2024-01-01T00:00:00.000Z',
      title: 'Working chat',
      titleSource: 'ai',
      titleGenerationId: 2,
      contextCompaction: { summaryMessage: textMessage('user', 'summary') },
      autoCompacting: true,
    })
    session.agent.state.messages = [textMessage('user', 'u1'), textMessage('assistant', 'a1')]

    const result = await clearSession(session)

    expect(session.agent.state.messages).toEqual([])
    expect(session.contextCompaction).toBeNull()
    expect(session.autoCompacting).toBe(false)
    expect(session.status).toBe('idle')
    expect(session.startedAt).toBeNull()
    expect(session.finishedAt).toBeTruthy()
    expect(session.title).toBe('New chat')
    expect(session.titleSource).toBe('default')
    expect(session.titleGenerationId).toBe(3)
    expect(persistSession).toHaveBeenCalledWith(session)
    expect(emittedTypes()).toEqual(['message_end', 'agent_end', 'title_updated'])
    expect(result).toEqual({ sessionId: 'session-1', status: 'idle', cleared: true })
  })

  it('keeps the bot name as the title when a bot-owned session is cleared', async () => {
    const session = makeSession({
      sessionId: 'bot-9f3c1a2b-7d6e5f40',
      title: '质检bot',
      titleSource: 'manual',
      titleGenerationId: 4,
    })
    session.agent.state.messages = [textMessage('user', 'heartbeat'), textMessage('assistant', 'ok')]
    findBotBySessionId.mockResolvedValueOnce({ id: '9f3c1a2b', name: '质检bot' })

    const result = await clearSession(session)

    expect(session.agent.state.messages).toEqual([])
    expect(session.title).toBe('质检bot')
    expect(session.titleSource).toBe('manual')
    expect(session.titleGenerationId).toBe(5)
    expect(findBotBySessionId).toHaveBeenCalledWith('bot-9f3c1a2b-7d6e5f40')
    expect(emitSessionEvent).toHaveBeenCalledWith(session, { type: 'title_updated', title: '质检bot' })
    expect(result).toEqual({ sessionId: 'bot-9f3c1a2b-7d6e5f40', status: 'idle', cleared: true })
  })

  it('restores a bot title that an earlier /clear had already reset', async () => {
    const session = makeSession({ sessionId: 'bot-9f3c1a2b-7d6e5f40', title: 'New chat', titleSource: 'default' })
    findBotBySessionId.mockResolvedValueOnce({ id: '9f3c1a2b', name: '质检bot' })

    await clearSession(session)

    expect(session.title).toBe('质检bot')
    expect(session.titleSource).toBe('manual')
  })

  it('keeps the current bot session title when the bot record cannot be found', async () => {
    const session = makeSession({ sessionId: 'bot-9f3c1a2b-7d6e5f40', title: '改过名的会话' })
    findBotBySessionId.mockResolvedValueOnce(null)

    const result = await clearSession(session)

    expect(session.title).toBe('改过名的会话')
    expect(result).toEqual({ sessionId: 'bot-9f3c1a2b-7d6e5f40', status: 'idle', cleared: true })
  })
})
