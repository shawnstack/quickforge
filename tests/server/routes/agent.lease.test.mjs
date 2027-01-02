import { beforeEach, describe, expect, it } from 'vitest'
import { mocks, request, response } from '../helpers/routes-agent-test-helpers.mjs'

describe('session lease routes', () => {
  beforeEach(() => {
    mocks.acquireSessionLease.mockReset()
    mocks.takeOverSessionLease.mockReset()
    mocks.releaseSessionLease.mockReset()
    mocks.getSessionLease.mockReset()
    mocks.canWriteSession.mockReset()
    mocks.runPrompt.mockReset()
    mocks.acquireSessionLease.mockReturnValue({ ok: true, lease: { clientId: 'client-a' }, acquired: true })
    mocks.takeOverSessionLease.mockReturnValue({ ok: true, lease: { clientId: 'client-a' }, acquired: true })
    mocks.releaseSessionLease.mockReturnValue({ ok: true, released: true })
    mocks.getSessionLease.mockReturnValue(null)
    mocks.canWriteSession.mockReturnValue({ ok: true })
  })

  it('reports the current holder without mutating it', async () => {
    mocks.getSessionLease.mockReturnValue({ clientId: 'client-a' })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    const req = request(undefined)
    req.method = 'GET'

    await handleAgentApi(
      req,
      res,
      new URL('http://localhost/api/agents/session-1/lease'),
      { isLocalRequest: true },
    )

    expect(mocks.getSessionLease).toHaveBeenCalledWith('session-1')
    expect(mocks.acquireSessionLease).not.toHaveBeenCalled()
    expect(JSON.parse(res.body)).toEqual({ sessionId: 'session-1', lease: { clientId: 'client-a' } })
  })

  it('acquires the lease from the client id header', async () => {
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    const req = request({})
    req.headers = { 'x-quickforge-client-id': 'client-a' }

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/session-1/lease'), { isLocalRequest: true })

    expect(mocks.acquireSessionLease).toHaveBeenCalledWith('session-1', 'client-a')
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toMatchObject({ sessionId: 'session-1', acquired: true })
  })

  it('answers 409 with the holder when another client owns the lease', async () => {
    mocks.acquireSessionLease.mockReturnValue({ ok: false, reason: 'held', lease: { clientId: 'client-b' }, holder: 'client-b' })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    const req = request({})
    req.headers = { 'x-quickforge-client-id': 'client-a' }

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/session-1/lease'), { isLocalRequest: true })

    expect(res.status).toBe(409)
    expect(JSON.parse(res.body)).toMatchObject({ code: 'SESSION_LEASE_HELD', sessionId: 'session-1' })
  })

  it('takes the lease over when the body asks for it', async () => {
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    const req = request({ takeover: true })
    req.headers = { 'x-quickforge-client-id': 'client-b' }

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/session-1/lease'), { isLocalRequest: true })

    expect(mocks.takeOverSessionLease).toHaveBeenCalledWith('session-1', 'client-b')
    expect(mocks.acquireSessionLease).not.toHaveBeenCalled()
    expect(res.status).toBe(200)
  })

  it('releases the lease for the requesting client', async () => {
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    const req = request(undefined)
    req.method = 'DELETE'
    req.headers = { 'x-quickforge-client-id': 'client-a' }

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/session-1/lease'), { isLocalRequest: true })

    expect(mocks.releaseSessionLease).toHaveBeenCalledWith('session-1', 'client-a')
    expect(JSON.parse(res.body)).toEqual({ sessionId: 'session-1', released: true })
  })

  it('rejects a release without any client identity', async () => {
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    const req = request(undefined)
    req.method = 'DELETE'

    await expect(handleAgentApi(
      req,
      res,
      new URL('http://localhost/api/agents/session-1/lease'),
      { isLocalRequest: true },
    )).rejects.toMatchObject({ statusCode: 400, errorCode: 'SESSION_LEASE_CLIENT_ID_REQUIRED' })
    expect(mocks.releaseSessionLease).not.toHaveBeenCalled()
  })

  it('rejects a lease request without any client identity', async () => {
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()

    await expect(handleAgentApi(
      request({}),
      res,
      new URL('http://localhost/api/agents/session-1/lease'),
      { isLocalRequest: true },
    )).rejects.toMatchObject({ statusCode: 400, errorCode: 'SESSION_LEASE_CLIENT_ID_REQUIRED' })
    expect(mocks.acquireSessionLease).not.toHaveBeenCalled()
  })

  it('answers 400 when the client id itself is unusable', async () => {
    mocks.acquireSessionLease.mockReturnValue({ ok: false, reason: 'invalid', lease: null, holder: null })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    const req = request({})
    req.headers = { 'x-quickforge-client-id': 'x'.repeat(200) }

    await expect(handleAgentApi(
      req,
      res,
      new URL('http://localhost/api/agents/session-1/lease'),
      { isLocalRequest: true },
    )).rejects.toMatchObject({ statusCode: 400, errorCode: 'SESSION_LEASE_INVALID_CLIENT_ID' })
  })

  it('answers 400 for an unusable client id even when the body asks to take over', async () => {
    mocks.takeOverSessionLease.mockReturnValue({ ok: false, reason: 'invalid', lease: null })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    const req = request({ takeover: true })
    req.headers = { 'x-quickforge-client-id': 'x'.repeat(200) }

    await expect(handleAgentApi(
      req,
      res,
      new URL('http://localhost/api/agents/session-1/lease'),
      { isLocalRequest: true },
    )).rejects.toMatchObject({ statusCode: 400, errorCode: 'SESSION_LEASE_INVALID_CLIENT_ID' })
  })

  it('blocks a write from a non-owner with 409 before touching the run', async () => {
    mocks.canWriteSession.mockReturnValue({ ok: false, holder: 'client-b', lease: { clientId: 'client-b' } })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    const req = request({ message: 'hello' })
    req.headers = { 'x-quickforge-client-id': 'client-a' }

    await expect(handleAgentApi(
      req,
      res,
      new URL('http://localhost/api/agents/session-1/prompt'),
      { isLocalRequest: true },
    )).rejects.toMatchObject({ statusCode: 409, errorCode: 'SESSION_LEASE_HELD', holder: 'client-b' })

    expect(mocks.runPrompt).not.toHaveBeenCalled()
    expect(res.status).toBe(0)
  })

  it('guards every mutating route with the same lease check', async () => {
    mocks.canWriteSession.mockReturnValue({ ok: false, holder: 'client-b' })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')

    for (const route of ['abort', 'title', 'access-mode', 'model', 'thinking-level', 'rollback', 'steer', 'follow-up', 'continue', 'goal']) {
      const req = request(route === 'goal' ? { action: 'pause' } : { message: 'x' })
      req.headers = { 'x-quickforge-client-id': 'client-a' }
      await expect(handleAgentApi(
        req,
        response(),
        new URL(`http://localhost/api/agents/session-1/${route}`),
        { isLocalRequest: true },
      )).rejects.toMatchObject({ errorCode: 'SESSION_LEASE_HELD' })
    }

    expect(mocks.canWriteSession).toHaveBeenCalledTimes(10)
  })

  it('refuses to destroy a session whose lease belongs to another window', async () => {
    mocks.destroyAgent.mockReset()
    mocks.canWriteSession.mockReturnValue({ ok: false, holder: 'client-b', lease: { clientId: 'client-b' } })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const req = request(undefined)
    req.method = 'DELETE'
    req.headers = { 'x-quickforge-client-id': 'client-a' }

    await expect(handleAgentApi(
      req,
      response(),
      new URL('http://localhost/api/agents/session-1'),
      { isLocalRequest: true },
    )).rejects.toMatchObject({ statusCode: 409, errorCode: 'SESSION_LEASE_HELD', holder: 'client-b' })

    expect(mocks.destroyAgent).not.toHaveBeenCalled()
  })

  it('lets the lease holder destroy the session', async () => {
    mocks.destroyAgent.mockReset()
    mocks.canWriteSession.mockReturnValue({ ok: true })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    const req = request(undefined)
    req.method = 'DELETE'
    req.headers = { 'x-quickforge-client-id': 'client-a' }

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/session-1'), { isLocalRequest: true })

    expect(mocks.destroyAgent).toHaveBeenCalledWith('session-1')
    expect(res.status).toBe(200)
  })

  it('lets a session be destroyed when nobody holds a lease', async () => {
    mocks.destroyAgent.mockReset()
    mocks.canWriteSession.mockReturnValue({ ok: true })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    const req = request(undefined)
    req.method = 'DELETE'

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/session-1'), { isLocalRequest: true })

    expect(mocks.destroyAgent).toHaveBeenCalledWith('session-1')
  })

  it('refuses to destroy a session while a generation or exclusive operation is active', async () => {
    mocks.destroyAgent.mockReset()
    mocks.canWriteSession.mockReturnValue({ ok: true })
    const { agentSessions } = await import('../../../server/agent-session-store.mjs')
    const { tryAcquireSessionOperation } = await import('../../../server/session-operation-lock.mjs')
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')

    agentSessions.set('session-running', { agent: { state: { isStreaming: true } }, abortPending: false, goalRunSettling: false })
    try {
      const req = request(undefined)
      req.method = 'DELETE'
      await expect(handleAgentApi(
        req,
        response(),
        new URL('http://localhost/api/agents/session-running'),
        { isLocalRequest: true },
      )).rejects.toMatchObject({ statusCode: 409, errorCode: 'GENERATION_ALREADY_RUNNING' })
      expect(mocks.destroyAgent).not.toHaveBeenCalled()
    } finally {
      agentSessions.delete('session-running')
    }

    const lock = tryAcquireSessionOperation('session-locked', 'rollback')
    expect(lock.ok).toBe(true)
    try {
      const req = request(undefined)
      req.method = 'DELETE'
      await expect(handleAgentApi(
        req,
        response(),
        new URL('http://localhost/api/agents/session-locked'),
        { isLocalRequest: true },
      )).rejects.toMatchObject({ statusCode: 409, errorCode: 'SESSION_WRITE_CONFLICT' })
      expect(mocks.destroyAgent).not.toHaveBeenCalled()
    } finally {
      lock.release()
    }
  })

  describe('compact route lease handoff', () => {
    beforeEach(() => {
      mocks.requestSessionCompaction.mockClear()
      mocks.requestSessionCompaction.mockResolvedValue({ sessionId: 'session-1', scheduled: true, compacted: false })
    })

    it('marks a request as self when the self-session header matches the target', async () => {
      const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
      const req = request({ reason: 'agent_request' })
      req.headers = { 'x-quickforge-agent-session': 'session-1' }

      await handleAgentApi(req, response(), new URL('http://localhost/api/agents/session-1/compact'), { isLocalRequest: true })

      const [, options] = mocks.requestSessionCompaction.mock.calls[0]
      expect(options.selfRequest).toBe(true)
      expect(typeof options.assertWriteAccess).toBe('function')
    })

    it('does not mark a request as self when the header names another session', async () => {
      const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
      const req = request({})
      req.headers = { 'x-quickforge-agent-session': 'session-2' }

      await handleAgentApi(req, response(), new URL('http://localhost/api/agents/session-1/compact'), { isLocalRequest: true })

      const [, options] = mocks.requestSessionCompaction.mock.calls[0]
      expect(options.selfRequest).toBe(false)
    })

    it('hands a guard that raises the lease conflict for the caller to decide when to run it', async () => {
      mocks.canWriteSession.mockReturnValue({ ok: false, holder: 'client-b' })
      mocks.requestSessionCompaction.mockImplementationOnce(async (sessionId, options) => {
        options.assertWriteAccess()
        return { sessionId, scheduled: false }
      })
      const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
      const req = request({})
      req.headers = { 'x-quickforge-client-id': 'client-a' }

      await expect(handleAgentApi(
        req,
        response(),
        new URL('http://localhost/api/agents/session-1/compact'),
        { isLocalRequest: true },
      )).rejects.toMatchObject({ statusCode: 409, errorCode: 'SESSION_LEASE_HELD', holder: 'client-b' })
    })
  })

  it('lets the owner write through', async () => {
    mocks.runPrompt.mockResolvedValue({ sessionId: 'session-1', status: 'running' })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    const req = request({ message: 'hello' })
    req.headers = { 'x-quickforge-client-id': 'client-a' }

    await handleAgentApi(req, res, new URL('http://localhost/api/agents/session-1/prompt'), { isLocalRequest: true })

    expect(mocks.canWriteSession).toHaveBeenCalledWith('session-1', 'client-a')
    expect(mocks.runPrompt).toHaveBeenCalled()
    expect(res.status).toBe(200)
  })
})
