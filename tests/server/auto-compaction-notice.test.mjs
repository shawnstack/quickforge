import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/storage.mjs', () => ({
  readStore: vi.fn(async () => ({
    'auto-compact-settings': {
      enabled: true,
      thresholdPercent: 50,
    },
  })),
}))
vi.mock('../../server/conversation-compaction.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    compactConversation: vi.fn(async () => ({ summary: 'summarized history', originalApproxChars: 4000, finalApproxChars: 800 })),
    saveCompactBackup: vi.fn(async () => '/backup.json'),
  }
})

const {
  COMPACTION_NOTICE_PHASES,
  maybeAutoCompactSession,
} = await import('../../server/auto-compaction.mjs')

function textMessage(role, size = 200) {
  return { role, content: [{ type: 'text', text: 'x'.repeat(size) }], timestamp: Date.now() }
}

/** A session whose context is already over the 50% threshold. */
function makeSession(overrides = {}) {
  return {
    sessionId: 'session-auto',
    model: { contextWindow: 1000 },
    thinkingLevel: 'off',
    getApiKey: async () => 'key',
    autoCompacting: false,
    compactionNotice: null,
    contextCompaction: null,
    agent: {
      state: {
        systemPrompt: '',
        tools: [],
        messages: [],
        usage: { input: 900, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 900 },
      },
      signal: undefined,
    },
    ...overrides,
  }
}

/** Long enough history that `not_enough_history` cannot short-circuit. */
function longHistory() {
  const messages = []
  for (let turn = 0; turn < 6; turn++) {
    messages.push(textMessage('user'))
    messages.push({ ...textMessage('assistant'), usage: { input: 900, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 900 } })
  }
  return messages
}

/** Only the notice frames, newest last, with `null` for "idle". */
function noticeEvents(emitSessionEvent) {
  return emitSessionEvent.mock.calls
    .map(([, event]) => event)
    .filter((event) => event?.type === 'auto_compact_state')
    .map((event) => event.compactionNotice ?? null)
}

function eventTypes(emitSessionEvent) {
  return emitSessionEvent.mock.calls.map(([, event]) => event.type)
}

