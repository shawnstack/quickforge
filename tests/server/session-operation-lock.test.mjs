import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  agentSessions: new Map(),
  syncSessionFromStorage: vi.fn(),
  restoreAgent: vi.fn(),
  refreshSessionRuntime: vi.fn(),
  ensureFullyMaterialized: vi.fn(),
  compactSessionNow: vi.fn(),
  requestForceCompaction: vi.fn(),
  persistSession: vi.fn(),
  readProjectConfig: vi.fn(),
  emitSessionEvent: vi.fn(),
  updateSessionMessages: vi.fn((session, messages) => {
    session.agent.state.messages = messages
  }),
  getSessionContextUsage: vi.fn(() => ({ percent: 10, inputTokens: 1000 })),
}))

vi.mock('../../server/agent-session-store.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  agentSessions: mocks.agentSessions,
}))

vi.mock('../../server/agent-session-lifecycle.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  syncSessionFromStorage: mocks.syncSessionFromStorage,
  restoreAgent: mocks.restoreAgent,
  refreshSessionRuntime: mocks.refreshSessionRuntime,
  ensureFullyMaterialized: mocks.ensureFullyMaterialized,
}))

vi.mock('../../server/agent-compaction.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  compactSessionNow: mocks.compactSessionNow,
}))

vi.mock('../../server/auto-compaction.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  requestForceCompaction: mocks.requestForceCompaction,
}))

vi.mock('../../server/agent-persistence.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  persistSession: mocks.persistSession,
}))

vi.mock('../../server/project-config.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  readProjectConfig: mocks.readProjectConfig,
}))

vi.mock('../../server/agent-session-events.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  emitSessionEvent: mocks.emitSessionEvent,
  updateSessionMessages: mocks.updateSessionMessages,
  getSessionContextUsage: mocks.getSessionContextUsage,
}))

const {
  tryAcquireSessionOperation,
  getActiveSessionOperation,
  isSessionOperationActive,
  sessionOperationConflictError,
} = await import('../../server/session-operation-lock.mjs')
const {
  runPrompt,
  continueSession,
  requestSessionCompaction,
  rollbackSessionMessages,
  isSessionFileRollbackBusy,
} = await import('../../server/agent-manager.mjs')

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeSession(sessionId, overrides = {}) {
  const promptMock = vi.fn(() => Promise.resolve())
  const continueMock = vi.fn(() => Promise.resolve())
  return {
    sessionId,
    status: 'idle',
    title: 'Test',
    titleSource: 'manual',
    abortPending: false,
    goalRunSettling: false,
    projectId: null,
    model: { id: 'mock', provider: 'mock', api: 'openai-completions' },
    runtimeToolExecutions: new Map(),
    agent: {
      state: {
        isStreaming: false,
        messages: [{ role: 'user', content: 'first', timestamp: 1 }],
        pendingToolCalls: new Set(),
      },
      prompt: promptMock,
      continue: continueMock,
    },
    ...overrides,
  }
}

describe('session-operation-lock unit semantics', () => {
  it('acquires exclusively per session and prevents stale release from clearing a newer holder', () => {
    const first = tryAcquireSessionOperation('lock-u1', 'prompt')
    expect(first.ok).toBe(true)
    expect(isSessionOperationActive('lock-u1')).toBe(true)
    expect(getActiveSessionOperation('lock-u1')).toBe('prompt')

    const second = tryAcquireSessionOperation('lock-u1', 'rollback')
    expect(second).toEqual({ ok: false, activeOperation: 'prompt' })

    const other = tryAcquireSessionOperation('lock-u2', 'prompt')
    expect(other.ok).toBe(true)
    other.release()

    first.release()
    expect(isSessionOperationActive('lock-u1')).toBe(false)

    const third = tryAcquireSessionOperation('lock-u1', 'rollback')
    expect(third.ok).toBe(true)
    // Releasing the already-released first token must not disturb the third holder.
    first.release()
    expect(getActiveSessionOperation('lock-u1')).toBe('rollback')
    third.release()
    expect(isSessionOperationActive('lock-u1')).toBe(false)
  })

  it('maps active operation conflicts to stable 409 error codes', () => {
    expect(sessionOperationConflictError('prompt', 'prompt')).toMatchObject({
      statusCode: 409,
      errorCode: 'GENERATION_ALREADY_RUNNING',
    })
    expect(sessionOperationConflictError('prompt', 'rollback')).toMatchObject({
      statusCode: 409,
      errorCode: 'GENERATION_STILL_RUNNING_BEFORE_ROLLBACK',
    })
    expect(sessionOperationConflictError('rollback', 'prompt')).toMatchObject({
      statusCode: 409,
      errorCode: 'SESSION_WRITE_CONFLICT',
      activeOperation: 'rollback',
    })
  })
})

