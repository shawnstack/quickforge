import { describe, expect, it, vi } from 'vitest'
import { firstMessage, setupPersistSessionStateTestEnvironment } from './helpers/persist-session-state-test-helpers.mjs'

describe('agent persist cold session restore and guards', () => {
  const env = setupPersistSessionStateTestEnvironment()

  it.each([false, true])('continues a cold session without losing history outside retry semantics (append=%s)', async (append) => {
    const sessionId = 'cold-continue'
    const messages = [
      ...firstMessage(),
      { role: 'assistant', content: [{ type: 'toolCall', id: 'call-1', name: 'edit_file', arguments: {} }] },
      { role: 'toolResult', toolCallId: 'call-1', toolName: 'edit_file', content: [{ type: 'text', text: 'done' }] },
      { role: 'assistant', content: [], stopReason: 'error', errorMessage: 'upstream failed' },
    ]
    await env.evictSession(sessionId, { messages })
    try {
      expect(await env.agentManager.continueSession(sessionId, null, append ? { role: 'user', content: '继续' } : null))
        .toEqual({ sessionId, status: 'running' })
      const restored = await env.agentManager.restoreAgent(sessionId)
      const next = restored.agent.state.messages
      expect(next).toHaveLength(append ? 5 : 1)
      if (append) {
        expect(next.slice(0, 4)).toEqual(messages)
        expect(next[4]).toMatchObject({ role: 'user', content: '继续' })
      } else expect(next[0]).toEqual(messages[0])
      expect(restored.agent.continue).toHaveBeenCalledTimes(1)
      expect(restored.agent.prompt).not.toHaveBeenCalled()
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('continues from an earlier turn when fromSeq is given instead of trimming to the last user message', async () => {
    const sessionId = 'cold-continue-from-seq'
    const messages = [
      { role: 'user', content: 'first question' },
      { role: 'assistant', content: [{ type: 'text', text: 'first answer' }] },
      { role: 'user', content: 'second question' },
      { role: 'assistant', content: [{ type: 'text', text: 'second answer' }] },
    ]
    await env.evictSession(sessionId, { messages })
    try {
      expect(await env.agentManager.continueSession(sessionId, null, null, { fromSeq: 0 }))
        .toEqual({ sessionId, status: 'running' })
      const restored = await env.agentManager.restoreAgent(sessionId)
      const next = restored.agent.state.messages
      expect(next).toEqual([messages[0]])
      expect(restored.agent.continue).toHaveBeenCalledTimes(1)
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('resolves fromSeq on an assistant row back to the user message that started that turn', async () => {
    const sessionId = 'cold-continue-from-assistant-seq'
    const messages = [
      { role: 'user', content: 'first question' },
      { role: 'assistant', content: [{ type: 'text', text: 'first answer' }] },
      { role: 'user', content: 'second question' },
      { role: 'assistant', content: [{ type: 'text', text: 'second answer' }] },
    ]
    await env.evictSession(sessionId, { messages })
    try {
      await env.agentManager.continueSession(sessionId, null, null, { fromSeq: 1 })
      const restored = await env.agentManager.restoreAgent(sessionId)
      expect(restored.agent.state.messages).toEqual([messages[0]])
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('ignores an out-of-range fromSeq and falls back to the last user message', async () => {
    const sessionId = 'cold-continue-from-seq-invalid'
    const messages = [
      { role: 'user', content: 'first question' },
      { role: 'assistant', content: [{ type: 'text', text: 'first answer' }] },
      { role: 'user', content: 'second question' },
      { role: 'assistant', content: [{ type: 'text', text: 'second answer' }] },
    ]
    await env.evictSession(sessionId, { messages })
    try {
      await env.agentManager.continueSession(sessionId, null, null, { fromSeq: 999 })
      const restored = await env.agentManager.restoreAgent(sessionId)
      expect(restored.agent.state.messages).toEqual([messages[0], messages[1], messages[2]])
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it.each([[7, 7, true], [3, 2, false]])('rolls back cold compacted history at %s', async (index, count, keepCompaction) => {
    const sessionId = 'cold-rollback'
    const base = Array.from({ length: 8 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `message-${i}` }))
    const summary = {
      role: 'user',
      content: [{ type: 'text', text: '<compact_summary>\nsummary\n</compact_summary>' }],
      details: { quickforgeCompaction: { version: 1, kind: 'summary', compactedAt: '2026-01-01T00:00:00.000Z' } },
    }
    const messages = [...base.slice(0, 4), summary, ...base.slice(4)]
    await env.evictSession(sessionId, { messages, compactedUpToIndex: 5 })
    try {
      const result = await env.agentManager.rollbackSessionMessages(sessionId, index)
      expect(result.rollbackIndex).toBe(count)
      expect(result.session.messages).toEqual(messages.slice(0, count))
      const restored = await env.agentManager.restoreAgent(sessionId)
      if (keepCompaction) expect(restored.contextCompaction.compactedUpToIndex).toBe(5)
      else expect(restored.contextCompaction).toBeNull()
      expect(restored.agent.continue).not.toHaveBeenCalled()
      expect(restored.agent.prompt).not.toHaveBeenCalled()
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it.each([
    ['updateSessionAccessMode', 'full-access', { accessMode: 'full-access', yoloMode: true }],
    ['updateSessionYoloMode', true, { accessMode: 'full-access', yoloMode: true }],
    ['updateSessionModel', { provider: 'cold-provider', id: 'next-model' }, { model: { provider: 'cold-provider', id: 'next-model' } }],
    ['updateSessionThinkingLevel', 'high', { thinkingLevel: 'high' }],
  ])('restores a cold session for %s without starting generation', async (operation, value, expected) => {
    const sessionId = 'cold-settings'
    await env.evictSession(sessionId)
    try {
      expect(await env.agentManager[operation](sessionId, value)).toMatchObject({ sessionId, ...expected })
      const restored = await env.agentManager.restoreAgent(sessionId)
      expect(env.agentManager.getSessionState(sessionId)).toMatchObject(expected)
      expect(restored.agent.state.messages).toEqual(firstMessage())
      expect(restored.agent.continue).not.toHaveBeenCalled()
      expect(restored.agent.prompt).not.toHaveBeenCalled()
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('keeps the warm setter path in memory instead of synchronizing storage', async () => {
    const sessionId = 'warm-settings'
    await env.evictSession(sessionId)
    const session = await env.agentManager.restoreAgent(sessionId)
    const { configureSessionStateService } = await import('../../server/session-state-service.mjs')
    configureSessionStateService({ repository: { ...env.repository, findBySessionId() { throw new Error('warm setter must not read storage') } } })
    try {
      await expect(env.agentManager.updateSessionThinkingLevel(sessionId, 'high')).resolves.toMatchObject({ thinkingLevel: 'high' })
      await expect(env.agentManager.updateSessionModel(sessionId, session.model)).resolves.toMatchObject({ model: session.model })
      expect(session.agent.state.messages).toEqual(firstMessage())
    } finally {
      configureSessionStateService({ repository: env.repository })
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it.each(['continueSession', 'rollbackSessionMessages'])('restores a cold Goal before enforcing the %s guard', async (operation) => {
    const sessionId = 'cold-goal'
    const { createGoalState } = await import('../../server/agent-goal-state.mjs')
    await env.evictSession(sessionId, { goal: createGoalState({ sessionId, objective: 'Keep the goal isolated' }) })
    try {
      await expect(env.agentManager[operation](sessionId, 0)).rejects.toMatchObject({ statusCode: 409, errorCode: 'GOAL_ACTIVE' })
      const restored = await env.agentManager.restoreAgent(sessionId)
      expect(restored.goal.status).toBe('paused')
      expect(restored.agent.state.messages).toEqual(firstMessage())
      expect(restored.agent.continue).not.toHaveBeenCalled()
      expect(restored.agent.prompt).not.toHaveBeenCalled()
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it.each(['continueSession', 'rollbackSessionMessages', 'updateSessionAccessMode', 'updateSessionYoloMode', 'updateSessionModel', 'updateSessionThinkingLevel'])('keeps genuine missing sessions as 404 for %s', async (operation) => {
    await expect(env.agentManager[operation]('missing-session')).rejects.toMatchObject({ statusCode: 404 })
  })

  it.each([500, 503])('does not turn storage restore failure %s into not-found and retries after single-flight failure', async (statusCode) => {
    const sessionId = 'cold-storage-failure'
    await env.evictSession(sessionId)
    const original = Object.assign(new Error('internal storage detail'), { statusCode, errorCode: 'STORAGE_UNAVAILABLE' })
    const { configureSessionStateService } = await import('../../server/session-state-service.mjs')
    configureSessionStateService({ repository: { ...env.repository, findBySessionId() { throw original } } })
    const a = env.agentManager.restoreAgent(sessionId)
    const b = env.agentManager.restoreAgent(sessionId)
    expect(a).toBe(b)
    const results = await Promise.allSettled([a, b])
    for (const result of results) {
      expect(result.status).toBe('rejected')
      if (statusCode === 503) expect(result.reason).toBe(original)
      else expect(result.reason).toMatchObject({ statusCode: 500, errorCode: 'SESSION_RESTORE_FAILED', message: 'Failed to restore session. Please try again.', cause: original })
    }
    expect(env.agentManager.getSessionState(sessionId)).toBeNull()
    configureSessionStateService({ repository: env.repository })
    try {
      expect(await env.agentManager.restoreAgent(sessionId)).not.toBeNull()
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('allows the current hidden model on the main model route after cold restore', async () => {
    const sessionId = 'cold-hidden-model'
    const previous = await env.evictSession(sessionId)
    const model = { ...previous.model, quickforgeHidden: true }
    await env.storageModule.writeStore('custom-providers', {
      'cold-provider': { id: 'cold-provider', models: [model] },
    })
    const { Readable } = await import('node:stream')
    const { handleAgentApi } = await import('../../server/routes/agent.mjs')
    const req = Readable.from([Buffer.from(JSON.stringify({ model }))])
    req.method = 'POST'
    req.headers = {}
    const res = { writeHead: vi.fn(), end: vi.fn() }
    try {
      await handleAgentApi(req, res, new URL(`http://localhost/api/agents/${sessionId}/model`))
      expect(res.writeHead).toHaveBeenCalledWith(200, expect.any(Object))
      expect(JSON.parse(res.end.mock.calls[0][0])).toMatchObject({ sessionId, model: { id: model.id, quickforgeHidden: true } })
      expect(env.agentManager.getSessionState(sessionId).messages).toEqual(firstMessage())
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('surfaces safe construction failures and permits the next cold operation to retry', async () => {
    const sessionId = 'cold-construction-failure'
    await env.evictSession(sessionId)
    const registry = await import('../../server/mcp/registry.mjs')
    registry.createMcpToolDefinitions.mockRejectedValueOnce(new Error('internal tool construction detail'))
    await expect(env.agentManager.updateSessionThinkingLevel(sessionId, 'high')).rejects.toMatchObject({
      statusCode: 500, errorCode: 'SESSION_RESTORE_FAILED', message: 'Failed to restore session. Please try again.',
    })
    expect(env.agentManager.getSessionState(sessionId)).toBeNull()
    try {
      expect(await env.agentManager.updateSessionThinkingLevel(sessionId, 'high')).toEqual({ sessionId, thinkingLevel: 'high' })
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })
})
