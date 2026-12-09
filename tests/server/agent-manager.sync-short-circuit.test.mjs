import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

class MockAgent {
  constructor(options = {}) {
    this.options = options
    this.state = {
      ...(options.initialState || {}),
      messages: options.initialState?.messages ? [...options.initialState.messages] : [],
      pendingToolCalls: new Set(),
      isStreaming: false,
    }
    this.signal = new AbortController().signal
    this.listeners = new Set()
  }

  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  abort() {}
}

vi.mock('@earendil-works/pi-agent-core', () => ({
  Agent: MockAgent,
  estimateContextTokens: vi.fn(() => 0),
  estimateTokens: vi.fn(() => 0),
  shouldCompact: vi.fn(() => false),
}))
vi.mock('../../server/ai-http-logger.mjs', () => ({ streamSimpleWithAiHttpLogging: vi.fn() }))
vi.mock('../../server/mcp/registry.mjs', () => ({
  createMcpToolDefinitions: vi.fn(async () => []),
  isMcpToolName: vi.fn(() => false),
  subscribeMcpToolsetChanged: vi.fn(() => () => {}),
}))
vi.mock('../../server/plugins/registry.mjs', () => ({
  callPluginTool: vi.fn(),
  createPluginToolDefinitions: vi.fn(async () => []),
  getEnabledPluginCommandSources: vi.fn(async () => []),
  getEnabledPluginSkillSources: vi.fn(async () => []),
  isPluginToolName: vi.fn(() => false),
}))

const ts = (seconds) => `2026-02-01T00:00:${String(seconds).padStart(2, '0')}.000Z`

function userMessage(content, seconds) {
  return { role: 'user', content, timestamp: ts(seconds) }
}

