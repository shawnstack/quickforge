import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/agent-manager.mjs', () => ({
  createAgent: vi.fn(async (sessionId, options = {}) => ({
    sessionId,
    title: options.title || 'Untitled',
    createdAt: new Date().toISOString(),
    agent: { state: { messages: [] } },
  })),
  resetIdleTimer: vi.fn(),
}))
vi.mock('../../server/agent-persistence.mjs', () => ({
  persistSession: vi.fn(async () => {}),
}))
vi.mock('../../server/agent-session-events.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    compactedSessionTitle: actual.compactedSessionTitle,
    assistantTextMessage: (text, model, details) => ({
      role: 'assistant',
      text,
      modelId: model?.id,
      details,
    }),
    userTextMessage: (text, details) => ({ role: 'user', text, details }),
    estimateTokenReduction: vi.fn(() => 50),
    emitSessionEvent: vi.fn(),
    updateSessionMessages: (session, messages) => {
      session.agent.state.messages = messages
    },
    getSessionContextUsage: vi.fn(() => ({ percent: 10 })),
  }
})
vi.mock('../../server/conversation-compaction.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    compactConversation: vi.fn(),
    saveCompactBackup: vi.fn(async () => '/backup.json'),
  }
})
vi.mock('../../server/auto-compaction.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    compactSessionInPlace: vi.fn(),
    readAutoCompactSettings: vi.fn(async () => ({ thresholdPercent: 65 })),
  }
})
vi.mock('../../server/session-utils.mjs', () => ({
  generateAiTitle: vi.fn(async () => 'AI compacted title'),
}))
vi.mock('../../server/agent-run-events.mjs', () => ({
  scheduleSessionTitleGeneration: vi.fn(),
}))
vi.mock('../../server/bots.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    findBotBySessionId: vi.fn(async () => null),
  }
})

const {
  summarySession,
  compactSession,
  compactSessionNow,
  clearSession,
  resetSessionCompaction,
} = await import('../../server/agent-compaction.mjs')
const { compactConversation, saveCompactBackup } = await import('../../server/conversation-compaction.mjs')
const { compactSessionInPlace, readAutoCompactSettings, DEFAULT_AUTO_COMPACT_SETTINGS } = await import('../../server/auto-compaction.mjs')
const { scheduleSessionTitleGeneration } = await import('../../server/agent-run-events.mjs')
const { findBotBySessionId } = await import('../../server/bots.mjs')
const { createAgent } = await import('../../server/agent-manager.mjs')
const { persistSession } = await import('../../server/agent-persistence.mjs')
const { emitSessionEvent } = await import('../../server/agent-session-events.mjs')

function textMessage(role, text) {
  return { role, content: [{ type: 'text', text }] }
}

function makeSession(overrides = {}) {
  return {
    sessionId: 'session-1',
    status: 'idle',
    startedAt: null,
    finishedAt: null,
    title: 'Original chat',
    titleSource: 'ai',
    titleGenerationId: 0,
    scope: 'global',
    projectId: null,
    accessMode: 'default',
    yoloMode: false,
    model: { provider: 'mock', id: 'mock-model' },
    modelRef: { provider: 'mock', id: 'mock-model' },
    modelAccessContext: null,
    thinkingLevel: 'off',
    getApiKey: undefined,
    agent: {
      state: {
        isStreaming: false,
        messages: [textMessage('user', 'hello'), textMessage('assistant', 'hi')],
        errorMessage: undefined,
        streamingMessage: undefined,
      },
    },
    contextCompaction: null,
    lastTransformedContextMessages: null,
    autoCompacting: false,
    ...overrides,
  }
}

const initialUserMessage = textMessage('user', '/summary')

function successfulCompactionResult() {
  const recentTail = [textMessage('user', 'u3'), textMessage('assistant', 'a3')]
  return {
    skipped: false,
    summary: 'Compact summary text',
    keepTurns: 1,
    originalCount: 6,
    recentTail,
    originalApproxChars: 2000,
    finalApproxChars: 200,
  }
}

function emittedTypes() {
  return emitSessionEvent.mock.calls.map(([, event]) => event.type)
}

/** 主事件序列：剔除 `auto_compact_state`，用来钉住 message_end / agent_end / error 的原有顺序。 */
function mainEmittedTypes() {
  return emittedTypes().filter((type) => type !== 'auto_compact_state')
}

/** 「正在整理上下文」提示的投影序列：每次 auto_compact_state 事件携带的 compactionNotice 的 phase，清除时为 null。 */
function noticePhases() {
  return emitSessionEvent.mock.calls
    .filter(([, event]) => event.type === 'auto_compact_state')
    .map(([, event]) => event.compactionNotice?.phase ?? null)
}

/**
 * 断言「提示进 → 出」：
 * - 进：在 agent_start 之后发布一条 phase=summarizing 的 auto_compact_state；
 *   压缩带阈值（本次实际使用的那个，设置读取失败回退时是默认值），
 *   /summary 带 source=summary 且不带阈值；
 * - 出：所有退出路径上都清成 null，会话上的投影也为 null。
 */
