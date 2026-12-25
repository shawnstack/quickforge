import { describe, expect, it, vi } from 'vitest'
import { deferred, flushAllAsync, latestEventSource, setupServerAgentTestLifecycle } from './helpers/server-agent-test-helpers'

const messages = Array.from({ length: 8 }, (_, index) => ({
  role: index % 2 === 0 ? 'user' : 'assistant', content: `m${index}`, timestamp: 100 + index,
}))
const usage = { usedTokens: 100 }
const response = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
const page = (items = messages.slice(0, 6), logVersion = 7) => response({ messages: items, count: items.length, logVersion })
const emit = (event: Record<string, unknown>, type = 'state') => latestEventSource().emit(type, { sessionId: 'win', ...event })

async function openWindow(after = 4) {
  const fetch = vi.fn().mockResolvedValueOnce(response({
    messages: messages.slice(after, 6), messagesAfter: after, logVersion: 7, contextUsage: usage,
  }))
  vi.stubGlobal('fetch', fetch)
  const { ServerAgent } = await import('../../src/lib/server-agent')
  const { agent } = await ServerAgent.loadView('win')
  fetch.mockClear()
  return { agent, fetch }
}

describe('ServerAgent absolute history windows', () => {
  setupServerAgentTestLifecycle()

  it.each(['state', 'incremental', 'GET'])('merges %s projections into hydrated history without duplicate notifications', async (transport) => {
    const { agent, fetch } = await openWindow()
    try {
      fetch.mockResolvedValueOnce(page())
      await agent.hydrateFullHistory()
      const events: string[] = []
      agent.subscribe((event) => { if (event.type === 'message_metadata_updated') events.push(event.type) })
      const deliver = async (snapshot: object) => {
        if (transport === 'GET') {
          fetch.mockResolvedValueOnce(response(snapshot))
          await agent.syncState()
        } else emit({ ...snapshot, messagesIncremental: transport === 'incremental' })
      }
      const original = agent.state.messages
      await deliver({ messagesAfter: 4, messages: messages.slice(4, 6), logVersion: 8, contextUsage: usage })
      expect(agent.state.messages).toBe(original)
      expect(events).toHaveLength(0)
      const edited = { ...messages[5], content: 'final' }
      await deliver({ messagesAfter: 5, messages: [edited, messages[6]], messagesSummary: { count: 7, logVersion: 9 }, contextUsage: usage })
      await deliver({ messagesAfter: 5, messages: messages.slice(5), logVersion: 8, contextUsage: null })
      expect(agent.messageOffset).toBe(0)
      expect(agent.state.messages).toEqual([...messages.slice(0, 5), edited, messages[6]])
      expect(agent.state.contextUsage).toEqual(usage)
      expect(events).toHaveLength(1)
    } finally { agent.dispose() }
  })

  it('keeps the local window through gaps until /messages fills the missing range', async () => {
    const { agent, fetch } = await openWindow(0)
    const pending = deferred<unknown>()
    fetch.mockReturnValueOnce(pending.promise)
    try {
      emit({ messagesAfter: 7, messages: [messages[7]], messagesIncremental: true, logVersion: 8, contextUsage: usage })
      expect(agent.state.messages).toEqual(messages.slice(0, 6))
      expect(fetch.mock.calls[0][0]).toContain('/messages?after=6')
      pending.resolve(response({ messages: messages.slice(6), count: 8, after: 6, logVersion: 8 }))
      await flushAllAsync()
      expect(agent.state.messages).toEqual(messages)
      expect(agent.state.contextUsage).toEqual(usage)
    } finally { agent.dispose() }
  })

  it('does not reapply stale GET gap metadata after a newer replacement', async () => {
    const { agent, fetch } = await openWindow(0)
    const pending = deferred<unknown>()
    fetch.mockResolvedValueOnce(response({ messagesAfter: 7, messages: [messages[7]], logVersion: 8, contextUsage: null }))
      .mockReturnValueOnce(pending.promise)
    try {
      const sync = agent.syncState()
      await flushAllAsync()
      expect(fetch.mock.calls[1][0]).toContain('/messages?after=6')
      emit({ messages: messages.slice(0, 2), logVersion: 9, contextUsage: usage }, 'messages_replaced')
      pending.resolve(response({ messages: messages.slice(6), count: 8, after: 6, logVersion: 8 }))
      await sync
      expect(agent.state.messages).toEqual(messages.slice(0, 2))
      expect(agent.state.contextUsage).toEqual(usage)
    } finally { agent.dispose() }
  })

  it('respects real replacement and newer truncation, including a stale replacement after both', async () => {
    const { agent } = await openWindow(0)
    try {
      emit({ messagesAfter: 4, messages: messages.slice(4, 6), messagesReplaced: true, logVersion: 8 })
      expect(agent.messageOffset).toBe(4)
      emit({ messagesAfter: 3, messages: messages.slice(3, 5), logVersion: 9 })
      emit({ messagesAfter: 4, messages: messages.slice(4), messagesReplaced: true, logVersion: 8 })
      expect(agent.messageOffset).toBe(3)
      expect(agent.state.messages).toEqual(messages.slice(3, 5))
    } finally { agent.dispose() }
  })

  it('uses absolute coordinates for same-count streaming tail markers', async () => {
    const { agent } = await openWindow(0)
    const marker = { kind: 'execution', finishedAt: 700 }
    try {
      agent.state.isStreaming = true
      emit({ messagesAfter: 5, messages: [{ ...messages[5], content: 'stale', details: { quickforgeGoalIteration: marker } }] })
      expect(agent.state.messages[5]).toEqual({ ...messages[5], details: { quickforgeGoalIteration: marker } })
    } finally { agent.dispose() }
  })

  it('uses rollback window coordinates and ignores an older log on the next sync', async () => {
    const { agent, fetch } = await openWindow(0)
    try {
      const session = { messages: messages.slice(2, 5), messagesAfter: 2, logVersion: 10, contextUsage: usage }
      fetch.mockResolvedValueOnce(response({ session }))
      await agent.rollback(5)
      expect(agent.messageOffset).toBe(2)
      emit({ messagesAfter: 0, messages, logVersion: 9 })
      expect(agent.state.messages).toEqual(session.messages)
      fetch.mockResolvedValueOnce(response({ session: { messages: messages.slice(0, 3) } }))
      await agent.rollback(1)
      expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ messageIndex: 3 })
      expect(agent.messageOffset).toBe(0)
    } finally { agent.dispose() }
  })

  it('preserves same-length edits and usage and captures the anchor immediately before the prepend', async () => {
    const { agent, fetch } = await openWindow()
    const pending = deferred<unknown>()
    fetch.mockReturnValueOnce(pending.promise)
    try {
      const edited = { ...messages[5], content: 'final' }
      const capture = vi.fn(() => { expect(agent.state.messages).toEqual([messages[4], edited]) })
      const loading = agent.hydrateFullHistory(capture)
      expect(capture).not.toHaveBeenCalled()
      emit({ message: edited, logVersion: 8, contextUsage: usage }, 'message_end')
      pending.resolve(page())
      expect(await loading).toBe(true)
      expect(capture).toHaveBeenCalledOnce()
      expect(agent.state.messages).toEqual([...messages.slice(0, 5), edited])
      expect(agent.state.contextUsage).toEqual(usage)
    } finally { agent.dispose() }
  })

  it('does not resurrect a replaced window when an earlier full read finishes', async () => {
    const { agent, fetch } = await openWindow()
    const pending = deferred<unknown>()
    fetch.mockReturnValueOnce(pending.promise)
    try {
      const capture = vi.fn()
      const loading = agent.hydrateFullHistory(capture)
      emit({ messages: messages.slice(2, 5), messagesAfter: 2, logVersion: 8 }, 'messages_replaced')
      pending.resolve(page())
      expect(await loading).toBe(false)
      expect(capture).not.toHaveBeenCalled()
      expect(agent.messageOffset).toBe(2)
      expect(agent.state.messages).toEqual(messages.slice(2, 5))
    } finally { agent.dispose() }
  })

  it('keeps the later hydration when an older read returns last', async () => {
    const { agent, fetch } = await openWindow()
    const pending = deferred<unknown>()
    fetch.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(page(messages.slice(0, 7), 9))
    try {
      const capture = vi.fn()
      const earlier = agent.hydrateFullHistory(capture)
      expect(await agent.hydrateFullHistory()).toBe(true)
      pending.resolve(page(messages.map((m) => ({ ...m, content: 'old' })), 8))
      await earlier
      expect(capture).not.toHaveBeenCalled()
      expect(agent.state.messages).toEqual(messages.slice(0, 7))
    } finally { agent.dispose() }
  })

  it('does not mark an incomplete or stale prefix as fully hydrated', async () => {
    const { agent, fetch } = await openWindow()
    fetch.mockResolvedValueOnce(page(messages.slice(0, 2))).mockResolvedValueOnce(page(messages, 6))
    try {
      expect(await agent.hydrateFullHistory()).toBe(false)
      expect(await agent.hydrateFullHistory()).toBe(false)
      expect(agent.messageOffset).toBe(4)
      expect(agent.state.messages).toEqual(messages.slice(4, 6))
    } finally { agent.dispose() }
  })

  it('rejects mixed-version pages instead of declaring a partial prefix complete', async () => {
    const { agent, fetch } = await openWindow()
    fetch.mockResolvedValueOnce(response({ messages: messages.slice(0, 3), count: 6, logVersion: 7, hasMore: true }))
      .mockResolvedValueOnce(response({ messages: messages.slice(3, 6), count: 6, logVersion: 8, hasMore: false }))
    try {
      expect(await agent.hydrateFullHistory()).toBe(false)
      expect(agent.messageOffset).toBe(4)
      expect(agent.state.messages).toEqual(messages.slice(4, 6))
    } finally { agent.dispose() }
  })

  it('does not adopt a tail from a stale page when newer SSE edits arrive mid-flight', async () => {
    const { agent, fetch } = await openWindow()
    const pending = deferred<unknown>()
    fetch.mockReturnValueOnce(pending.promise)
    try {
      const loading = agent.hydrateFullHistory()
      const edited = { ...messages[5], content: 'fresh' }
      emit({ messages: [edited], messagesAfter: 5, logVersion: 9 })
      pending.resolve(page(messages, 8))
      expect(await loading).toBe(true)
      expect(agent.state.messages).toEqual([...messages.slice(0, 5), edited])
    } finally { agent.dispose() }
  })

  it('shares the backoff cycle across callers and resolves all waiters on dispose', async () => {
    vi.useFakeTimers()
    const { agent, fetch } = await openWindow()
    fetch.mockResolvedValue({ ok: false, status: 503, json: async () => ({}) })
    const first = agent.ensureFullHistory()
    const second = agent.ensureFullHistory()
    await vi.advanceTimersByTimeAsync(0)
    agent.dispose()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(await Promise.all([first, second])).toEqual([false, false])
  })
})