describe('maybeAutoCompactSession notice projection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('publishes summarizing, then clears it on success', async () => {
    const emitSessionEvent = vi.fn()
    const persistSession = vi.fn(async () => {})
    const session = makeSession()

    const result = await maybeAutoCompactSession({
      session,
      messages: longHistory(),
      emitSessionEvent,
      persistSession,
    })

    expect(result.compacted).toBe(true)
    const phases = noticeEvents(emitSessionEvent).map((notice) => notice?.phase ?? null)
    expect(phases).toEqual([COMPACTION_NOTICE_PHASES.SUMMARIZING, null])
    expect(session.compactionNotice).toBeNull()
  })

  it('never asks for approval — no approval id, no approval events', async () => {
    const emitSessionEvent = vi.fn()
    const session = makeSession()

    await maybeAutoCompactSession({
      session,
      messages: longHistory(),
      emitSessionEvent,
      persistSession: vi.fn(async () => {}),
    })

    const types = eventTypes(emitSessionEvent)
    expect(types).not.toContain('auto_compact_approval_required')
    expect(types).not.toContain('auto_compact_approval_settled')
    const published = noticeEvents(emitSessionEvent).filter(Boolean)
    expect(published).not.toHaveLength(0)
    for (const notice of published) {
      expect(notice).not.toHaveProperty('approvalId')
    }
  })

  it('stays silent below the threshold', async () => {
    const emitSessionEvent = vi.fn()
    const session = makeSession()

    const result = await maybeAutoCompactSession({
      session,
      messages: [
        textMessage('user', 4),
        {
          ...textMessage('assistant', 4),
          usage: { input: 100, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 100 },
        },
      ],
      emitSessionEvent,
      persistSession: vi.fn(async () => {}),
    })

    expect(result).toMatchObject({ compacted: false, reason: 'below_threshold' })
    expect(noticeEvents(emitSessionEvent)).toEqual([])
  })

  it('reports a missing context window instead of silently skipping', async () => {
    const emitSessionEvent = vi.fn()
    const session = makeSession({ model: {} })

    const result = await maybeAutoCompactSession({
      session,
      messages: [textMessage('user', 4), textMessage('assistant', 4)],
      emitSessionEvent,
      persistSession: vi.fn(async () => {}),
    })

    expect(result).toMatchObject({ compacted: false, reason: 'missing_context_window' })
    expect(noticeEvents(emitSessionEvent)).toEqual([])
  })

  it('reports unknown usage only when there is nothing to estimate', async () => {
    const emitSessionEvent = vi.fn()
    const session = makeSession()

    const result = await maybeAutoCompactSession({
      session,
      messages: [],
      emitSessionEvent,
      persistSession: vi.fn(async () => {}),
    })

    expect(result).toMatchObject({ compacted: false, reason: 'unknown_usage' })
    expect(noticeEvents(emitSessionEvent)).toEqual([])
  })

  it('compacts from the local estimate alone when no response ever reported usage', async () => {
    const emitSessionEvent = vi.fn()
    const persistSession = vi.fn(async () => {})
    const session = makeSession()
    const messages = []
    for (let turn = 0; turn < 6; turn++) {
      messages.push({ ...textMessage('user', 0), content: [{ type: 'text', text: '大模型的上下文窗口是指模型在生成回复时能够同时处理的输入和输出总长度。'.repeat(10) }] })
      messages.push(textMessage('assistant', 200))
    }

    const result = await maybeAutoCompactSession({ session, messages, emitSessionEvent, persistSession })

    expect(result.compacted).toBe(true)
    expect(result.usage.inputTokenSource).toBe('estimated')
    expect(result.usage.breakdown.providerUsageTokens).toBe(0)
    const phases = noticeEvents(emitSessionEvent).map((notice) => notice?.phase ?? null)
    expect(phases).toEqual([COMPACTION_NOTICE_PHASES.SUMMARIZING, null])
  })

  it('does not compact again from the estimate when nothing new arrived after compaction', async () => {
    const emitSessionEvent = vi.fn()
    const persistSession = vi.fn(async () => {})
    const session = makeSession()
    const messages = []
    for (let turn = 0; turn < 6; turn++) {
      messages.push({ ...textMessage('user', 0), content: [{ type: 'text', text: '大模型的上下文窗口是指模型在生成回复时能够同时处理的输入和输出总长度。'.repeat(10) }] })
      messages.push(textMessage('assistant', 200))
    }

    const first = await maybeAutoCompactSession({ session, messages, emitSessionEvent, persistSession })
    expect(first.compacted).toBe(true)
    expect(first.usage.inputTokenSource).toBe('estimated')
    expect(first.usage.inputTokens).toBeGreaterThan(500)

    const compactedMessages = session.agent.state.messages
    expect(session.contextCompaction?.summaryMessage).toBeTruthy()
    emitSessionEvent.mockClear()
    const again = await maybeAutoCompactSession({ session, messages: compactedMessages, emitSessionEvent, persistSession })

    expect(again).toMatchObject({ compacted: false, reason: 'below_threshold' })
    expect(again.usage.inputTokenSource).toBe('estimated')
    expect(again.usage.inputTokens).toBeGreaterThan(0)
    expect(again.usage.inputTokens).toBeLessThan(first.usage.inputTokens / 5)
    expect(noticeEvents(emitSessionEvent)).toEqual([])
  })

  it('refuses a second compaction when the estimate still looks full but no new message arrived', async () => {
    const emitSessionEvent = vi.fn()
    const persistSession = vi.fn(async () => {})
    const session = makeSession()
    const messages = []
    for (let turn = 0; turn < 6; turn++) {
      messages.push({ ...textMessage('user', 0), content: [{ type: 'text', text: '大模型的上下文窗口是指模型在生成回复时能够同时处理的输入和输出总长度。'.repeat(10) }] })
      messages.push(textMessage('assistant', 200))
    }

    const { compactConversation } = await import('../../server/conversation-compaction.mjs')
    compactConversation.mockResolvedValueOnce({
      summary: '摘要写得很长，压缩后仍然超过阈值。'.repeat(120),
      originalApproxChars: 4000,
      finalApproxChars: 2000,
    })
    const first = await maybeAutoCompactSession({ session, messages, emitSessionEvent, persistSession })
    expect(first.compacted).toBe(true)

    compactConversation.mockClear()
    emitSessionEvent.mockClear()

    const again = await maybeAutoCompactSession({ session, messages: session.agent.state.messages, emitSessionEvent, persistSession })

    expect(again.usage.inputTokenSource).toBe('estimated')
    expect(again.usage.inputTokens).toBeGreaterThan(500)
    expect(again).toMatchObject({ compacted: false, reason: 'not_enough_new_messages' })
    expect(compactConversation).not.toHaveBeenCalled()
    expect(noticeEvents(emitSessionEvent)).toEqual([])
  })

  it('clears the notice when summarizing throws and reports auto_compact_failed', async () => {
    const emitSessionEvent = vi.fn()
    const session = makeSession()
    const { compactConversation } = await import('../../server/conversation-compaction.mjs')
    compactConversation.mockRejectedValueOnce(new Error('upstream exploded'))

    const result = await maybeAutoCompactSession({
      session,
      messages: longHistory(),
      emitSessionEvent,
      persistSession: vi.fn(async () => {}),
    })

    expect(result).toMatchObject({ compacted: false, reason: 'error' })
    expect(session.compactionNotice).toBeNull()
    expect(noticeEvents(emitSessionEvent).at(-1)).toBeNull()
    expect(eventTypes(emitSessionEvent)).toContain('auto_compact_failed')
  })

  it('does not compact again when nothing new arrived since the last compaction', async () => {
    const emitSessionEvent = vi.fn()
    const messages = longHistory()
    const session = makeSession({
      contextCompaction: {
        summaryMessage: textMessage('user'),
        compactedAt: new Date(Date.now() + 60_000).toISOString(),
        sourceMessageCount: messages.length + 10,
      },
    })

    const result = await maybeAutoCompactSession({
      session,
      messages,
      emitSessionEvent,
      persistSession: vi.fn(async () => {}),
    })

    expect(result).toMatchObject({ compacted: false })
    expect(noticeEvents(emitSessionEvent)).toEqual([])
  })
})