describe('session operation concurrency guards (TOCTOU elimination)', () => {
  beforeEach(() => {
    mocks.agentSessions.clear()
    mocks.syncSessionFromStorage.mockReset()
    mocks.restoreAgent.mockReset()
    mocks.refreshSessionRuntime.mockReset()
    mocks.ensureFullyMaterialized.mockReset()
    mocks.compactSessionNow.mockReset()
    mocks.requestForceCompaction.mockReset()
    mocks.persistSession.mockReset()
    mocks.readProjectConfig.mockReset()
    mocks.emitSessionEvent.mockReset()
    mocks.refreshSessionRuntime.mockResolvedValue(undefined)
    mocks.ensureFullyMaterialized.mockResolvedValue([])
    mocks.persistSession.mockResolvedValue({})
    mocks.readProjectConfig.mockResolvedValue({ projects: [] })
    mocks.compactSessionNow.mockResolvedValue({ compacted: true, summary: 'ok' })
  })

  it('blocks a second concurrent runPrompt during the async prelude before isStreaming flips', async () => {
    const gate = deferred()
    const session = makeSession('race-prompt')
    mocks.agentSessions.set('race-prompt', session)
    mocks.syncSessionFromStorage.mockImplementation(() => gate.promise)

    const first = runPrompt('race-prompt', 'from window A')
    expect(isSessionOperationActive('race-prompt')).toBe(true)
    expect(isSessionFileRollbackBusy('race-prompt')).toBe(true)

    await expect(runPrompt('race-prompt', 'from window B')).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'GENERATION_ALREADY_RUNNING',
    })

    gate.resolve(session)
    await first

    expect(session.agent.prompt).toHaveBeenCalledTimes(1)
    expect(isSessionOperationActive('race-prompt')).toBe(false)
  })

  it('blocks rollback while runPrompt is still in its async prelude and blocks runPrompt while rollback is in flight', async () => {
    const promptGate = deferred()
    const session = makeSession('race-prompt-rollback')
    mocks.agentSessions.set('race-prompt-rollback', session)
    mocks.syncSessionFromStorage.mockImplementation(() => promptGate.promise)

    const promptPromise = runPrompt('race-prompt-rollback', 'hello')
    await expect(rollbackSessionMessages('race-prompt-rollback', 0)).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'GENERATION_STILL_RUNNING_BEFORE_ROLLBACK',
    })
    promptGate.resolve(session)
    await promptPromise

    const rollbackGate = deferred()
    mocks.ensureFullyMaterialized.mockImplementation(() => rollbackGate.promise)
    const rollbackPromise = rollbackSessionMessages('race-prompt-rollback', 0)

    await expect(runPrompt('race-prompt-rollback', 'concurrent prompt')).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'SESSION_WRITE_CONFLICT',
    })
    await expect(continueSession('race-prompt-rollback')).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'SESSION_WRITE_CONFLICT',
    })

    rollbackGate.resolve([])
    await rollbackPromise
    expect(isSessionOperationActive('race-prompt-rollback')).toBe(false)
  })

  it('blocks concurrent idle compaction while preserving deferred compaction during streaming', async () => {
    const compactGate = deferred()
    const session = makeSession('race-compact')
    mocks.agentSessions.set('race-compact', session)
    mocks.compactSessionNow.mockImplementation(() => compactGate.promise)

    const first = requestSessionCompaction('race-compact')
    await expect(requestSessionCompaction('race-compact')).rejects.toMatchObject({
      statusCode: 409,
      errorCode: 'GENERATION_ALREADY_RUNNING',
    })
    compactGate.resolve({ compacted: true, summary: 'done' })
    await expect(first).resolves.toMatchObject({ compacted: true })

    session.agent.state.isStreaming = true
    const scheduled = await requestSessionCompaction('race-compact', { selfRequest: true })
    expect(scheduled).toMatchObject({ scheduled: true, compacted: false })
    expect(mocks.requestForceCompaction).toHaveBeenCalledTimes(1)
  })

  it('releases the lock when the winning operation throws so subsequent writes succeed', async () => {
    const session = makeSession('race-release-on-error')
    mocks.agentSessions.set('race-release-on-error', session)
    mocks.syncSessionFromStorage.mockRejectedValueOnce(new Error('storage hiccup'))

    await expect(runPrompt('race-release-on-error', 'first')).rejects.toThrow('storage hiccup')
    expect(isSessionOperationActive('race-release-on-error')).toBe(false)

    mocks.syncSessionFromStorage.mockResolvedValueOnce(session)
    await expect(runPrompt('race-release-on-error', 'second')).resolves.toMatchObject({ sessionId: 'race-release-on-error' })
    expect(session.agent.prompt).toHaveBeenCalledTimes(1)
  })
})