describe('syncSessionFromStorage storage-unchanged short circuit', () => {
  let tmpDir
  let previousDataDir
  let repository
  let service
  let agentManager
  let storageModule

  beforeEach(async () => {
    previousDataDir = process.env.QUICKFORGE_DATA_DIR
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'quickforge-sync-short-circuit-'))
    process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
    await mkdir(path.join(tmpDir, 'workspace'))
    vi.resetModules()

    const { initializeSqliteStorage } = await import('../../server/sqlite/database.mjs')
    const { createSessionStateRepository } = await import('../../server/sqlite/session-state-repository.mjs')
    service = await import('../../server/session-state-service.mjs')
    const database = await initializeSqliteStorage({ databasePath: path.join(tmpDir, 'state.sqlite3') })
    repository = createSessionStateRepository(database)
    service.configureSessionStateService({ repository })

    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(path.join(tmpDir, 'workspace'))
    agentManager = await import('../../server/agent-manager.mjs')
    storageModule = await import('../../server/storage.mjs')
  })

  afterEach(async () => {
    service?.configureSessionStateService({ repository: null })
    const { closeSqliteStorage } = await import('../../server/sqlite/database.mjs')
    await closeSqliteStorage()
    const { flushLogger } = await import('../../server/utils/logger.mjs')
    flushLogger()
    if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previousDataDir
    await rm(tmpDir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  /**
   * Persist a session, destroy it, restore it: this is exactly how a resident
   * session (bot heartbeat, long-lived chat) ends up in `agentSessions` with
   * its `persisted*` bookkeeping filled from the storage record.
   */
  async function residentSession(sessionId, messages) {
    await agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages,
      title: 'Resident',
      stateVersion: 1,
    })
    await agentManager.destroyAgent(sessionId)
    const restored = await agentManager.restoreAgent(sessionId)
    expect(restored).not.toBeNull()
    return restored
  }

  /** Wrap the injected repository so message-row reads become observable. */
  function countMessageRowReads() {
    const counter = { readMessagesPage: 0, readMessageTail: 0, readLastMessage: 0 }
    const wrapped = { ...repository }
    for (const op of ['readMessagesPage', 'readMessageTail', 'readLastMessage']) {
      wrapped[op] = (...args) => {
        counter[op] += 1
        return repository[op](...args)
      }
    }
    service.configureSessionStateService({ repository: wrapped })
    return counter
  }

  it('skips the full message read when storage is unchanged for a resident session', async () => {
    const sessionId = 'short-circuit-unchanged'
    const messages = [userMessage('m0', 0), userMessage('m1', 1), userMessage('m2', 2)]
    const session = await residentSession(sessionId, messages)
    const messagesBefore = session.agent.state.messages
    const revisionBefore = repository.findBySessionId(sessionId).revision

    try {
      expect(session.persistedStorageRevision).toBe(revisionBefore)
      expect(session.persistedMessageStorage).toBe('split')
      expect(session.persistedMessageCount).toBe(3)
      expect(repository.findBySessionId(sessionId).state.messageStorage).toBe('split')

      const reads = countMessageRowReads()
      const result = await agentManager.syncSessionFromStorage(sessionId)

      expect(result).toBe(session)
      expect(reads.readMessagesPage).toBe(0)
      expect(reads.readMessageTail).toBe(0)
      expect(reads.readLastMessage).toBe(1)
      expect(session.agent.state.messages).toBe(messagesBefore)
    } finally {
      await agentManager.destroyAgent(sessionId)
    }
  })

  it('does not short-circuit when the session has never been persisted (null bookkeeping)', async () => {
    const sessionId = 'short-circuit-null-bookkeeping'
    const message = userMessage('never persisted', 0)
    await agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages: [message],
      title: 'Unpersisted',
      stateVersion: 1,
    })
    const { agentSessions } = await import('../../server/agent-session-store.mjs')
    const created = agentSessions.get(sessionId)
    created.persistedStorageRevision = null
    created.persistedMessageStorage = null
    created.persistedMessageCount = null
    created.persistedTailDigest = null

    const reads = countMessageRowReads()
    try {
      const result = await agentManager.syncSessionFromStorage(sessionId)
      expect(result).toBe(created)
      expect(reads.readMessagesPage).toBeGreaterThan(0)
      expect(created.agent.state.messages.map((entry) => entry.content)).toEqual(['never persisted'])
    } finally {
      await agentManager.destroyAgent(sessionId)
    }
  })

  it('adopts content written by an external process after restore (revision bumped)', async () => {
    const sessionId = 'short-circuit-external-write'
    const firstMessage = userMessage('first', 0)
    const session = await residentSession(sessionId, [firstMessage])

    await storageModule.writeSessionValue(sessionId, {
      id: sessionId,
      title: 'External conversation',
      titleSource: 'fallback',
      scope: 'global',
      messages: [firstMessage, { role: 'assistant', content: 'reply', timestamp: ts(1) }, userMessage('second', 2)],
      lastModified: ts(2),
      stateVersion: 5,
      taskStatus: 'idle',
    })

    try {
      const reads = countMessageRowReads()
      const result = await agentManager.syncSessionFromStorage(sessionId)
      expect(result).toBe(session)
      expect(reads.readMessagesPage).toBeGreaterThan(0)
      expect(session.agent.state.messages.map((entry) => entry.content)).toEqual(['first', 'reply', 'second'])
      expect(session.stateVersion).toBe(5)
    } finally {
      await agentManager.destroyAgent(sessionId)
    }
  })

  it('adopts message rows written without a body change (same revision, count and tail changed)', async () => {
    const sessionId = 'short-circuit-raw-row-append'
    const session = await residentSession(sessionId, [userMessage('m0', 0), userMessage('m1', 1)])

    const recordBefore = repository.findBySessionId(sessionId)
    const { messageDigest } = await import('../../server/sqlite/session-state-repository.mjs')
    const rawMessage = userMessage('raw row append', 5)
    const database = (await import('../../server/sqlite/database.mjs')).getSqliteStorage()
    database.prepare('INSERT INTO session_messages (scope, project_id, session_id, seq, message_id, message_json, message_digest) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('global', '', sessionId, 2, null, JSON.stringify(rawMessage), messageDigest(rawMessage))
    database.prepare('UPDATE sessions SET message_count = (SELECT COUNT(*) FROM session_messages WHERE scope = ? AND project_id = ? AND session_id = ?) WHERE scope = ? AND project_id = ? AND session_id = ?')
      .run('global', '', sessionId, 'global', '', sessionId)

    const recordAfter = repository.findBySessionId(sessionId)
    expect(recordAfter.revision).toBe(recordBefore.revision)
    expect(service.storedMessagesState(sessionId)).toMatchObject({ count: 3 })

    try {
      const reads = countMessageRowReads()
      const result = await agentManager.syncSessionFromStorage(sessionId)
      expect(result).toBe(session)
      expect(reads.readMessagesPage).toBeGreaterThan(0)
      expect(session.agent.state.messages.map((entry) => entry.content)).toEqual(['m0', 'm1', 'raw row append'])
    } finally {
      await agentManager.destroyAgent(sessionId)
    }
  })

  it('keeps an in-memory message that is ahead of storage when storage is unchanged', async () => {
    const sessionId = 'short-circuit-memory-ahead'
    const session = await residentSession(sessionId, [userMessage('m0', 0), userMessage('m1', 1)])

    try {
      const pending = { role: 'assistant', content: 'not yet persisted', timestamp: ts(9) }
      session.agent.state.messages.push(pending)
      const reads = countMessageRowReads()
      const result = await agentManager.syncSessionFromStorage(sessionId)
      expect(result).toBe(session)
      expect(reads.readMessagesPage).toBe(0)
      expect(session.agent.state.messages.map((entry) => entry.content)).toEqual(['m0', 'm1', 'not yet persisted'])
      service.configureSessionStateService({ repository })

      await agentManager.persistSessionState(session)
      const stored = await storageModule.readSessionValue(sessionId)
      expect(stored.messages.map((entry) => entry.content)).toEqual(['m0', 'm1', 'not yet persisted'])
      expect(repository.messageCount({ scope: 'global', sessionId })).toBe(3)
    } finally {
      await agentManager.destroyAgent(sessionId)
    }
  })

  it('does not let a throwing storage read in the short-circuit check escape', async () => {
    const sessionId = 'short-circuit-read-throws'
    const session = await residentSession(sessionId, [userMessage('m0', 0), userMessage('m1', 1)])
    const messagesBefore = session.agent.state.messages

    expect(session.persistedStorageRevision).toBe(repository.findBySessionId(sessionId).revision)
    expect(session.persistedMessageStorage).toBe('split')

    try {
      // A repository whose reads throw, the way a closed / not-initialised
      // SQLite handle does (`SQLite storage is not initialized`). Real DB
      // closing is deliberately not used: it would leak into other tests.
      const boom = () => { throw new Error('SQLite storage is not initialized') }
      service.configureSessionStateService({
        repository: { ...repository, findBySessionId: boom, messageCount: boom, readLastMessage: boom },
      })

      await expect(agentManager.syncSessionFromStorage(sessionId)).resolves.toBe(session)
      expect(session.agent.state.messages).toBe(messagesBefore)
      expect(session.agent.state.messages.map((entry) => entry.content)).toEqual(['m0', 'm1'])
    } finally {
      service.configureSessionStateService({ repository })
      await agentManager.destroyAgent(sessionId)
    }
  })
})
