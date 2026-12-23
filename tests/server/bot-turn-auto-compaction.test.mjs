import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  readStore: vi.fn(),
  compactConversation: vi.fn(),
  saveCompactBackup: vi.fn(),
  persistSession: vi.fn(),
}))

vi.mock('../../server/storage.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    readStore: mocks.readStore,
  }
})

vi.mock('../../server/conversation-compaction.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    compactConversation: mocks.compactConversation,
    saveCompactBackup: mocks.saveCompactBackup,
  }
})

vi.mock('../../server/agent-persistence.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    persistSession: mocks.persistSession,
  }
})

const {
  DEFAULT_TURN_SUMMARY_SETTINGS,
  countTurnsSinceLastCompaction,
  maybeAutoCompactBotSessionByTurns,
  normalizeTurnSummarySettings,
} = await import('../../server/auto-compaction.mjs')
const { agentSessions } = await import('../../server/agent-session-store.mjs')
const { afterBotTurnPersisted } = await import('../../server/agent-run-events.mjs')

function textMessage(role, text, extra = {}) {
  return {
    role,
    content: [{ type: 'text', text }],
    timestamp: Date.now(),
    ...extra,
  }
}

function buildConversation(turns, { includeHeartbeat = false } = {}) {
  const messages = []
  for (let i = 1; i <= turns; i += 1) {
    const isHeartbeat = includeHeartbeat && i % 2 === 0
    messages.push(
      textMessage(
        'user',
        isHeartbeat ? `[心跳] wake-${i}` : `user-${i}`,
        isHeartbeat ? { details: { quickforgeBotHeartbeat: { version: 1 } } } : {},
      ),
      textMessage('assistant', `answer-${i}`),
    )
  }
  return messages
}

function makeSession({ sessionId = 'bot-12345678-abcd', messages = buildConversation(6, { includeHeartbeat: true }) } = {}) {
  return {
    sessionId,
    status: 'idle',
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    model: { id: 'test-model', contextWindow: 200000 },
    thinkingLevel: 'off',
    getApiKey: () => 'test-key',
    eventBus: { emit: vi.fn() },
    agent: {
      state: {
        systemPrompt: 'bot prompt',
        tools: [],
        messages,
        isStreaming: false,
        errorMessage: undefined,
      },
    },
  }
}

