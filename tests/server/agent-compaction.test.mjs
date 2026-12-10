import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_AUTO_COMPACT_SETTINGS,
  compactSession,
  compactSessionInPlace,
  compactSessionNow,
  emitSessionEvent,
  emittedTypes,
  expectNoticeEnterThenClear,
  initialUserMessage,
  mainEmittedTypes,
  makeSession,
  noticePhases,
  persistSession,
  readAutoCompactSettings,
  resetSessionCompaction,
  setupCompactionTestHooks,
  textMessage,
} from './helpers/agent-compaction-test-helpers.mjs'

setupCompactionTestHooks()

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
