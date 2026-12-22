import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getRequest, mocks, request, resetSseMocks, response } from '../helpers/routes-agent-test-helpers.mjs'

describe('agent create route', () => {
  it('strips restore-only fields from the client create body', async () => {
    const agentManager = await import('../../../server/agent-manager.mjs')
    agentManager.createAgent.mockResolvedValue({
      sessionId: 'session-1',
      status: 'idle',
      scope: 'global',
      title: 'New chat',
      accessMode: 'default',
      yoloMode: false,
    })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()

    await handleAgentApi(
      request({
        scope: 'global',
        restoredGoal: { id: 'goal_injected', status: 'running', objective: 'injected' },
        authorizedExternalReadPaths: ['C:\\secret\\notes.txt'],
        persistedStateJson: '{"goal":{"id":"goal_injected"}}',
        persistedStorageRevision: 99,
        persistedMessageCount: 5,
        persistedTailDigest: 'forged',
      }),
      res,
      new URL('http://localhost/api/agents/session-1'),
      { isLocalRequest: true },
    )

    expect(agentManager.createAgent).toHaveBeenCalledTimes(1)
    const [, config] = agentManager.createAgent.mock.calls[0]
    expect(config).not.toHaveProperty('restoredGoal')
    expect(config).not.toHaveProperty('authorizedExternalReadPaths')
    expect(config).not.toHaveProperty('persistedStateJson')
    expect(config).not.toHaveProperty('persistedStorageRevision')
    expect(config).not.toHaveProperty('persistedMessageCount')
    expect(config).not.toHaveProperty('persistedTailDigest')
    expect(config.scope).toBe('global')
    expect(res.status).toBe(200)
  })
})

describe('agent prompt route', () => {
  beforeEach(() => {
    mocks.runPrompt.mockReset()
  })

  it('passes contextReferences as the final runPrompt argument', async () => {
    mocks.runPrompt.mockResolvedValue({ sessionId: 'session-1', status: 'running' })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    const references = [{ type: 'file', projectId: 'project-1', path: 'src/app.ts' }]
    const context = { isLocalRequest: true }

    await handleAgentApi(
      request({ message: 'inspect', selectedCapabilities: [{ type: 'tool' }], command: '/review', contextReferences: references }),
      res,
      new URL('http://localhost/api/agents/session-1/prompt'),
      context,
    )

    expect(mocks.runPrompt).toHaveBeenCalledWith(
      'session-1',
      'inspect',
      [{ type: 'tool' }],
      '/review',
      null,
      context,
      references,
    )
    expect(JSON.parse(res.body)).toEqual({ sessionId: 'session-1', status: 'running' })
  })
})

describe('agent asynchronous setters and restore failures', () => {
  beforeEach(() => {
    mocks.restoreAgent.mockReset()
    mocks.getSessionState.mockReset()
    mocks.getSessionEventBus.mockReset()
  })

  it('waits for the model setter before returning its result', async () => {
    const manager = await import('../../../server/agent-manager.mjs')
    const catalog = await import('../../../server/model-catalog.mjs')
    const model = { provider: 'mock', id: 'mock-model' }
    const binding = vi.spyOn(catalog, 'resolveModelBinding').mockResolvedValue({ model, modelRef: null })
    mocks.getSessionState.mockReturnValue({ model })
    let finish
    manager.updateSessionModel.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()
    try {
      const pending = handleAgentApi(request({ model }), res, new URL('http://localhost/api/agents/session-1/model'))
      await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
      expect(res.status).toBe(0)
      finish({ sessionId: 'session-1', model })
      await pending
      expect(JSON.parse(res.body)).toEqual({ sessionId: 'session-1', model })
      expect(mocks.restoreAgent).not.toHaveBeenCalled()
    } finally {
      binding.mockRestore()
    }
  })

  it('waits for the thinking setter before returning its result', async () => {
    const manager = await import('../../../server/agent-manager.mjs')
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    let finish
    manager.updateSessionThinkingLevel.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const res = response()
    const pending = handleAgentApi(request({ thinkingLevel: 'high' }), res, new URL('http://localhost/api/agents/session-1/thinking-level'))
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    expect(res.status).toBe(0)
    finish({ sessionId: 'session-1', thinkingLevel: 'high' })
    await pending
    expect(JSON.parse(res.body)).toEqual({ sessionId: 'session-1', thinkingLevel: 'high' })
  })

  it.each([['POST', 'restore'], ['GET', 'state'], ['GET', 'messages'], ['GET', 'stream'], ['HEAD', 'stream'], ['POST', 'model']])('propagates restore errors before writing %s /%s headers', async (method, subPath) => {
    const error = Object.assign(new Error('Failed to restore session. Please try again.'), { statusCode: 500, errorCode: 'SESSION_RESTORE_FAILED' })
    mocks.restoreAgent.mockRejectedValue(error)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const req = request({ model: { provider: 'mock', id: 'mock-model' } })
    req.method = method
    const res = response()
    await expect(handleAgentApi(req, res, new URL(`http://localhost/api/agents/session-1/${subPath}`))).rejects.toBe(error)
    expect(res.status).toBe(0)
  })
})

