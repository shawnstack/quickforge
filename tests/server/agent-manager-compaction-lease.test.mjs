import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  agentSessions: new Map(),
  compactSessionNow: vi.fn(),
  requestForceCompaction: vi.fn(),
  getSessionContextUsage: vi.fn(() => ({ percent: 12, inputTokens: 1200 })),
}))

vi.mock('../../server/agent-session-store.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  agentSessions: mocks.agentSessions,
}))

vi.mock('../../server/agent-compaction.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  compactSessionNow: mocks.compactSessionNow,
}))

vi.mock('../../server/auto-compaction.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  requestForceCompaction: mocks.requestForceCompaction,
}))

vi.mock('../../server/agent-session-events.mjs', async (importOriginal) => ({
  ...(await importOriginal()),
  getSessionContextUsage: mocks.getSessionContextUsage,
}))

const { requestSessionCompaction } = await import('../../server/agent-manager.mjs')

const SESSION_ID = 'session-compact'

function leaseHeld() {
  const error = new Error('This session is open for writing in another window')
  error.statusCode = 409
  error.errorCode = 'SESSION_LEASE_HELD'
  return error
}

function putSession({ running }) {
  mocks.agentSessions.set(SESSION_ID, {
    sessionId: SESSION_ID,
    abortPending: false,
    agent: { state: { isStreaming: running } },
  })
}

describe('requestSessionCompaction 的写租约边界', () => {
  beforeEach(() => {
    mocks.agentSessions.clear()
    mocks.compactSessionNow.mockReset()
    mocks.requestForceCompaction.mockReset()
    mocks.getSessionContextUsage.mockClear()
    mocks.compactSessionNow.mockResolvedValue({ compacted: true, summary: '摘要', usageAfter: { percent: 4 } })
  })

  it('运行中的自我请求跳过租约，只登记强制压缩标记', async () => {
    putSession({ running: true })
    const assertWriteAccess = vi.fn(() => { throw leaseHeld() })

    const result = await requestSessionCompaction(SESSION_ID, {
      reason: 'agent_request',
      selfRequest: true,
      assertWriteAccess,
    })

    expect(assertWriteAccess).not.toHaveBeenCalled()
    expect(mocks.requestForceCompaction).toHaveBeenCalledTimes(1)
    expect(mocks.compactSessionNow).not.toHaveBeenCalled()
    expect(result).toMatchObject({ scheduled: true, compacted: false, reason: 'deferred_to_next_model_request' })
  })

  it('运行中的他人请求仍然要租约', async () => {
    putSession({ running: true })
    const assertWriteAccess = vi.fn(() => { throw leaseHeld() })

    await expect(requestSessionCompaction(SESSION_ID, {
      selfRequest: false,
      assertWriteAccess,
    })).rejects.toMatchObject({ statusCode: 409, errorCode: 'SESSION_LEASE_HELD' })

    expect(assertWriteAccess).toHaveBeenCalledTimes(1)
    expect(mocks.requestForceCompaction).not.toHaveBeenCalled()
  })

  it('空闲时即使自称自我请求也必须过租约（这条分支会写库）', async () => {
    putSession({ running: false })
    const assertWriteAccess = vi.fn(() => { throw leaseHeld() })

    await expect(requestSessionCompaction(SESSION_ID, {
      selfRequest: true,
      assertWriteAccess,
    })).rejects.toMatchObject({ errorCode: 'SESSION_LEASE_HELD' })

    expect(assertWriteAccess).toHaveBeenCalledTimes(1)
    expect(mocks.compactSessionNow).not.toHaveBeenCalled()
  })

  it('空闲且持有租约时同步压缩', async () => {
    putSession({ running: false })
    const assertWriteAccess = vi.fn()

    const result = await requestSessionCompaction(SESSION_ID, { assertWriteAccess })

    expect(assertWriteAccess).toHaveBeenCalledTimes(1)
    expect(mocks.compactSessionNow).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ scheduled: false, compacted: true, summary: '摘要' })
  })

  it('不传 assertWriteAccess 的内部调用方行为不变', async () => {
    putSession({ running: true })

    const result = await requestSessionCompaction(SESSION_ID, { reason: 'manual' })

    expect(mocks.requestForceCompaction).toHaveBeenCalledTimes(1)
    expect(result.sessionId).toBe(SESSION_ID)
  })
})
