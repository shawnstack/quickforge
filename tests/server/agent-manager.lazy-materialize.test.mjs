import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { Readable, Writable } from 'node:stream'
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

function message(index) {
  return { role: index % 2 === 0 ? 'user' : 'assistant', content: `m${index}`, timestamp: ts(index % 60) }
}

/** Every stored row of a session ordered by seq — the byte-level truth. */
function storedRows(repository, sessionId) {
  const rows = []
  let beforeSeq = null
  for (;;) {
    const page = repository.readMessageTail({ scope: 'global', sessionId, limit: 5000, beforeSeq })
    rows.unshift(...page.messages)
    if (page.messages.length === 0 || page.messages[0].seq === 0) break
    beforeSeq = page.messages[0].seq
  }
  return rows
}

/** Minimal req/res pair for calling the real route handler in-process. */
function fakeExchange(method, pathname) {
  const req = Readable.from([])
  req.method = method
  req.headers = {}
  req.url = pathname
  const chunks = []
  const res = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(chunk)
      callback()
    },
  })
  let status = null
  res.writeHead = (code) => {
    status = code
    return res
  }
  return {
    req,
    res,
    async json() {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      return { status, body }
    },
  }
}

const TAIL = 1000
const TOTAL = TAIL + 1370

describe('lazy tail restore with on-demand prefix backfill (candidate A)', () => {
  let tmpDir
  let previousDataDir
  let previousLazy
  let repository
  let service
  let agentManager

  beforeEach(async () => {
    previousDataDir = process.env.QUICKFORGE_DATA_DIR
    previousLazy = process.env.QUICKFORGE_RESTORE_LAZY
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'quickforge-lazy-materialize-'))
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
  })

  afterEach(async () => {
    service?.configureSessionStateService({ repository: null })
    const { closeSqliteStorage } = await import('../../server/sqlite/database.mjs')
    await closeSqliteStorage()
    const { flushLogger } = await import('../../server/utils/logger.mjs')
    flushLogger()
    if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previousDataDir
    if (previousLazy === undefined) delete process.env.QUICKFORGE_RESTORE_LAZY
    else process.env.QUICKFORGE_RESTORE_LAZY = previousLazy
    await rm(tmpDir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  /** Store a split session of `count` messages directly (no resident agent). */
  async function seedStoredSession(sessionId, count) {
    const messages = Array.from({ length: count }, (_, index) => message(index))
    await service.saveSessionStatePair({
      state: {
        id: sessionId,
        scope: 'global',
        title: 'Long session',
        createdAt: ts(0),
        lastModified: ts(0),
        stateVersion: 1,
        messages,
      },
    })
    return messages
  }

  /** Wrap the configured repository so message-row reads become observable / injectable. */
  function wrapRepository(overrides = {}) {
    const counter = { readMessagesPage: 0, readMessageTail: 0, readLastMessage: 0 }
    const wrapped = { ...repository }
    for (const op of ['readMessagesPage', 'readMessageTail', 'readLastMessage']) {
      wrapped[op] = (...args) => {
        counter[op] += 1
        return overrides[op] ? overrides[op](...args) : repository[op](...args)
      }
    }
    service.configureSessionStateService({ repository: wrapped })
    return { counter, restore: () => service.configureSessionStateService({ repository }) }
  }

  it('restores only the tail and records the unmaterialized prefix explicitly', async () => {
    const sessionId = 'lazy-restore-tail-only'
    const messages = await seedStoredSession(sessionId, TOTAL)

    const { counter } = wrapRepository()
    const session = await agentManager.restoreAgent(sessionId)
    try {
      expect(session).not.toBeNull()
      expect(session.agent.state.messages).toHaveLength(TAIL)
      expect(session.unmaterializedPrefixCount).toBe(TOTAL - TAIL)
      expect(session.agent.state.messages[0]).toEqual(messages[TOTAL - TAIL])
      expect(session.agent.state.messages.at(-1)).toEqual(messages.at(-1))
      expect(counter.readMessageTail).toBe(1)
      expect(counter.readMessagesPage).toBe(0)
      expect(session.persistedMessageCount).toBe(TOTAL)
      expect(service.storedMessagesState(sessionId).count).toBe(TOTAL)
    } finally {
      await agentManager.destroyAgent(sessionId)
    }
  })
  it('backfills before GET /messages so seq 0..M-1 come back intact', async () => {
    const sessionId = 'lazy-messages-backfill'
    const messages = await seedStoredSession(sessionId, TOTAL)

    const session = await agentManager.restoreAgent(sessionId)
    const { counter } = wrapRepository()
    try {
      expect(session.unmaterializedPrefixCount).toBe(TOTAL - TAIL)
      const { handleAgentApi } = await import('../../server/routes/agent.mjs')
      const exchange = fakeExchange('GET', `/api/agents/${sessionId}/messages?from=0`)
      await handleAgentApi(exchange.req, exchange.res, new URL(`http://localhost${exchange.req.url}`), {})
      const { status, body } = await exchange.json()
      expect(status).toBe(200)
      expect(body.total).toBe(TOTAL)
      expect(body.messages).toHaveLength(TOTAL)
      for (let index = 0; index < body.messages.length; index += 1) {
        expect(body.messages[index]).toEqual(messages[index])
      }
      expect(counter.readMessagesPage).toBe(0)
      expect(counter.readMessageTail).toBeGreaterThan(0)
    } finally {
      await agentManager.destroyAgent(sessionId)
    }
  })

  it('appends to storage WITHOUT backfilling, so the stored prefix is never replaced (data-loss guard)', async () => {
    const sessionId = 'lazy-persist-backfill'
    await seedStoredSession(sessionId, TOTAL)
    const prefixBefore = storedRows(repository, sessionId).map((row) => row.digest)

    const session = await agentManager.restoreAgent(sessionId)
    try {
      expect(session.unmaterializedPrefixCount).toBe(TOTAL - TAIL)

      session.agent.state.messages.push({ role: 'user', content: 'appended by the run', timestamp: ts(60) })
      await agentManager.persistSessionState(session)

      const rows = storedRows(repository, sessionId)
      expect(rows).toHaveLength(TOTAL + 1)
      expect(rows.slice(0, TOTAL).map((row) => row.digest)).toEqual(prefixBefore)
      expect(rows.at(-1).message.content).toBe('appended by the run')
      expect(session.agent.state.messages).toHaveLength(TAIL + 1)
      expect(session.unmaterializedPrefixCount).toBe(TOTAL - TAIL)
      expect(service.storedMessagesState(sessionId).count).toBe(TOTAL + 1)
    } finally {
      await agentManager.destroyAgent(sessionId)
    }
  })

  it('a tail-only persist that adds nothing leaves the stored rows untouched', async () => {
    const sessionId = 'lazy-persist-noop'
    await seedStoredSession(sessionId, TOTAL)
    const before = storedRows(repository, sessionId).map((row) => row.digest)

    const session = await agentManager.restoreAgent(sessionId)
    try {
      expect(session.unmaterializedPrefixCount).toBe(TOTAL - TAIL)
      await agentManager.persistSessionState(session)
      const rows = storedRows(repository, sessionId)
      expect(rows).toHaveLength(TOTAL)
      expect(rows.map((row) => row.digest)).toEqual(before)
      expect(session.agent.state.messages).toHaveLength(TAIL)
    } finally {
      await agentManager.destroyAgent(sessionId)
    }
  })

  it('a tail-only persist whose tail was edited in place rewrites (the digest probe still works)', async () => {
    const sessionId = 'lazy-persist-inplace'
    const messages = await seedStoredSession(sessionId, TOTAL)

    const session = await agentManager.restoreAgent(sessionId)
    try {
      session.agent.state.messages[session.agent.state.messages.length - 1] = { ...messages.at(-1), content: 'edited in place' }
      await agentManager.persistSessionState(session)
      const rows = storedRows(repository, sessionId)
      expect(rows).toHaveLength(TOTAL)
      expect(rows.at(-1).message.content).toBe('edited in place')
      expect(rows[0].message.content).toBe('m0')
    } finally {
      await agentManager.destroyAgent(sessionId)
    }
  })

  it('refuses to append when memory has FEWER rows than storage at that offset (falls back to replace semantics)', async () => {
    const sessionId = 'lazy-persist-shorter'
    await seedStoredSession(sessionId, TOTAL)
    const session = await agentManager.restoreAgent(sessionId)
    try {
      expect(session.unmaterializedPrefixCount).toBe(TOTAL - TAIL)
      await service.saveSessionStatePair({
        state: { id: sessionId, scope: 'global', title: 'Long session', createdAt: ts(0), lastModified: ts(0), stateVersion: 1, messages: [...Array.from({ length: TOTAL }, (_, i) => message(i)), { role: 'user', content: 'external', timestamp: ts(60) }] },
        forceMessagesReplace: true,
      })
      const storedBefore = storedRows(repository, sessionId).map((row) => row.digest)
      await agentManager.persistSessionState(session)
      const rows = storedRows(repository, sessionId)
      expect(rows.slice(0, TOTAL).map((row) => row.digest)).toEqual(storedBefore.slice(0, TOTAL))
      expect(rows).toHaveLength(TOTAL + 1)
    } finally {
      await agentManager.destroyAgent(sessionId)
    }
  })
  it('dedupes concurrent backfill calls and lands a whole, ordered array', async () => {
    const sessionId = 'lazy-backfill-concurrent'
    const messages = await seedStoredSession(sessionId, TOTAL)

    const session = await agentManager.restoreAgent(sessionId)
    const { counter } = wrapRepository()
    try {
      const arrays = await Promise.all([
        agentManager.ensureFullyMaterialized(session),
        agentManager.ensureFullyMaterialized(session),
        agentManager.ensureFullyMaterialized(session),
      ])
      expect(arrays[1]).toBe(arrays[0])
      expect(arrays[2]).toBe(arrays[0])
      expect(counter.readMessageTail).toBe(Math.ceil((TOTAL - TAIL) / 5000))
      expect(session.agent.state.messages).toHaveLength(TOTAL)
      expect(session.agent.state.messages[0]).toEqual(messages[0])
      expect(session.unmaterializedPrefixCount).toBe(0)
      expect(session.agent.state.messages.map((entry) => entry.content))
        .toEqual(messages.map((entry) => entry.content))
    } finally {
      await agentManager.destroyAgent(sessionId)
    }
  })

  it('does not expose a half-materialized array while the backfill is in flight', async () => {
    const sessionId = 'lazy-backfill-no-half-state'
    await seedStoredSession(sessionId, TOTAL)

    process.env.QUICKFORGE_BACKFILL_PAGE = '100'
    const session = await agentManager.restoreAgent(sessionId)
    let release = () => {}
    const gate = new Promise((resolve) => { release = resolve })
    let pagesServed = 0
    const { restore } = wrapRepository({
      readMessageTail: (...args) => {
        const result = repository.readMessageTail(...args)
        pagesServed += 1
        if (pagesServed === 1) return result
        return gate.then(() => result)
      },
    })
    try {
      const pending = agentManager.ensureFullyMaterialized(session)
      for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve))
      expect(pagesServed).toBe(2)
      expect(session.agent.state.messages).toHaveLength(TAIL)
      expect(session.agent.state.messages[0].content).toBe(`m${TOTAL - TAIL}`)
      expect(session.unmaterializedPrefixCount).toBe(TOTAL - TAIL)
      release()
      await pending
      expect(session.agent.state.messages).toHaveLength(TOTAL)
      expect(session.agent.state.messages.map((entry) => entry.content))
        .toEqual(Array.from({ length: TOTAL }, (_, index) => `m${index}`))
      expect(session.unmaterializedPrefixCount).toBe(0)
    } finally {
      release()
      delete process.env.QUICKFORGE_BACKFILL_PAGE
      await agentManager.destroyAgent(sessionId).catch(() => {})
      restore()
    }
  })
  it('falls back to the full read when the tail read throws', async () => {
    const sessionId = 'lazy-tail-read-throws'
    const messages = await seedStoredSession(sessionId, TOTAL)

    const boom = () => { throw new Error('SQLite storage is not initialized') }
    const { counter, restore } = wrapRepository({ readMessageTail: boom })
    try {
      const session = await agentManager.restoreAgent(sessionId)
      expect(session).not.toBeNull()
      expect(session.agent.state.messages).toHaveLength(TOTAL)
      expect(session.agent.state.messages[0]).toEqual(messages[0])
      expect(session.agent.state.messages.at(-1)).toEqual(messages.at(-1))
      expect(counter.readMessagesPage).toBeGreaterThan(0)
      expect(session.unmaterializedPrefixCount).toBe(0)
      expect(service.storedMessagesState(sessionId).count).toBe(TOTAL)
    } finally {
      restore()
      await agentManager.destroyAgent(sessionId).catch(() => {})
    }
  })

  it('keeps the storage-unchanged short circuit intact and makes the transcript whole for a run', async () => {
    const sessionId = 'lazy-short-circuit-intact'
    const messages = await seedStoredSession(sessionId, TOTAL)

    const session = await agentManager.restoreAgent(sessionId)
    const { counter, restore } = wrapRepository()
    try {
      expect(session.unmaterializedPrefixCount).toBe(TOTAL - TAIL)
      expect(session.persistedStorageRevision).toBe(repository.findBySessionId(sessionId).revision)
      expect(session.persistedMessageStorage).toBe('split')
      expect(session.persistedMessageCount).toBe(TOTAL)
      expect(session.persistedTailDigest).toBe(service.storedMessagesState(sessionId).tailDigest)

      const result = await agentManager.syncSessionFromStorage(sessionId)
      expect(result).toBe(session)
      expect(counter.readMessagesPage).toBe(0)
      expect(session.agent.state.messages).toHaveLength(TOTAL)
      expect(session.agent.state.messages[0]).toEqual(messages[0])
      expect(session.unmaterializedPrefixCount).toBe(0)
    } finally {
      restore()
      await agentManager.destroyAgent(sessionId)
    }
  })

  it('QUICKFORGE_RESTORE_LAZY=0 restores the full transcript', async () => {
    const sessionId = 'lazy-switch-off'
    const messages = await seedStoredSession(sessionId, TOTAL)

    process.env.QUICKFORGE_RESTORE_LAZY = '0'
    const session = await agentManager.restoreAgent(sessionId)
    try {
      expect(session.agent.state.messages).toHaveLength(TOTAL)
      expect(session.agent.state.messages[0]).toEqual(messages[0])
      expect(session.unmaterializedPrefixCount ?? 0).toBe(0)
    } finally {
      await agentManager.destroyAgent(sessionId)
    }
  })
})
