import { beforeEach, describe, expect, it, vi } from 'vitest'

const generateAiTitle = vi.fn()
const persistSession = vi.fn(async () => {})
const emitSessionEvent = vi.fn()

vi.mock('../../server/session-utils.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, generateAiTitle }
})
vi.mock('../../server/agent-persistence.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, persistSession }
})
vi.mock('../../server/agent-session-events.mjs', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, emitSessionEvent }
})

const { scheduleSessionTitleGeneration } = await import('../../server/agent-run-events.mjs')
const { agentSessions } = await import('../../server/agent-session-store.mjs')
const { updateSessionTitle } = await import('../../server/agent-session-updaters.mjs')

function makeSession(overrides = {}) {
  return {
    sessionId: 'session-1',
    title: 'Compacted: Original chat',
    titleSource: 'fallback',
    titleGenerationId: 0,
    titleGenerationPromise: null,
    titleGenerationPromiseId: null,
    model: { provider: 'mock', id: 'mock-model' },
    thinkingLevel: 'off',
    getApiKey: undefined,
    ...overrides,
  }
}

describe('async session title generation', () => {
  beforeEach(() => {
    generateAiTitle.mockReset()
    persistSession.mockClear()
    emitSessionEvent.mockClear()
  })

  it('applies an AI title that arrives later and broadcasts it', async () => {
    let releaseTitle
    generateAiTitle.mockImplementationOnce(() => new Promise((resolve) => {
      releaseTitle = () => resolve('Better title')
    }))
    const session = makeSession()

    scheduleSessionTitleGeneration(session, { role: 'user', content: 'summary' })
    expect(session.title).toBe('Compacted: Original chat')

    releaseTitle()
    await session.titleGenerationPromise

    expect(session.title).toBe('Better title')
    expect(session.titleSource).toBe('ai')
    expect(emitSessionEvent).toHaveBeenCalledWith(session, {
      type: 'title_updated',
      title: 'Better title',
      titleSource: 'ai',
    })
  })

  it('drops a late AI title after the user renamed the session in the meantime', async () => {
    let releaseTitle
    generateAiTitle.mockImplementationOnce(() => new Promise((resolve) => {
      releaseTitle = () => resolve('Late AI title')
    }))
    const session = makeSession()

    scheduleSessionTitleGeneration(session, { role: 'user', content: 'summary' })

    session.titleGenerationId += 1
    session.title = 'user picked title'
    session.titleSource = 'manual'

    releaseTitle()
    await session.titleGenerationPromise

    expect(session.title).toBe('user picked title')
    expect(session.titleSource).toBe('manual')
    expect(persistSession).not.toHaveBeenCalled()
    expect(emitSessionEvent).not.toHaveBeenCalled()
  })

  it('does not broadcast an AI title whose persist failed and restores the fallback title', async () => {
    generateAiTitle.mockResolvedValueOnce('Better title')
    persistSession.mockResolvedValueOnce(null)
    const session = makeSession()

    scheduleSessionTitleGeneration(session, { role: 'user', content: 'summary' })
    await session.titleGenerationPromise

    expect(session.title).toBe('Compacted: Original chat')
    expect(session.titleSource).toBe('fallback')
    expect(emitSessionEvent).not.toHaveBeenCalled()
  })

  it('keeps a manual rename intact when the in-flight AI title fails to persist', async () => {
    let releaseTitle
    generateAiTitle.mockImplementationOnce(() => new Promise((resolve) => {
      releaseTitle = () => resolve('Better title')
    }))
    let markPersistStarted
    const persistStarted = new Promise((resolve) => { markPersistStarted = resolve })
    let releasePersist
    persistSession.mockImplementationOnce(() => {
      markPersistStarted()
      return new Promise((resolve) => { releasePersist = () => resolve(null) })
    })
    const session = makeSession({ sessionId: 'session-title-persist-race' })
    agentSessions.set(session.sessionId, session)

    try {
      scheduleSessionTitleGeneration(session, { role: 'user', content: 'summary' })
      releaseTitle()
      await persistStarted
      await updateSessionTitle(session.sessionId, 'Manual title')
      releasePersist()
      await session.titleGenerationPromise

      expect(session.title).toBe('Manual title')
      expect(session.titleSource).toBe('manual')
      expect(emitSessionEvent).toHaveBeenCalledTimes(1)
      expect(emitSessionEvent).toHaveBeenCalledWith(session, {
        type: 'title_updated',
        title: 'Manual title',
        titleSource: 'manual',
      })
    } finally {
      agentSessions.delete(session.sessionId)
    }
  })

  it('drops a late AI title when the rename goes through the real updateSessionTitle updater', async () => {
    let releaseTitle
    generateAiTitle.mockImplementationOnce(() => new Promise((resolve) => {
      releaseTitle = () => resolve('Late AI title')
    }))
    const session = makeSession({ sessionId: 'session-real-rename' })
    agentSessions.set(session.sessionId, session)

    try {
      scheduleSessionTitleGeneration(session, { role: 'user', content: 'summary' })
      await updateSessionTitle(session.sessionId, 'Real manual title')

      releaseTitle()
      await session.titleGenerationPromise

      expect(session.title).toBe('Real manual title')
      expect(session.titleSource).toBe('manual')
      expect(emitSessionEvent).toHaveBeenCalledTimes(1)
      expect(emitSessionEvent).toHaveBeenCalledWith(session, {
        type: 'title_updated',
        title: 'Real manual title',
        titleSource: 'manual',
      })
    } finally {
      agentSessions.delete(session.sessionId)
    }
  })
})