function expectNoticeEnterThenClear(session, { thresholdPercent = 65, source } = {}) {
  const types = emittedTypes()
  const enterIndex = types.indexOf('auto_compact_state')
  expect(enterIndex).toBeGreaterThan(types.indexOf('agent_start'))
  expect(noticePhases()).toEqual(['summarizing', null])
  const noticeEvents = emitSessionEvent.mock.calls.filter(([, event]) => event.type === 'auto_compact_state')
  expect(noticeEvents[0][1].compactionNotice).toMatchObject({
    phase: 'summarizing',
    ...(source ? { source } : { thresholdPercent }),
  })
  expect(noticeEvents[0][1].compactionNotice.requestedAt).toEqual(expect.any(String))
  expect(noticeEvents[1][1].compactionNotice).toBeNull()
  expect(session.compactionNotice).toBeNull()
}

beforeEach(() => {
  vi.clearAllMocks()
  compactConversation.mockReset()
})

describe('resetSessionCompaction', () => {
  it('clears all compaction-related session state', () => {
    const session = makeSession({
      contextCompaction: { summaryMessage: textMessage('user', 'summary') },
      lastTransformedContextMessages: [],
      autoCompacting: true,
    })

    resetSessionCompaction(session)

    expect(session.contextCompaction).toBeNull()
    expect(session.lastTransformedContextMessages).toBeNull()
    expect(session.autoCompacting).toBe(false)
  })
})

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
    expect(compactedMessages).toHaveLength(4) // summary + notice + 2 tail messages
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

describe('compactSession', () => {
  it('rejects compacting while a generation is streaming', async () => {
    const session = makeSession()
    session.agent.state.isStreaming = true

    const result = await compactSession(session, initialUserMessage, { args: '' })

    expect(compactSessionInPlace).not.toHaveBeenCalled()
    expect(session.agent.state.messages.at(-1).text).toMatch(/Cannot compact while a generation is still running/)
    expect(emittedTypes()).toEqual(['message_end', 'agent_end'])
    expect(emittedTypes()).not.toContain('auto_compact_state')
    expect(session.compactionNotice).toBeUndefined()
    expect(result).toEqual({ sessionId: 'session-1', status: 'idle' })
  })

  it('rejects any /compact arguments', async () => {
    const session = makeSession()

    const result = await compactSession(session, initialUserMessage, { args: 'now' })

    expect(compactSessionInPlace).not.toHaveBeenCalled()
    expect(session.agent.state.messages.at(-1).text).toBe('Unsupported /compact option(s). Supported usage: /compact')
    expect(session.status).toBe('idle')
    expect(session.agent.state.isStreaming).toBe(false)
    expect(session.finishedAt).toBeTruthy()
    expect(emittedTypes()).toEqual(['message_end', 'agent_end'])
    expect(emittedTypes()).not.toContain('auto_compact_state')
    expect(session.compactionNotice).toBeUndefined()
    expect(result).toEqual({ sessionId: 'session-1', status: 'idle' })
  })

  it('compacts in place with manual-compaction parameters', async () => {
    const session = makeSession()
    compactSessionInPlace.mockImplementationOnce(async ({ onBeforePersist }) => {
      onBeforePersist()
      return { compacted: true }
    })

    const result = await compactSession(session, initialUserMessage, { args: '' })

    expect(readAutoCompactSettings).toHaveBeenCalled()
    expect(compactSessionInPlace).toHaveBeenCalledWith(expect.objectContaining({
      session,
      messages: session.agent.state.messages.slice(),
      thresholdPercent: 65,
      reason: 'manual_compact',
      emitSessionEvent,
      persistSession,
    }))
    expect(session.status).toBe('idle')
    expect(session.finishedAt).toBeTruthy()
    expect(session.agent.state.isStreaming).toBe(false)
    expect(session.agent.state.errorMessage).toBeUndefined()
    expect(mainEmittedTypes()).toEqual(['agent_start', 'message_end', 'agent_end'])
    expectNoticeEnterThenClear(session)
    expect(result).toEqual({ sessionId: 'session-1', status: 'idle' })
  })

  it('keeps the summarizing notice published while manual compaction is in flight', async () => {
    const session = makeSession()
    let releaseCompaction
    compactSessionInPlace.mockImplementationOnce(() => new Promise((resolve) => {
      releaseCompaction = () => resolve({ compacted: true })
    }))

    const pending = compactSession(session, initialUserMessage, { args: '' })
    await vi.waitFor(() => expect(compactSessionInPlace).toHaveBeenCalledTimes(1))

    expect(session.compactionNotice).toMatchObject({ phase: 'summarizing', thresholdPercent: 65 })
    expect(noticePhases()).toEqual(['summarizing'])

    releaseCompaction()
    await pending

    expect(mainEmittedTypes()).toEqual(['agent_start', 'message_end', 'agent_end'])
    expectNoticeEnterThenClear(session)
  })

  it('falls back to default threshold when settings cannot be read', async () => {
    const session = makeSession()
    readAutoCompactSettings.mockRejectedValueOnce(new Error('settings unavailable'))
    compactSessionInPlace.mockResolvedValueOnce({ compacted: true })

    await compactSession(session, initialUserMessage, { args: '' })

    expect(compactSessionInPlace.mock.calls[0][0].thresholdPercent).toBe(DEFAULT_AUTO_COMPACT_SETTINGS.thresholdPercent)
    expectNoticeEnterThenClear(session, { thresholdPercent: DEFAULT_AUTO_COMPACT_SETTINGS.thresholdPercent })
  })

  it('explains when there is not enough earlier history to compact', async () => {
    const session = makeSession()
    compactSessionInPlace.mockResolvedValueOnce({ compacted: false })

    const result = await compactSession(session, initialUserMessage, { args: '' })

    expect(session.agent.state.messages.at(-1).text).toMatch(/Not enough earlier history to compact/)
    expect(session.status).toBe('idle')
    expect(session.agent.state.isStreaming).toBe(false)
    expect(persistSession).toHaveBeenCalled()
    expect(mainEmittedTypes()).toEqual(['agent_start', 'message_end', 'agent_end'])
    expectNoticeEnterThenClear(session)
    expect(result).toEqual({ sessionId: 'session-1', status: 'idle' })
  })

  it('fails the session with an error message when in-place compaction throws', async () => {
    const session = makeSession()
    compactSessionInPlace.mockRejectedValueOnce(new Error('network down'))

    const result = await compactSession(session, initialUserMessage, { args: '' })

    expect(session.agent.state.messages.at(-1).text).toBe('Conversation compaction failed: network down')
    expect(session.status).toBe('error')
    expect(session.agent.state.errorMessage).toBe('network down')
    expect(mainEmittedTypes()).toEqual(['agent_start', 'error', 'agent_end'])
    expectNoticeEnterThenClear(session)
    expect(result).toEqual({ sessionId: 'session-1', status: 'error' })
  })
})

