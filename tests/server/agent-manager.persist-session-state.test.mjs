import { describe, expect, it } from 'vitest'
import { firstMessage, setupPersistSessionStateTestEnvironment } from './helpers/persist-session-state-test-helpers.mjs'

describe('agent persist in authoritative session state', () => {
  const env = setupPersistSessionStateTestEnvironment()

  it('persists body + metadata as one record, restoring persisted revision/stateVersion', async () => {
    const sessionId = 'agent-one'
    const session = await env.agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages: firstMessage(),
      title: 'Agent title',
      stateVersion: 3,
    })

    try {
      await env.agentManager.persistSessionState(session)
      const record = env.repository.findBySessionId(sessionId)
      expect(record).not.toBeNull()
      expect(record.state).toMatchObject({ id: sessionId, title: 'Agent title' })
      expect(record.state).not.toHaveProperty('messages')
      const { readSessionStateValue } = await import('../../server/session-state-service.mjs')
      expect(await readSessionStateValue(sessionId)).toMatchObject({
        id: sessionId,
        title: 'Agent title',
        messages: [{ role: 'user', content: 'hello' }],
      })
      expect(record.metadata).toMatchObject({ id: sessionId, title: 'Agent title', messageCount: 1 })
      expect(session.persistedStorageRevision).toBe(record.revision)
      expect(session.persistedStateVersion).toBe(3)
      expect(session.persistedStateJson).toEqual(expect.any(String))

      const restored = await env.agentManager.restoreAgent(sessionId)
      expect(restored).not.toBeNull()
      expect(restored.persistedStorageRevision).toBe(record.revision)
      expect(restored.persistedStateVersion).toBe(3)
      expect(restored.persistedStateJson).toEqual(expect.any(String))
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('dedupes concurrent restore calls into one shared agent instance', async () => {
    const sessionId = 'agent-concurrent-restore'
    const session = await env.agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages: firstMessage(),
      title: 'Concurrent restore',
    })
    await env.agentManager.persistSessionState(session)
    await env.agentManager.destroyAgent(sessionId)

    const [a, b, c] = await Promise.all([
      env.agentManager.restoreAgent(sessionId),
      env.agentManager.restoreAgent(sessionId),
      env.agentManager.restoreAgent(sessionId),
    ])
    try {
      expect(a).toBe(b)
      expect(b).toBe(c)
      expect(a.sessionId).toBe(sessionId)
      expect(await env.agentManager.restoreAgent(sessionId)).toBe(a)

      const missing = await Promise.all([
        env.agentManager.restoreAgent('agent-not-persisted'),
        env.agentManager.restoreAgent('agent-not-persisted'),
      ])
      expect(missing).toEqual([null, null])
      expect(await env.agentManager.restoreAgent('agent-not-persisted')).toBeNull()
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('restores sessions with a cached MCP tool snapshot instead of waiting for MCP connects', async () => {
    const sessionId = 'agent-mcp-cached-restore'
    const session = await env.agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages: firstMessage(),
      title: 'MCP cached restore',
    })
    await env.agentManager.persistSessionState(session)
    await env.agentManager.destroyAgent(sessionId)

    const registryMock = await import('../../server/mcp/registry.mjs')
    registryMock.createMcpToolDefinitions.mockClear()

    const restored = await env.agentManager.restoreAgent(sessionId)
    try {
      expect(restored).not.toBeNull()
      expect(restored.sessionId).toBe(sessionId)
      expect(registryMock.createMcpToolDefinitions).toHaveBeenCalledTimes(1)
      expect(registryMock.createMcpToolDefinitions).toHaveBeenCalledWith({ waitForConnections: false })
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('deletes an empty session with one authoritative delete', async () => {
    const sessionId = 'agent-empty'
    const session = await env.agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages: [],
    })

    try {
      await env.agentManager.persistSessionState(session)
      expect(env.repository.findBySessionId(sessionId)).toBeNull()
      expect(session.persistedStorageRevision).toBeNull()
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('preserves unknown storage state fields and metadata-owned archive across persists', async () => {
    const sessionId = 'agent-opaque'
    const session = await env.agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages: firstMessage(),
      title: 'Opaque session',
    })

    try {
      await env.agentManager.persistSessionState(session)
      const { saveSessionMetadata } = await import('../../server/session-state-service.mjs')
      await saveSessionMetadata(sessionId, { archivedAt: '2026-02-01T00:00:00.000Z' })
      const withArchive = env.repository.findBySessionId(sessionId)
      env.repository.save({
        ...withArchive,
        state: { ...withArchive.state, storageUnknown: { keep: true } },
      }, { expectedRevision: withArchive.revision })
      session.persistedStorageRevision = env.repository.findBySessionId(sessionId).revision

      session.agent.state.messages.push({ role: 'assistant', content: 'second', timestamp: '2026-01-04T00:00:00.000Z' })
      await env.agentManager.persistSessionState(session)

      const record = env.repository.findBySessionId(sessionId)
      expect(record.state).toMatchObject({
        storageUnknown: { keep: true },
        archivedAt: '2026-02-01T00:00:00.000Z',
      })
      const { readSessionStateValue } = await import('../../server/session-state-service.mjs')
      expect(await readSessionStateValue(sessionId)).toMatchObject({
        storageUnknown: { keep: true },
        archivedAt: '2026-02-01T00:00:00.000Z',
        messages: [{ role: 'user', content: 'hello' }, { role: 'assistant', content: 'second' }],
      })
      expect(record.metadata).toMatchObject({ archivedAt: '2026-02-01T00:00:00.000Z' })
      expect(session.persistConflictCount).toBe(0)
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('persists a seeded session at create time so it reaches the session index immediately', async () => {
    const sessionId = 'seeded-fork'
    const sourceTimestamp = '2020-01-01T00:00:00.000Z'
    const messages = [
      { role: 'user', content: 'source question', timestamp: sourceTimestamp },
      { role: 'assistant', content: 'source answer', timestamp: sourceTimestamp },
    ]

    const session = await env.agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages,
      title: '[fork] source question',
    })

    try {
      const record = env.repository.findBySessionId(sessionId)
      expect(record).not.toBeNull()
      expect(record.metadata).toMatchObject({ id: sessionId, title: '[fork] source question', messageCount: 2 })

      expect(new Date(record.metadata.lastModified).getTime()).toBeGreaterThan(Date.parse(sourceTimestamp))
      expect(record.state.createdAt).toBe(session.createdAt)
      expect(record.metadata.stateVersion).toBe(0)
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('keeps the lazy-persist path for sessions created without messages', async () => {
    const sessionId = 'empty-deferred'
    await env.agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
    })

    try {
      expect(env.repository.findBySessionId(sessionId)).toBeNull()
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('does not rewrite storage when restoring a session that already exists', async () => {
    const sessionId = 'restore-no-rewrite'
    const session = await env.agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages: firstMessage(),
      title: 'Restorable',
    })
    await env.agentManager.persistSessionState(session)
    await env.agentManager.destroyAgent(sessionId)
    const before = env.repository.findBySessionId(sessionId)

    const restored = await env.agentManager.restoreAgent(sessionId)

    try {
      const after = env.repository.findBySessionId(sessionId)
      expect(after.revision).toBe(before.revision)
      expect(restored.sessionCreatedEmitted).toBe(true)
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('resetStaleTaskStatuses flips stale running metadata to idle across global and project buckets', async () => {
    const staleBody = (id, overrides = {}) => ({
      id,
      scope: 'global',
      stateVersion: 1,
      title: `Stale ${id}`,
      messages: [{ role: 'user', content: 'hi' }],
      taskStatus: 'running',
      ...overrides,
    })
    await env.storageModule.writeSessionValue('stale-global', staleBody('stale-global'))
    await env.storageModule.writeSessionValue('stale-project', staleBody('stale-project', { scope: 'project', projectId: 'p1' }))
    await env.storageModule.writeSessionValue('fresh', staleBody('fresh', { taskStatus: 'idle' }))

    await env.agentManager.resetStaleTaskStatuses()

    expect(env.repository.findBySessionId('stale-global').metadata).toMatchObject({ taskStatus: 'idle' })
    const projectRecord = env.repository.findBySessionId('stale-project')
    expect(projectRecord.scope).toBe('project')
    expect(projectRecord.metadata).toMatchObject({ taskStatus: 'idle', projectId: 'p1' })
    expect(typeof projectRecord.metadata.taskFinishedAt).toBe('string')
    expect(env.repository.findBySessionId('fresh').metadata).toMatchObject({ taskStatus: 'idle' })
  })
})