describe('agent restore route', () => {
  beforeEach(() => {
    mocks.restoreAgent.mockReset()
    mocks.getSessionState.mockReset()
  })

  it('restores once and returns the full state snapshot', async () => {
    const state = {
      sessionId: 'session-1',
      title: 'History',
      messages: [{ role: 'user', content: 'hello' }],
      isStreaming: false,
    }
    mocks.restoreAgent.mockResolvedValue({ sessionId: 'session-1' })
    mocks.getSessionState.mockReturnValue(state)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()

    await handleAgentApi(request(), res, new URL('http://localhost/api/agents/session-1/restore'))

    expect(mocks.restoreAgent).toHaveBeenCalledTimes(1)
    expect(mocks.restoreAgent).toHaveBeenCalledWith('session-1')
    expect(mocks.getSessionState).toHaveBeenCalledWith('session-1')
    expect(res.status).toBe(200)
    expect(JSON.parse(res.body)).toEqual(state)
  })

  it('returns a not-found error when the session cannot be restored', async () => {
    mocks.restoreAgent.mockResolvedValue(null)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')

    await expect(handleAgentApi(
      request(),
      response(),
      new URL('http://localhost/api/agents/missing/restore'),
    )).rejects.toMatchObject({ statusCode: 404 })

    expect(mocks.restoreAgent).toHaveBeenCalledTimes(1)
    expect(mocks.getSessionState).not.toHaveBeenCalled()
  })
})

describe('agent split-session state and messages routes', () => {
  beforeEach(() => {
    resetSseMocks()
  })

  it('strips full messages from GET /state for split sessions and ships a summary', async () => {
    const state = {
      sessionId: 'session-1',
      title: 'Big',
      messageStorage: 'split',
      messages: [{ role: 'user', content: 'a' }, { role: 'user', content: 'b' }],
      stateVersion: 4,
      isStreaming: false,
    }
    mocks.getSessionState.mockReturnValue(state)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()

    await handleAgentApi(getRequest(), res, new URL('http://localhost/api/agents/session-1/state'))

    expect(res.status).toBe(200)
    const body = JSON.parse(res.body)
    expect(body).not.toHaveProperty('messages')
    expect(body.messagesSummary).toEqual({ count: 2 })
    expect(body.stateVersion).toBe(4)
    expect(body.messageStorage).toBe('split')
  })

  it('keeps full messages in GET /state for non-split sessions', async () => {
    const state = {
      sessionId: 'session-1',
      title: 'Small',
      messages: [{ role: 'user', content: 'a' }],
      stateVersion: 1,
    }
    mocks.getSessionState.mockReturnValue(state)
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()

    await handleAgentApi(getRequest(), res, new URL('http://localhost/api/agents/session-1/state'))

    expect(JSON.parse(res.body).messages).toEqual([{ role: 'user', content: 'a' }])
    expect(JSON.parse(res.body)).not.toHaveProperty('messagesSummary')
  })

  it('strips messages from POST /restore for split sessions', async () => {
    mocks.restoreAgent.mockResolvedValue({ sessionId: 'session-1' })
    mocks.getSessionState.mockReturnValue({
      sessionId: 'session-1',
      messageStorage: 'split',
      messages: [{ role: 'user', content: 'a' }],
      stateVersion: 2,
    })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()

    await handleAgentApi(request(), res, new URL('http://localhost/api/agents/session-1/restore'))

    const body = JSON.parse(res.body)
    expect(body).not.toHaveProperty('messages')
    expect(body.messagesSummary).toEqual({ count: 1 })
  })

  it('serves incremental message pages from the in-memory state', async () => {
    const messages = Array.from({ length: 5 }, (_, index) => ({ role: 'user', content: `m${index}` }))
    mocks.getSessionState.mockReturnValue({ sessionId: 'session-1', messages, stateVersion: 3 })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()

    await handleAgentApi(getRequest(), res, new URL('http://localhost/api/agents/session-1/messages?after=2'))

    expect(res.status).toBe(200)
    const body = JSON.parse(res.body)
    expect(body.after).toBe(2)
    expect(body.count).toBe(5)
    expect(body.hasMore).toBe(false)
    expect(body.messages.map((message) => message.content)).toEqual(['m2', 'm3', 'm4'])
  })

  it('paginates message fetches and reports hasMore', async () => {
    const messages = Array.from({ length: 5 }, (_, index) => ({ role: 'user', content: `m${index}` }))
    mocks.getSessionState.mockReturnValue({ sessionId: 'session-1', messages, stateVersion: 3 })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()

    await handleAgentApi(getRequest(), res, new URL('http://localhost/api/agents/session-1/messages?after=0&limit=2'))

    const body = JSON.parse(res.body)
    expect(body.after).toBe(0)
    expect(body.hasMore).toBe(true)
    expect(body.messages.map((message) => message.content)).toEqual(['m0', 'm1'])
  })

  it('restores an evicted session before answering a message fetch', async () => {
    mocks.getSessionState.mockReturnValueOnce(null).mockReturnValueOnce({ sessionId: 'session-1', messages: [{ role: 'user', content: 'm0' }], stateVersion: 1 })
    mocks.restoreAgent.mockResolvedValue({ sessionId: 'session-1' })
    const { handleAgentApi } = await import('../../../server/routes/agent.mjs')
    const res = response()

    await handleAgentApi(getRequest(), res, new URL('http://localhost/api/agents/session-1/messages?after=0'))

    expect(mocks.restoreAgent).toHaveBeenCalledWith('session-1')
    expect(JSON.parse(res.body).messages).toEqual([{ role: 'user', content: 'm0' }])
  })
})