describe('compactSessionNow', () => {
  it('rejects compacting while a generation is running without publishing a notice', async () => {
    const session = makeSession()
    session.agent.state.isStreaming = true

    const result = await compactSessionNow(session)

    expect(compactSessionInPlace).not.toHaveBeenCalled()
    expect(result).toMatchObject({ compacted: false, reason: 'generation_running' })
    expect(emittedTypes()).toEqual([])
    expect(session.compactionNotice).toBeUndefined()
  })

  it('compacts in place and clears the notice on success', async () => {
    const session = makeSession()
    compactSessionInPlace.mockImplementationOnce(async ({ onBeforePersist }) => {
      onBeforePersist()
      return { compacted: true, result: { summary: 'Compact summary text' } }
    })

    const result = await compactSessionNow(session)

    expect(compactSessionInPlace).toHaveBeenCalledWith(expect.objectContaining({
      session,
      reason: 'agent_compact',
      thresholdPercent: 65,
    }))
    expect(mainEmittedTypes()).toEqual(['agent_start', 'message_end', 'agent_end'])
    expectNoticeEnterThenClear(session)
    expect(result).toMatchObject({ compacted: true, reason: 'agent_compact', summary: 'Compact summary text' })
  })

  it('keeps the summarizing notice published while forced compaction is in flight', async () => {
    const session = makeSession()
    let releaseCompaction
    compactSessionInPlace.mockImplementationOnce(() => new Promise((resolve) => {
      releaseCompaction = () => resolve({ compacted: true })
    }))

    const pending = compactSessionNow(session)
    await vi.waitFor(() => expect(compactSessionInPlace).toHaveBeenCalledTimes(1))

    expect(session.compactionNotice).toMatchObject({ phase: 'summarizing' })
    expect(noticePhases()).toEqual(['summarizing'])

    releaseCompaction()
    await pending

    expectNoticeEnterThenClear(session)
  })

  it('clears the notice when compaction is skipped', async () => {
    const session = makeSession()
    compactSessionInPlace.mockResolvedValueOnce({ compacted: false, reason: 'not_enough_history' })

    const result = await compactSessionNow(session)

    expect(mainEmittedTypes()).toEqual(['agent_start', 'message_end', 'agent_end'])
    expectNoticeEnterThenClear(session)
    expect(result).toMatchObject({ compacted: false, reason: 'not_enough_history' })
  })

  it('clears the notice when in-place compaction throws', async () => {
    const session = makeSession()
    compactSessionInPlace.mockRejectedValueOnce(new Error('network down'))

    const result = await compactSessionNow(session)

    expect(session.status).toBe('error')
    expect(mainEmittedTypes()).toEqual(['agent_start', 'error', 'agent_end'])
    expectNoticeEnterThenClear(session)
    expect(result).toMatchObject({ compacted: false, reason: 'error', error: 'network down' })
  })
})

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
