import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

class MockAgent {
  static instances = []

  constructor(options = {}) {
    MockAgent.instances.push(this)
    this.state = {
      ...(options.initialState || {}),
      messages: [],
      pendingToolCalls: new Set(),
      isStreaming: false,
    }
    this.listeners = new Set()
    this.signal = new AbortController().signal
    this.abort = vi.fn()
    this.waitForIdle = vi.fn(async () => {})
    this.continue = vi.fn()
  }

  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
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

const TEN_MINUTES = 10 * 60 * 1000

async function waitFor(predicate, { timeoutMs = 5000 } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await new Promise((resolve) => setImmediate(resolve))
  }
  return predicate()
}

describe('bot session idle recycling (memory cut #1)', () => {
  let tmpDir
  let previousDataDir
  let database
  let repository

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    previousDataDir = process.env.QUICKFORGE_DATA_DIR
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'qf-bot-idle-'))
    process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
    await mkdir(path.join(tmpDir, 'workspace'))
    MockAgent.instances = []
    vi.resetModules()

    const { initializeSqliteStorage } = await import('../../server/sqlite/database.mjs')
    const { createSessionStateRepository } = await import('../../server/sqlite/session-state-repository.mjs')
    const { configureSessionStateService } = await import('../../server/session-state-service.mjs')
    database = await initializeSqliteStorage({ databasePath: path.join(tmpDir, 'state.sqlite3') })
    repository = createSessionStateRepository(database)
    configureSessionStateService({ repository })
  })

  afterEach(async () => {
    const { configureSessionStateService } = await import('../../server/session-state-service.mjs')
    configureSessionStateService({ repository: null })
    const { closeSqliteStorage } = await import('../../server/sqlite/database.mjs')
    await closeSqliteStorage()
    vi.useRealTimers()
    const { flushLogger } = await import('../../server/utils/logger.mjs')
    flushLogger()
    if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previousDataDir
    await rm(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {})
    vi.restoreAllMocks()
  })

  /**
   * 建一个真实 bot（记录 + 会话），返回 sessionId。
   * 消息预置一条并立即落盘：空会话在 persist 时会被清理（见
   * agent-persistence.mjs「Empty sessions are cleaned up」），而 createAgent
   * 只在「创建时就带消息」的路径落盘——这里 ensure 路径没有，所以显式
   * persistSessionState 一次，hasSession 的存续性断言才有对象。
   */
  async function seedBotSession(name = 'idle-bot') {
    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(path.join(tmpDir, 'workspace'))

    const { saveBotRecord, normalizeBotRecord } = await import('../../server/bots.mjs')
    const base = normalizeBotRecord({ name })
    const bot = await saveBotRecord(base)

    const { ensureBotSession } = await import('../../server/bot-session.mjs')
    const ensured = await ensureBotSession(bot)

    const { agentSessions } = await import('../../server/agent-session-store.mjs')
    const session = agentSessions.get(ensured.sessionId)
    session.agent.state.messages.push({ role: 'user', content: [{ type: 'text', text: '[心跳] hello' }] })
    const { persistSessionState } = await import('../../server/agent-manager.mjs')
    await persistSessionState(session)

    return ensured.sessionId
  }

  it('destroys a bot session after ten idle minutes while storage keeps it', async () => {
    const sessionId = await seedBotSession()
    const { agentSessions } = await import('../../server/agent-session-store.mjs')
    const { hasSession } = await import('../../server/storage.mjs')

    expect(agentSessions.has(sessionId)).toBe(true)
    expect(await hasSession(sessionId)).toBe(true)

    await vi.advanceTimersByTimeAsync(TEN_MINUTES + 1000)

    expect(await waitFor(() => agentSessions.has(sessionId) === false)).toBe(true)
    expect(await hasSession(sessionId)).toBe(true)
  })

  it('keeps the bot session alive while SSE activity keeps touching it', async () => {
    const sessionId = await seedBotSession()
    const { agentSessions } = await import('../../server/agent-session-store.mjs')
    const { touchSession } = await import('../../server/agent-idle-recycler.mjs')

    await vi.advanceTimersByTimeAsync(TEN_MINUTES / 2)
    expect(touchSession(sessionId)).toBe(true)

    await vi.advanceTimersByTimeAsync(TEN_MINUTES / 2)
    expect(agentSessions.has(sessionId)).toBe(true)
    expect(touchSession(sessionId)).toBe(true)

    await vi.advanceTimersByTimeAsync(TEN_MINUTES / 2)
    expect(agentSessions.has(sessionId)).toBe(true)
    expect(touchSession(sessionId)).toBe(true)

    await vi.advanceTimersByTimeAsync(TEN_MINUTES / 2 - 1000)
    expect(agentSessions.has(sessionId)).toBe(true)
  })

  it('spares a running bot session from idle destruction', async () => {
    const sessionId = await seedBotSession()
    const { agentSessions } = await import('../../server/agent-session-store.mjs')
    const session = agentSessions.get(sessionId)

    session.status = 'running'
    await vi.advanceTimersByTimeAsync(TEN_MINUTES + 1000)
    expect(agentSessions.has(sessionId)).toBe(true)
  })

  it('does not inherit a legacy idleRetention always exemption when restoring a bot session', async () => {
    const sessionId = await seedBotSession()

    const { saveSessionBody } = await import('../../server/session-state-service.mjs')
    await saveSessionBody(sessionId, { idleRetention: 'always' })

    const { readSessionStateRecord } = await import('../../server/session-state-service.mjs')
    expect(readSessionStateRecord(sessionId)?.state?.idleRetention).toBe('always')

    const { agentSessions } = await import('../../server/agent-session-store.mjs')
    const { destroyAgent, restoreAgent } = await import('../../server/agent-manager.mjs')
    await destroyAgent(sessionId)
    expect(agentSessions.has(sessionId)).toBe(false)

    const restored = await restoreAgent(sessionId)
    expect(restored).toBeTruthy()
    expect(restored.idleRetention).not.toBe('always')

    expect(restored.idleTimer).not.toBeNull()

    await destroyAgent(sessionId)
    const healed = readSessionStateRecord(sessionId)
    expect(healed?.state?.idleRetention).toBeUndefined()
    expect(healed?.metadata?.idleRetention).toBeUndefined()
  })

  it('still inherits idleRetention always for an ordinary (non-bot) session', async () => {
    const sessionId = `manual-${Date.now().toString(36)}`
    const { createAgent, destroyAgent, restoreAgent } = await import('../../server/agent-manager.mjs')

    const session = await createAgent(sessionId, { scope: 'global' })
    expect(session.idleRetention).toBeNull()
    session.agent.state.messages.push({ role: 'user', content: [{ type: 'text', text: 'hi' }] })

    session.idleRetention = 'always'
    const { persistSessionState } = await import('../../server/agent-manager.mjs')
    await persistSessionState(session)

    await destroyAgent(sessionId)

    const restored = await restoreAgent(sessionId)
    expect(restored).toBeTruthy()
    expect(restored.idleRetention).toBe('always')
    expect(restored.idleTimer).toBeNull()
  })
})