describe('bot turn-based in-place auto compaction', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.readStore.mockResolvedValue({
      'auto-compact-settings': { enabled: true, thresholdPercent: 80 },
      'turn-summary-settings': { enabled: true, suggestedTurns: 5, forceTurns: 10 },
    })
    mocks.compactConversation.mockResolvedValue({ summary: 'BOT COMPACT SUMMARY' })
    mocks.saveCompactBackup.mockResolvedValue(undefined)
    mocks.persistSession.mockResolvedValue({ id: 'bot-12345678-abcd' })
  })

  afterEach(() => {
    agentSessions.clear()
  })

  it('normalizes turn-summary settings consistently with frontend defaults and bounds', () => {
    expect(DEFAULT_TURN_SUMMARY_SETTINGS).toEqual({
      enabled: true,
      suggestedTurns: 20,
      forceTurns: 40,
    })
    expect(normalizeTurnSummarySettings(null)).toEqual(DEFAULT_TURN_SUMMARY_SETTINGS)
    expect(normalizeTurnSummarySettings({})).toEqual(DEFAULT_TURN_SUMMARY_SETTINGS)
    const saved = { enabled: false, suggestedTurns: 40, forceTurns: 60 }
    expect(normalizeTurnSummarySettings(saved)).toEqual(saved)
    expect(normalizeTurnSummarySettings({ enabled: true, suggestedTurns: 2, forceTurns: 0 })).toEqual({
      enabled: true,
      suggestedTurns: 5,
      forceTurns: 0,
    })
    expect(normalizeTurnSummarySettings({ enabled: true, suggestedTurns: 40, forceTurns: 30 })).toEqual({
      enabled: true,
      suggestedTurns: 40,
      forceTurns: 41,
    })
  })

  it('defaults to in-place bot compaction at 20 turns, not 19', async () => {
    mocks.readStore.mockResolvedValue({})
    const session = makeSession({ messages: buildConversation(19) })
    const compact = () => maybeAutoCompactBotSessionByTurns({
      session,
      emitSessionEvent: vi.fn(),
      persistSession: mocks.persistSession,
      logger: { warn: vi.fn(), info: vi.fn() },
    })
    expect(await compact()).toMatchObject({ compacted: false, reason: 'below_turn_threshold' })
    session.agent.state.messages = buildConversation(20)
    expect(await compact()).toMatchObject({ compacted: true, reason: 'bot_turn_auto_compact' })
  })

  it('counts human and heartbeat turns since last summary while ignoring internal messages', () => {
    const summaryMessage = textMessage('user', '<compact_summary>\nold\n</compact_summary>', {
      details: { quickforgeCompaction: { kind: 'summary' } },
    })
    const messages = [
      ...buildConversation(10),
      summaryMessage,
      textMessage('user', 'goal', { metadata: { quickforgeGoalRun: 'execution' } }),
      textMessage('user', 'bg', { details: { quickforgeBackgroundCommand: { id: 'bg-1' } } }),
      textMessage('user', 'human-1'),
      textMessage('assistant', 'ans-1'),
      textMessage('user', '[心跳] wake-2', { details: { quickforgeBotHeartbeat: { version: 1 } } }),
      textMessage('assistant', 'ans-2'),
      textMessage('user-with-attachments', 'human-3'),
      textMessage('assistant', 'ans-3'),
    ]
    const session = makeSession({ messages })
    expect(countTurnsSinceLastCompaction(session, messages)).toBe(3)
  })

  it('compacts bot sessions in place at suggestedTurns even when percentage auto-compact is off, and resets count afterward', async () => {
    mocks.readStore.mockResolvedValue({
      'auto-compact-settings': { enabled: false, thresholdPercent: 80 },
      'turn-summary-settings': { enabled: true, suggestedTurns: 5, forceTurns: 10 },
    })
    const session = makeSession({ messages: buildConversation(5, { includeHeartbeat: true }) })
    const events = []
    const persisted = []

    const first = await maybeAutoCompactBotSessionByTurns({
      session,
      emitSessionEvent: (_s, event) => events.push(event),
      persistSession: async (s, options) => { persisted.push({ id: s.sessionId, options }) },
      logger: { warn: vi.fn(), info: vi.fn() },
    })

    expect(first.compacted).toBe(true)
    expect(first.reason).toBe('bot_turn_auto_compact')
    expect(session.sessionId).toBe('bot-12345678-abcd')
    expect(session.status).toBe('idle')
    expect(session.agent.state.isStreaming).toBe(false)
    expect(mocks.compactConversation).toHaveBeenCalledTimes(1)
    expect(persisted).toHaveLength(1)
    expect(events.some((event) => event.type === 'auto_compact_completed' && event.reason === 'bot_turn_auto_compact')).toBe(true)
    expect(events.some((event) => event.type === 'messages_replaced' && event.reason === 'bot_turn_auto_compact')).toBe(true)
    expect(countTurnsSinceLastCompaction(session)).toBe(0)

    const second = await maybeAutoCompactBotSessionByTurns({
      session,
      emitSessionEvent: () => {},
      persistSession: async () => {},
      logger: { warn: vi.fn(), info: vi.fn() },
    })
    expect(second.compacted).toBe(false)
    expect(second.reason).toBe('below_turn_threshold')
    expect(mocks.compactConversation).toHaveBeenCalledTimes(1)
  })

  it('skips non-bot sessions, disabled settings, and below-threshold bot sessions', async () => {
    const regular = makeSession({ sessionId: 'user-regular-session', messages: buildConversation(20) })
    const regularResult = await maybeAutoCompactBotSessionByTurns({
      session: regular,
      emitSessionEvent: () => {},
      persistSession: async () => {},
      logger: { warn: vi.fn(), info: vi.fn() },
    })
    expect(regularResult).toEqual({ compacted: false, reason: 'not_bot_session' })

    const shortBot = makeSession({ messages: buildConversation(4) })
    const shortResult = await maybeAutoCompactBotSessionByTurns({
      session: shortBot,
      emitSessionEvent: () => {},
      persistSession: async () => {},
      logger: { warn: vi.fn(), info: vi.fn() },
    })
    expect(shortResult).toEqual({ compacted: false, reason: 'below_turn_threshold', turnCount: 4 })

    mocks.readStore.mockResolvedValue({
      'turn-summary-settings': { enabled: false, suggestedTurns: 5, forceTurns: 10 },
    })
    const disabledBot = makeSession({ messages: buildConversation(10) })
    const disabledResult = await maybeAutoCompactBotSessionByTurns({
      session: disabledBot,
      emitSessionEvent: () => {},
      persistSession: async () => {},
      logger: { warn: vi.fn(), info: vi.fn() },
    })
    expect(disabledResult).toEqual({ compacted: false, reason: 'disabled' })
    expect(mocks.compactConversation).not.toHaveBeenCalled()
  })

  it('recovers cleanly to idle on compaction error, avoids retrying the same turn, and retries on the next turn', async () => {
    mocks.compactConversation.mockRejectedValueOnce(new Error('API timeout'))
    const session = makeSession({ messages: buildConversation(5) })
    const events = []

    const failed = await maybeAutoCompactBotSessionByTurns({
      session,
      emitSessionEvent: (_s, event) => events.push(event),
      persistSession: async () => {},
      logger: { warn: vi.fn(), info: vi.fn() },
    })

    expect(failed.compacted).toBe(false)
    expect(failed.reason).toBe('error')
    expect(session.status).toBe('idle')
    expect(session.agent.state.isStreaming).toBe(false)
    expect(session.agent.state.errorMessage).toBeUndefined()
    expect(events.some((event) => event.type === 'auto_compact_failed')).toBe(true)
    expect(events.some((event) => event.type === 'agent_end' && event.status === 'idle')).toBe(true)

    const skippedRetry = await maybeAutoCompactBotSessionByTurns({
      session,
      emitSessionEvent: () => {},
      persistSession: async () => {},
      logger: { warn: vi.fn(), info: vi.fn() },
    })
    expect(skippedRetry).toEqual({ compacted: false, reason: 'already_attempted', turnCount: 5 })
    expect(mocks.compactConversation).toHaveBeenCalledTimes(1)

    session.agent.state.messages = [
      ...session.agent.state.messages,
      textMessage('user', 'user-6'),
      textMessage('assistant', 'answer-6'),
    ]
    const retried = await maybeAutoCompactBotSessionByTurns({
      session,
      emitSessionEvent: () => {},
      persistSession: async () => {},
      logger: { warn: vi.fn(), info: vi.fn() },
    })
    expect(retried.compacted).toBe(true)
    expect(mocks.compactConversation).toHaveBeenCalledTimes(2)
  })

  it('aborts compaction when a new turn preempts the session while settings are loading', async () => {
    let resolveSettings
    const session = makeSession({ messages: buildConversation(6) })

    const pending = maybeAutoCompactBotSessionByTurns({
      session,
      emitSessionEvent: () => {},
      persistSession: async () => {},
      logger: { warn: vi.fn(), info: vi.fn() },
      readTurnSettings: () => new Promise((resolve) => { resolveSettings = resolve }),
    })

    await vi.waitFor(() => expect(typeof resolveSettings).toBe('function'))
    session.agent.state.isStreaming = true
    resolveSettings({ enabled: true, suggestedTurns: 5, forceTurns: 10 })

    const result = await pending
    expect(result).toEqual({ compacted: false, reason: 'busy' })
    expect(mocks.compactConversation).not.toHaveBeenCalled()
  })

  it('afterBotTurnPersisted waits for activePromptPromise to settle and skips non-idle or inactive sessions', async () => {
    let resolvePrompt
    const session = makeSession({ messages: buildConversation(5) })
    session.activePromptPromise = new Promise((resolve) => { resolvePrompt = resolve })
    agentSessions.set(session.sessionId, session)

    const pending = afterBotTurnPersisted(session, { id: session.sessionId }, 'idle')
    await Promise.resolve()
    expect(mocks.compactConversation).not.toHaveBeenCalled()

    session.activePromptPromise = null
    resolvePrompt()
    await pending

    expect(mocks.compactConversation).toHaveBeenCalledTimes(1)

    const errored = makeSession({ sessionId: 'bot-err-1', messages: buildConversation(6) })
    agentSessions.set(errored.sessionId, errored)
    await afterBotTurnPersisted(errored, { id: errored.sessionId }, 'error')
    expect(mocks.compactConversation).toHaveBeenCalledTimes(1)

    const evicted = makeSession({ sessionId: 'bot-evicted-1', messages: buildConversation(6) })
    await afterBotTurnPersisted(evicted, { id: evicted.sessionId }, 'idle')
    expect(mocks.compactConversation).toHaveBeenCalledTimes(1)
  })
})
