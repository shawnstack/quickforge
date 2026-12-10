import { describe, expect, it, vi } from 'vitest'
import {
  compactConversation,
  createAgent,
  emitSessionEvent,
  emittedTypes,
  expectNoticeEnterThenClear,
  initialUserMessage,
  mainEmittedTypes,
  makeSession,
  noticePhases,
  persistSession,
  saveCompactBackup,
  scheduleSessionTitleGeneration,
  setupCompactionTestHooks,
  successfulCompactionResult,
  summarySession,
  textMessage,
} from './helpers/agent-compaction-test-helpers.mjs'

setupCompactionTestHooks()

describe('summarySession', () => {
  it('rejects summarizing while a generation is streaming', async () => {
    const session = makeSession({
      agent: {
        state: {
          isStreaming: true,
          messages: [],
          errorMessage: undefined,
          streamingMessage: undefined,
        },
      },
    })

    const result = await summarySession(session, initialUserMessage, { args: '' })

    expect(compactConversation).not.toHaveBeenCalled()
    expect(session.agent.state.messages).toHaveLength(2)
    expect(session.agent.state.messages[0]).toBe(initialUserMessage)
    expect(session.agent.state.messages[1].text).toMatch(/Cannot summarize while a generation is still running/)
    expect(persistSession).toHaveBeenCalledWith(session)
    expect(emittedTypes()).toEqual(['message_end', 'agent_end'])
    expect(result).toEqual({ sessionId: 'session-1', status: 'idle' })
  })

  it('rejects unsupported /summary options without invoking the model or publishing a notice', async () => {
    const session = makeSession()

    const result = await summarySession(session, initialUserMessage, { args: 'foo=1' })

    expect(compactConversation).not.toHaveBeenCalled()
    expect(session.agent.state.messages.at(-1).text).toMatch(/Unsupported \/summary option\(s\): foo=1/)
    expect(session.status).toBe('idle')
    expect(session.agent.state.isStreaming).toBe(false)
    expect(session.agent.state.errorMessage).toBeUndefined()
    expect(session.finishedAt).toBeTruthy()
    expect(persistSession).toHaveBeenCalled()
    expect(emittedTypes()).toEqual(['agent_start', 'message_end', 'agent_end'])
    expect(emittedTypes()).not.toContain('auto_compact_state')
    expect(session.compactionNotice).toBeUndefined()
    expect(result).toEqual({ sessionId: 'session-1', status: 'idle' })
  })

  it('explains when there is not enough earlier history to summarize', async () => {
    const session = makeSession()
    compactConversation.mockResolvedValueOnce({ skipped: true, reason: 'not_enough_history' })

    const result = await summarySession(session, initialUserMessage, { args: '' })

    expect(saveCompactBackup).not.toHaveBeenCalled()
    expect(createAgent).not.toHaveBeenCalled()
    expect(session.agent.state.messages.at(-1).text).toMatch(/Not enough earlier history to summarize/)
    expect(session.status).toBe('idle')
    expect(mainEmittedTypes()).toEqual(['agent_start', 'message_end', 'agent_end'])
    expectNoticeEnterThenClear(session, { source: 'summary' })
    expect(result).toEqual({ sessionId: 'session-1', status: 'idle' })
  })

  it('keeps the summarizing notice published while /summary is in flight', async () => {
    const session = makeSession()
    let releaseSummary
    compactConversation.mockImplementationOnce(() => new Promise((resolve) => {
      releaseSummary = () => resolve(successfulCompactionResult())
    }))

    const pending = summarySession(session, initialUserMessage, { args: '' })
    await vi.waitFor(() => expect(compactConversation).toHaveBeenCalledTimes(1))

    expect(session.compactionNotice).toMatchObject({ phase: 'summarizing', source: 'summary' })
    expect(noticePhases()).toEqual(['summarizing'])

    releaseSummary()
    await pending

    expect(session.compactionNotice).toBeNull()
    expect(noticePhases()).toEqual(['summarizing', null])
  })

  it('keeps the summarizing notice published until the forked session exists', async () => {
    const session = makeSession()
    let releaseCreate
    compactConversation.mockResolvedValueOnce(successfulCompactionResult())
    createAgent.mockImplementationOnce((sessionId, options = {}) => new Promise((resolve) => {
      releaseCreate = () => resolve({
        sessionId,
        title: options.title,
        titleSource: options.titleSource,
        titleGenerationId: 0,
        createdAt: new Date().toISOString(),
        agent: { state: { messages: [] } },
      })
    }))

    const pending = summarySession(session, initialUserMessage, { args: '' })
    await vi.waitFor(() => expect(createAgent).toHaveBeenCalledTimes(1))

    expect(session.compactionNotice).toMatchObject({ phase: 'summarizing', source: 'summary' })
    expect(noticePhases()).toEqual(['summarizing'])

    releaseCreate()
    await pending

    expect(session.compactionNotice).toBeNull()
    expect(noticePhases()).toEqual(['summarizing', null])
  })

  it('forks a compacted session with the fallback title and emits session_forked', async () => {
    const session = makeSession({
      status: 'running',
      startedAt: '2024-01-01T00:00:00.000Z',
      finishedAt: '2024-01-01T00:01:00.000Z',
      agent: {
        state: {
          isStreaming: false,
          messages: [
            textMessage('user', 'u1'),
            textMessage('assistant', 'a1'),
            textMessage('user', 'u2'),
            textMessage('assistant', 'a2'),
            textMessage('user', 'u3'),
            textMessage('assistant', 'a3'),
          ],
          errorMessage: undefined,
          streamingMessage: undefined,
        },
      },
    })
    session.agent.state.errorMessage = 'previous error'
    compactConversation.mockResolvedValueOnce(successfulCompactionResult())

    const result = await summarySession(session, initialUserMessage, { args: 'keep=1' })

    expect(compactConversation).toHaveBeenCalledWith(expect.objectContaining({
      messages: session.agent.state.messages.slice(),
      model: session.model,
      thinkingLevel: 'off',
      keepTurns: 1,
    }))
    expect(saveCompactBackup).toHaveBeenCalledWith('session-1', expect.any(Array))

    expect(createAgent).toHaveBeenCalledTimes(1)
    const [compactedSessionId, options] = createAgent.mock.calls[0]
    expect(compactedSessionId).toEqual(expect.any(String))
    expect(options).toMatchObject({
      scope: 'global',
      projectId: null,
      accessMode: 'default',
      yoloMode: false,
      model: session.model,
      modelRef: session.modelRef,
      resolvePersistedModel: true,
      thinkingLevel: 'off',
      title: 'Compacted: Original chat',
      titleSource: 'fallback',
    })
    const compactedMessages = options.messages
    expect(compactedMessages).toHaveLength(4)
    expect(compactedMessages[0].role).toBe('user')
    expect(compactedMessages[0].text).toContain('<compact_summary>')
    expect(compactedMessages[0].text).toContain('Compact summary text')
    expect(compactedMessages[1].role).toBe('assistant')
    expect(compactedMessages[1].text).toContain('原 6 条消息')
    expect(compactedMessages[1].text).toContain('减少约 50%')
    expect(compactedMessages[2].content[0].text).toBe('u3')
    expect(compactedMessages[3].content[0].text).toBe('a3')

    const compactedSession = await createAgent.mock.results[0].value
    expect(compactedSession.agent.state.messages).toBe(compactedMessages)
    expect(persistSession).toHaveBeenCalledWith(compactedSession)

    expect(session.status).toBe('running')
    expect(session.startedAt).toBe('2024-01-01T00:00:00.000Z')
    expect(session.finishedAt).toBe('2024-01-01T00:01:00.000Z')
    expect(session.agent.state.errorMessage).toBe('previous error')
    expect(persistSession).toHaveBeenCalledWith(session)

    expect(mainEmittedTypes()).toEqual([
      'agent_start',
      'agent_end',
      'session_forked',
      'message_end',
      'agent_end',
    ])
    expectNoticeEnterThenClear(session, { source: 'summary' })
    const forkedEvent = emitSessionEvent.mock.calls.find(([, event]) => event.type === 'session_forked')
    expect(forkedEvent[0]).toBe(session)
    expect(forkedEvent[1]).toMatchObject({
      sourceSessionId: 'session-1',
      targetSessionId: compactedSessionId,
      title: 'Compacted: Original chat',
    })
    expect(scheduleSessionTitleGeneration).toHaveBeenCalledWith(compactedSession, {
      role: 'user',
      text: 'Compact summary text',
      details: undefined,
    })
    expect(result).toEqual({ sessionId: 'session-1', status: 'running', compactedSessionId })
  })

  it('does not stack the compacted prefix when the source title already has it', async () => {
    const session = makeSession({ title: 'Compacted: Older chat' })
    compactConversation.mockResolvedValueOnce(successfulCompactionResult())

    await summarySession(session, initialUserMessage, { args: '' })

    expect(createAgent.mock.calls[0][1].title).toBe('Compacted: Older chat')
  })

  it('creates the forked session with the fallback title and schedules the AI title afterwards', async () => {
    const session = makeSession({ title: 'Original chat' })
    compactConversation.mockResolvedValueOnce(successfulCompactionResult())

    await summarySession(session, initialUserMessage, { args: '' })

    const options = createAgent.mock.calls[0][1]
    expect(options.title).toBe('Compacted: Original chat')
    expect(options.titleSource).toBe('fallback')
    expect(options.title).not.toBe('AI compacted title')
  })

  it('feeds only the previous summary plus the new tail to the summarizer', async () => {
    const session = makeSession({
      agent: {
        state: {
          isStreaming: false,
          messages: [
            textMessage('user', 'old-1'),
            textMessage('assistant', 'old-2'),
            textMessage('user', 'new-1'),
          ],
          errorMessage: undefined,
          streamingMessage: undefined,
        },
      },
    })
    session.contextCompaction = {
      compactedUpToIndex: 2,
      summaryMessage: {
        role: 'user',
        content: [{ type: 'text', text: 'intro\n<compact_summary>old summary text</compact_summary>' }],
        details: { quickforgeCompaction: { version: 1, kind: 'summary' } },
      },
    }
    compactConversation.mockResolvedValueOnce(successfulCompactionResult())

    await summarySession(session, initialUserMessage, { args: '' })

    const fed = compactConversation.mock.calls[0][0].messages
    expect(fed).toHaveLength(2)
    expect(fed[0].content[0].text).toContain('Existing rolling compact summary')
    expect(fed[0].content[0].text).toContain('old summary text')
    expect(fed[1].content[0].text).toBe('new-1')
    expect(saveCompactBackup).toHaveBeenCalledWith('session-1', session.agent.state.messages)
  })

  it('still reports the full conversation size in the notice', async () => {
    const session = makeSession({
      agent: {
        state: {
          isStreaming: false,
          messages: [
            textMessage('user', 'old-1'),
            textMessage('assistant', 'old-2'),
            textMessage('user', 'new-1'),
            textMessage('assistant', 'new-2'),
          ],
          errorMessage: undefined,
          streamingMessage: undefined,
        },
      },
    })
    session.contextCompaction = {
      compactedUpToIndex: 2,
      summaryMessage: {
        role: 'user',
        content: [{ type: 'text', text: '<compact_summary>old summary text</compact_summary>' }],
        details: { quickforgeCompaction: { version: 1, kind: 'summary' } },
      },
    }
    compactConversation.mockResolvedValueOnce(successfulCompactionResult())

    await summarySession(session, initialUserMessage, { args: '' })

    const noticeText = createAgent.mock.calls[0][1].messages[1].text
    expect(noticeText).toContain('原 4 条消息')
  })

  it('reuses the existing summary without invoking the model when nothing new follows the compaction point', async () => {
    const session = makeSession({
      agent: {
        state: {
          isStreaming: false,
          messages: [textMessage('user', 'old-1'), textMessage('assistant', 'old-2')],
          errorMessage: undefined,
          streamingMessage: undefined,
        },
      },
    })
    session.contextCompaction = {
      compactedUpToIndex: 2,
      summaryMessage: {
        role: 'user',
        content: [{ type: 'text', text: '<compact_summary>old summary text</compact_summary>' }],
        details: { quickforgeCompaction: { version: 1, kind: 'summary' } },
      },
    }

    const result = await summarySession(session, initialUserMessage, { args: '' })

    expect(compactConversation).not.toHaveBeenCalled()
    expect(createAgent).toHaveBeenCalledTimes(1)
    expect(createAgent.mock.calls[0][1].messages[0].text).toContain('old summary text')
    expect(emittedTypes()).not.toContain('auto_compact_state')
    expect(result.compactedSessionId).toEqual(expect.any(String))
  })

  it('reuses the existing summary and preserves the new tail on /summary keep=1', async () => {
    const newUser = textMessage('user', 'new-1')
    const newAssistant = textMessage('assistant', 'new-2')
    const session = makeSession({
      agent: {
        state: {
          isStreaming: false,
          messages: [
            textMessage('user', 'old-1'),
            textMessage('assistant', 'old-2'),
            newUser,
            newAssistant,
          ],
          errorMessage: undefined,
          streamingMessage: undefined,
        },
      },
    })
    session.contextCompaction = {
      compactedUpToIndex: 2,
      summaryMessage: {
        role: 'user',
        content: [{ type: 'text', text: '<compact_summary>old summary text</compact_summary>' }],
        details: { quickforgeCompaction: { version: 1, kind: 'summary' } },
      },
    }

    await summarySession(session, initialUserMessage, { args: 'keep=1' })

    expect(compactConversation).not.toHaveBeenCalled()
    expect(createAgent).toHaveBeenCalledTimes(1)
    const compactedMessages = createAgent.mock.calls[0][1].messages
    expect(compactedMessages[0].text).toContain('old summary text')
    expect(compactedMessages.slice(2)).toEqual([newUser, newAssistant])
  })

  it('reuses the existing summary from a forked summary session without contextCompaction metadata', async () => {
    const session = makeSession({
      agent: {
        state: {
          isStreaming: false,
          messages: [
            {
              role: 'user',
              content: [{ type: 'text', text: 'The previous conversation has been compacted.\n\n<compact_summary>\nprevious handoff summary\n</compact_summary>' }],
              details: { quickforgeCompaction: { version: 1, kind: 'summary' } },
            },
            {
              role: 'assistant',
              content: [{ type: 'text', text: '已基于当前对话创建压缩后的新对话' }],
              details: { quickforgeCompaction: { version: 1, kind: 'notice' } },
            },
          ],
          errorMessage: undefined,
          streamingMessage: undefined,
        },
      },
    })

    await summarySession(session, initialUserMessage, { args: '' })

    expect(compactConversation).not.toHaveBeenCalled()
    expect(createAgent).toHaveBeenCalledTimes(1)
    expect(createAgent.mock.calls[0][1].messages[0].text).toContain('previous handoff summary')
  })

  it('skips synchronously without publishing a summarizing notice when an uncompacted chat has too little history', async () => {
    const session = makeSession({
      agent: {
        state: {
          isStreaming: false,
          messages: [textMessage('user', 'only one message')],
          errorMessage: undefined,
          streamingMessage: undefined,
        },
      },
    })

    const result = await summarySession(session, initialUserMessage, { args: '' })

    expect(compactConversation).not.toHaveBeenCalled()
    expect(createAgent).not.toHaveBeenCalled()
    expect(emittedTypes()).not.toContain('auto_compact_state')
    expect(session.agent.state.messages.at(-1).text).toContain('Not enough earlier history')
    expect(result).toEqual({ sessionId: 'session-1', status: 'idle' })
  })

  it('fails the session with an error message when compaction throws', async () => {
    const session = makeSession()
    compactConversation.mockRejectedValueOnce(new Error('boom'))

    const result = await summarySession(session, initialUserMessage, { args: '' })

    expect(createAgent).not.toHaveBeenCalled()
    expect(session.agent.state.messages.at(-1).text).toBe('Conversation compaction failed: boom')
    expect(session.status).toBe('error')
    expect(session.agent.state.errorMessage).toBe('boom')
    expect(session.agent.state.isStreaming).toBe(false)
    expect(persistSession).toHaveBeenCalledWith(session)
    expect(mainEmittedTypes()).toEqual(['agent_start', 'error', 'agent_end'])
    expectNoticeEnterThenClear(session, { source: 'summary' })
    const errorEvent = emitSessionEvent.mock.calls.find(([, event]) => event.type === 'error')
    expect(errorEvent[1].error).toBe('boom')
    expect(result).toEqual({ sessionId: 'session-1', status: 'error' })
  })
})
