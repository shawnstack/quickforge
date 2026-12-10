import { afterEach, beforeEach, expect, vi } from 'vitest'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export class MockAgent {
  constructor(options = {}) {
    this.state = {
      ...(options.initialState || {}),
      messages: options.initialState?.messages ? [...options.initialState.messages] : [],
      pendingToolCalls: new Set(),
      isStreaming: false,
    }
    this.listeners = new Set()
    this.continue = vi.fn(async () => {})
    this.prompt = vi.fn(async () => {})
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
vi.mock('../../../server/ai-http-logger.mjs', () => ({ streamSimpleWithAiHttpLogging: vi.fn() }))
vi.mock('../../../server/mcp/registry.mjs', () => ({
  createMcpToolDefinitions: vi.fn(async () => []),
  isMcpToolName: vi.fn(() => false),
  subscribeMcpToolsetChanged: vi.fn(() => () => {}),
}))
vi.mock('../../../server/plugins/registry.mjs', () => ({
  callPluginTool: vi.fn(),
  createPluginToolDefinitions: vi.fn(async () => []),
  getEnabledPluginCommandSources: vi.fn(async () => []),
  getEnabledPluginSkillSources: vi.fn(async () => []),
  isPluginToolName: vi.fn(() => false),
}))

const saveConflictFault = vi.hoisted(() => ({ remaining: 0 }))
const sessionStateActual = vi.hoisted(() => ({ module: null }))

export { saveConflictFault }
vi.mock('../../../server/session-state-service.mjs', async (importActual) => {
  const actual = await importActual()
  sessionStateActual.module = actual
  const faultingSavePair = (...args) => {
    if (saveConflictFault.remaining > 0) {
      saveConflictFault.remaining -= 1
      const error = new Error('injected CAS conflict')
      error.errorCode = 'SESSION_STATE_CONFLICT'
      throw error
    }
    return sessionStateActual.module.saveSessionStatePair(...args)
  }
  const delegated = {}
  for (const key of Object.keys(actual)) {
    Object.defineProperty(delegated, key, {
      enumerable: true,
      get() {
        if (key === 'saveSessionStatePair') return faultingSavePair
        const value = sessionStateActual.module?.[key]
        return typeof value === 'function' ? value.bind(sessionStateActual.module) : value
      },
    })
  }
  return delegated
})

export const PINNED_AT = '2026-01-01T00:00:00.000Z'

/** Build the default single user message fixture used across persist tests. */
export function firstMessage() {
  return [{ role: 'user', content: 'hello', timestamp: '2026-01-01T00:00:00.000Z' }]
}

/** Register shared temp-dir, SQLite repository, and agent-manager lifecycle hooks. */
export function setupPersistSessionStateTestEnvironment() {
  let tmpDir
  let previousDataDir
  let database
  let repository
  let agentManager
  let storageModule

  beforeEach(async () => {
    saveConflictFault.remaining = 0
    previousDataDir = process.env.QUICKFORGE_DATA_DIR
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'quickforge-agent-persist-'))
    process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
    await mkdir(path.join(tmpDir, 'workspace'))
    vi.resetModules()
    sessionStateActual.module = await vi.importActual('../../../server/session-state-service.mjs')

    const { initializeSqliteStorage } = await import('../../../server/sqlite/database.mjs')
    const { createSessionStateRepository } = await import('../../../server/sqlite/session-state-repository.mjs')
    const { configureSessionStateService } = await import('../../../server/session-state-service.mjs')
    database = await initializeSqliteStorage({ databasePath: path.join(tmpDir, 'state.sqlite3') })
    repository = createSessionStateRepository(database)
    configureSessionStateService({ repository })

    const { setDefaultWorkspaceRoot } = await import('../../../server/project-config.mjs')
    setDefaultWorkspaceRoot(path.join(tmpDir, 'workspace'))
    agentManager = await import('../../../server/agent-manager.mjs')
    storageModule = await import('../../../server/storage.mjs')
  })

  afterEach(async () => {
    const { configureSessionStateService } = await import('../../../server/session-state-service.mjs')
    configureSessionStateService({ repository: null })
    const { closeSqliteStorage } = await import('../../../server/sqlite/database.mjs')
    await closeSqliteStorage()
    const { flushLogger } = await import('../../../server/utils/logger.mjs')
    flushLogger()
    if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previousDataDir
    await rm(tmpDir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  async function evictSession(sessionId, { messages = firstMessage(), goal = null, compactedUpToIndex = 0 } = {}) {
    const model = { provider: 'cold-provider', id: 'cold-model', api: 'openai-completions', baseUrl: 'http://localhost:9/v1' }
    await storageModule.writeStore('custom-providers', {
      'cold-provider': { id: 'cold-provider', models: [model] },
    })
    const session = await agentManager.createAgent(sessionId, { scope: 'global', model, messages, systemPrompt: '' })
    if (goal) session.goal = goal
    if (compactedUpToIndex) session.contextCompaction = {
      summaryMessage: { role: 'user', content: 'Earlier history summary' },
      compactedUpToIndex,
      sourceMessageCount: messages.length,
    }
    await agentManager.persistSessionState(session)
    await agentManager.destroyAgent(sessionId)
    expect(agentManager.getSessionState(sessionId)).toBeNull()
    expect(session.agent.continue).not.toHaveBeenCalled()
    expect(session.agent.prompt).not.toHaveBeenCalled()
    return session
  }

  return {
    get database() {
      return database
    },
    get repository() {
      return repository
    },
    get agentManager() {
      return agentManager
    },
    get storageModule() {
      return storageModule
    },
    saveConflictFault,
    evictSession,
  }
}
