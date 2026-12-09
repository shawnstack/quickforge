import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../server/storage.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    readStore: vi.fn(async () => ({ 'auto-compact-settings': { enabled: true, thresholdPercent: 80 } })),
  }
})

vi.mock('../../server/conversation-compaction.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    compactConversation: vi.fn(async () => ({ summary: 'SUMMARY TEXT' })),
    saveCompactBackup: vi.fn(async () => {}),
  }
})

const { maybeAutoCompactSession, requestForceCompaction } = await import('../../server/auto-compaction.mjs')
const { compactConversation } = await import('../../server/conversation-compaction.mjs')

function textMessage(role, text) {
  return { role, content: [{ type: 'text', text }], timestamp: new Date().toISOString() }
}

function makeSession() {
  const messages = [
    textMessage('user', 'first ask'),
    textMessage('assistant', 'first answer'),
    textMessage('user', 'second ask'),
    textMessage('assistant', 'second answer'),
  ]
  return {
    sessionId: 'force-compaction-test',
    model: { id: 'test-model', contextWindow: 200000 },
    thinkingLevel: 'off',
    getApiKey: () => 'test-key',
    agent: { state: { systemPrompt: 'system prompt', tools: [], messages } },
  }
}

function run(session) {
  return maybeAutoCompactSession({
    session,
    messages: session.agent.state.messages,
    emitSessionEvent: () => {},
    persistSession: async () => {},
    logger: { warn: () => {}, info: () => {} },
  })
}

describe('forced compaction bypasses the threshold gate', () => {
  beforeEach(() => {
    compactConversation.mockClear()
  })

  it('leaves a below-threshold session alone when nobody asked', async () => {
    const session = makeSession()
    const result = await run(session)
    expect(result.compacted).toBe(false)
    expect(result.reason).toBe('below_threshold')
    expect(compactConversation).not.toHaveBeenCalled()
    expect(session.contextCompaction).toBeUndefined()
  })

  it('still compacts when the usage is unknown but the session asked', async () => {
    const session = makeSession()
    requestForceCompaction(session, { reason: 'agent_request' })
    const result = await run(session)
    expect(result.compacted).toBe(true)
    expect(result.reason).toBe('agent_compact')
  })

  it('compacts a below-threshold session when the session asked for it', async () => {
    const session = makeSession()
    requestForceCompaction(session, { reason: 'agent_request' })
    const result = await run(session)
    expect(result.compacted).toBe(true)
    expect(result.reason).toBe('agent_compact')
    expect(compactConversation).toHaveBeenCalledTimes(1)
    const messages = session.agent.state.messages
    const summaryMessage = messages[messages.length - 1]
    expect(summaryMessage.content[0].text).toContain('<compact_summary>')
    expect(summaryMessage.content[0].text).toContain('SUMMARY TEXT')
    expect(session.forceCompaction).toBeNull()
    const second = await run(session)
    expect(second.compacted).toBe(false)
    expect(compactConversation).toHaveBeenCalledTimes(1)
  })

  it('drops the request when compaction is disabled by the user', async () => {
    const { readStore } = await import('../../server/storage.mjs')
    readStore.mockResolvedValueOnce({ 'auto-compact-settings': { enabled: false, thresholdPercent: 80 } })
    const session = makeSession()
    requestForceCompaction(session, { reason: 'agent_request' })
    const result = await run(session)
    expect(result.compacted).toBe(false)
    expect(result.reason).toBe('disabled')
    expect(session.forceCompaction).toBeNull()
  })
})
