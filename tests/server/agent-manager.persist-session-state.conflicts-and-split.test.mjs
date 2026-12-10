import { describe, expect, it } from 'vitest'
import { PINNED_AT, firstMessage, setupPersistSessionStateTestEnvironment } from './helpers/persist-session-state-test-helpers.mjs'

describe('agent persist CAS conflicts, degradation, and split storage', () => {
  const env = setupPersistSessionStateTestEnvironment()

  it('merges concurrent metadata-only (pin) changes with bounded CAS retries and keeps pinnedAt', async () => {
    const sessionId = 'agent-pin'
    const session = await env.agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages: firstMessage(),
      title: 'Pin session',
    })

    try {
      await env.agentManager.persistSessionState(session)
      const first = env.repository.findBySessionId(sessionId)
      const { saveSessionMetadata } = await import('../../server/session-state-service.mjs')
      await saveSessionMetadata(sessionId, { pinnedAt: PINNED_AT })
      expect(env.repository.findBySessionId(sessionId).revision).toBe(first.revision + 1)

      session.agent.state.messages.push({ role: 'assistant', content: 'done', timestamp: '2026-01-02T00:00:00.000Z' })
      await env.agentManager.persistSessionState(session)
      const after = env.repository.findBySessionId(sessionId)
      expect(after.revision).toBe(first.revision + 2)
      expect(after.metadata).toMatchObject({ pinnedAt: PINNED_AT })
      expect(after.state).toMatchObject({ pinnedAt: PINNED_AT })
      const { readSessionStateValue } = await import('../../server/session-state-service.mjs')
      expect((await readSessionStateValue(sessionId)).messages).toMatchObject([
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'done' },
      ])
      expect(session.persistConflictCount).toBe(0)
      expect(session.persistedStorageRevision).toBe(after.revision)
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('records an agent-owned conflict and never overwrites the other writer', async () => {
    const sessionId = 'agent-conflict'
    const session = await env.agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages: firstMessage(),
      title: 'Conflict session',
    })

    try {
      await env.agentManager.persistSessionState(session)
      const first = env.repository.findBySessionId(sessionId)
      env.repository.save({
        ...first,
        state: { ...first.state, messages: [{ role: 'user', content: 'external write' }] },
        metadata: { ...first.metadata, messageCount: 1 },
      }, { expectedRevision: first.revision })
      const external = env.repository.findBySessionId(sessionId)
      expect(external.revision).toBe(first.revision + 1)

      session.agent.state.messages.push({ role: 'assistant', content: 'agent thinks it wins', timestamp: '2026-01-03T00:00:00.000Z' })
      await env.agentManager.persistSessionState(session)

      const after = env.repository.findBySessionId(sessionId)
      expect(after.revision).toBe(first.revision + 1)
      const { readSessionStateValue } = await import('../../server/session-state-service.mjs')
      expect((await readSessionStateValue(sessionId)).messages).toEqual([{ role: 'user', content: 'external write' }])
      expect(session.persistConflictCount).toBe(1)
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('splits a large session on persist and maintains the message counters', async () => {
    const sessionId = 'agent-split'
    const bigMessages = []
    for (let index = 0; index < 210; index += 1) {
      bigMessages.push({ role: index % 2 === 0 ? 'user' : 'assistant', content: `m${index}`, timestamp: `2026-01-01T00:00:00.${String(index).padStart(3, '0')}Z` })
    }
    const session = await env.agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages: bigMessages,
      title: 'Split session',
    })

    try {
      await env.agentManager.persistSessionState(session)
      const record = env.repository.findBySessionId(sessionId)
      expect(record.state.messageStorage).toBe('split')
      expect(record.state).not.toHaveProperty('messages')
      expect(env.repository.messageCount({ scope: 'global', sessionId })).toBe(210)
      expect(session.persistedMessageStorage).toBe('split')
      expect(session.persistedMessageCount).toBe(210)
      expect(session.persistedTailDigest).toMatch(/^[0-9a-f]{64}$/)

      for (let index = 210; index < 215; index += 1) {
        session.agent.state.messages.push({ role: 'user', content: `tail${index}`, timestamp: `2026-01-02T00:00:00.${String(index).padStart(3, '0')}Z` })
      }
      await env.agentManager.persistSessionState(session)
      expect(session.persistedMessageCount).toBe(215)
      expect(env.repository.messageCount({ scope: 'global', sessionId })).toBe(215)
      const assembled = env.repository.exportSnapshot().records.find((recordEntry) => recordEntry.sessionId === sessionId)
      expect(assembled.messages.map((message) => message.content).slice(-5)).toEqual(['tail210', 'tail211', 'tail212', 'tail213', 'tail214'])
      expect(session.persistConflictCount).toBe(0)
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('restores a split session with split-aware persisted counters', async () => {
    const sessionId = 'agent-restore-split'
    const bigMessages = []
    for (let index = 0; index < 205; index += 1) {
      bigMessages.push({ role: index % 2 === 0 ? 'user' : 'assistant', content: `m${index}`, timestamp: `2026-01-01T00:00:00.${String(index).padStart(3, '0')}Z` })
    }
    const session = await env.agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages: bigMessages,
      title: 'Restore split',
    })

    try {
      await env.agentManager.persistSessionState(session)
      await env.agentManager.destroyAgent(sessionId)

      const restored = await env.agentManager.restoreAgent(sessionId)
      expect(restored).not.toBeNull()
      expect(restored.persistedMessageStorage).toBe('split')
      expect(restored.persistedMessageCount).toBe(205)
      expect(restored.persistedTailDigest).toMatch(/^[0-9a-f]{64}$/)
      expect(restored.persistedStorageRevision).toBe(env.repository.findBySessionId(sessionId).revision)
      expect(restored.agent.state.messages).toHaveLength(205)
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('surfaces persist degradation after CAS retries are exhausted and clears it on recovery', async () => {
    const sessionId = 'agent-degraded'
    const session = await env.agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages: firstMessage(),
      title: 'Degraded session',
    })

    try {
      await env.agentManager.persistSessionState(session)
      expect(session.persistDegraded).toBeNull()
      expect(env.agentManager.getSessionState(sessionId).persistDegraded).toBeUndefined()

      env.saveConflictFault.remaining = 10
      session.agent.state.messages.push({ role: 'assistant', content: 'at risk', timestamp: '2026-01-05T00:00:00.000Z' })
      await env.agentManager.persistSessionState(session)

      expect(session.persistConflictCount).toBe(1)
      expect(session.persistDegraded).toMatchObject({ attempts: 3 })
      expect(env.agentManager.getSessionState(sessionId).persistDegraded).toBe(true)
      expect(env.agentManager.getSessionStatus(sessionId).persistDegraded).toBe(true)

      env.saveConflictFault.remaining = 0
      session.agent.state.messages.push({ role: 'user', content: 'recovered', timestamp: '2026-01-06T00:00:00.000Z' })
      await env.agentManager.persistSessionState(session)

      expect(session.persistDegraded).toBeNull()
      expect(env.agentManager.getSessionState(sessionId).persistDegraded).toBeUndefined()
      expect(env.agentManager.getSessionStatus(sessionId).persistDegraded).toBeUndefined()
      const { readSessionStateValue } = await import('../../server/session-state-service.mjs')
      expect((await readSessionStateValue(sessionId)).messages.at(-1).content).toBe('recovered')
    } finally {
      env.saveConflictFault.remaining = 0
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('marks persist degradation when the other writer changed agent-owned fields', async () => {
    const sessionId = 'agent-degraded-conflict'
    const session = await env.agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages: firstMessage(),
      title: 'Degraded conflict',
    })

    try {
      await env.agentManager.persistSessionState(session)
      const first = env.repository.findBySessionId(sessionId)
      env.repository.save({
        ...first,
        state: { ...first.state, messages: [{ role: 'user', content: 'external write' }] },
        metadata: { ...first.metadata, messageCount: 1 },
      }, { expectedRevision: first.revision })

      session.agent.state.messages.push({ role: 'assistant', content: 'agent loses', timestamp: '2026-01-07T00:00:00.000Z' })
      await env.agentManager.persistSessionState(session)

      expect(session.persistConflictCount).toBe(1)
      expect(session.persistDegraded).toMatchObject({ attempts: 1 })
      expect(env.agentManager.getSessionState(sessionId).persistDegraded).toBe(true)
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })

  it('detects a concurrent split-message append as an agent-owned conflict', async () => {
    const sessionId = 'agent-split-conflict'
    const bigMessages = []
    for (let index = 0; index < 210; index += 1) {
      bigMessages.push({ role: index % 2 === 0 ? 'user' : 'assistant', content: `m${index}`, timestamp: `2026-01-01T00:00:00.${String(index).padStart(3, '0')}Z` })
    }
    const session = await env.agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages: bigMessages,
      title: 'Split conflict',
    })

    try {
      await env.agentManager.persistSessionState(session)
      const first = env.repository.findBySessionId(sessionId)
      env.repository.appendMessages(first, [{ role: 'user', content: 'external append', timestamp: '2026-01-03T00:00:00.000Z' }], { expectedRevision: first.revision })

      session.agent.state.messages.push({ role: 'assistant', content: 'agent message', timestamp: '2026-01-04T00:00:00.000Z' })
      await env.agentManager.persistSessionState(session)

      const after = env.repository.findBySessionId(sessionId)
      expect(after.revision).toBe(first.revision + 1)
      expect(env.repository.messageCount({ scope: 'global', sessionId })).toBe(211)
      const stored = env.repository.readMessagesPage({ scope: 'global', sessionId, limit: 5000 })
      expect(stored.messages.at(-1).message.content).toBe('external append')
      expect(session.persistConflictCount).toBe(1)
      expect(session.persistedStorageRevision).toBe(first.revision)
    } finally {
      await env.agentManager.destroyAgent(sessionId)
    }
  })
})
