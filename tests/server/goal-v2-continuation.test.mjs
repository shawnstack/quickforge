import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

class MockAgent {
  constructor(options = {}) {
    this.state = {
      ...(options.initialState || {}),
      messages: options.initialState?.messages ? [...options.initialState.messages] : [],
      pendingToolCalls: new Set(),
      isStreaming: false,
    }
    this.beforeToolCall = options.beforeToolCall || null
    this.listeners = new Set()
    this.prompts = []
    this.onPrompt = null
    this.autoEnd = true
    this.signal = undefined
  }

  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async emit(event) {
    for (const listener of [...this.listeners]) await listener(event)
  }

  async prompt(input) {
    this.prompts.push(input)
    this.state.isStreaming = true
    this.state.errorMessage = undefined
    this.signal = new AbortController().signal
    this.state.messages = [...this.state.messages, input]
    await this.emit({ type: 'agent_start' })
    await this.emit({ type: 'message_end', message: input })
    if (this.onPrompt) await this.onPrompt(this, input)
    this.state.isStreaming = false
    if (this.autoEnd) await this.emit({ type: 'agent_end', messages: [] })
  }

  async continue() {}

  abort() {}

  async waitForIdle() {}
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
  isReadOnlyMcpTool: vi.fn(() => false),
  subscribeMcpToolsetChanged: vi.fn(() => () => {}),
}))
vi.mock('../../server/plugins/registry.mjs', () => ({
  callPluginTool: vi.fn(),
  createPluginToolDefinitions: vi.fn(async () => []),
  getEnabledPluginCommandSources: vi.fn(async () => []),
  getEnabledPluginSkillSources: vi.fn(async () => []),
  isPluginToolName: vi.fn(() => false),
}))
vi.mock('../../server/session-utils.mjs', () => ({
  buildSystemPrompt: vi.fn(async () => 'system prompt'),
  generateAiTitle: vi.fn(async () => null),
  generateTitle: vi.fn(() => 'New chat'),
}))

describe('goal v2 deferred continuation and tool approval', () => {
  let tmpDir
  let previousDataDir
  let agentManager
  let database
  let repository

  beforeEach(async () => {
    previousDataDir = process.env.QUICKFORGE_DATA_DIR
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'quickforge-goal-v2-cont-'))
    process.env.QUICKFORGE_DATA_DIR = path.join(tmpDir, 'data')
    await mkdir(path.join(tmpDir, 'workspace'))
    vi.resetModules()

    const { initializeSqliteStorage } = await import('../../server/sqlite/database.mjs')
    const { createSessionStateRepository } = await import('../../server/sqlite/session-state-repository.mjs')
    const { configureSessionStateService } = await import('../../server/session-state-service.mjs')
    database = await initializeSqliteStorage({ databasePath: path.join(tmpDir, 'state.sqlite3') })
    repository = createSessionStateRepository(database)
    configureSessionStateService({ repository })

    const { setDefaultWorkspaceRoot } = await import('../../server/project-config.mjs')
    setDefaultWorkspaceRoot(path.join(tmpDir, 'workspace'))
    agentManager = await import('../../server/agent-manager.mjs')
  })

  afterEach(async () => {
    vi.useRealTimers()
    const { configureSessionStateService } = await import('../../server/session-state-service.mjs')
    configureSessionStateService({ repository: null })
    const { closeSqliteStorage } = await import('../../server/sqlite/database.mjs')
    await closeSqliteStorage()
    const { flushLogger } = await import('../../server/utils/logger.mjs')
    flushLogger()
    if (previousDataDir === undefined) delete process.env.QUICKFORGE_DATA_DIR
    else process.env.QUICKFORGE_DATA_DIR = previousDataDir
    await rm(tmpDir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  async function createSession(sessionId, extra = {}) {
    return agentManager.createAgent(sessionId, {
      scope: 'global',
      model: { provider: 'mock', id: 'mock-model' },
      systemPrompt: '',
      messages: [{ role: 'user', content: 'hello', timestamp: '2026-01-01T00:00:00.000Z' }],
      title: 'Goal v2 continuation session',
      goalEngine: 'v2',
      ...extra,
    })
  }

  function toolByName(session, name) {
    return session.agent.state.tools.find((tool) => tool.name === name)
  }

  it('does not disarm when create_goal is called inside a human turn running longer than 15s, and starts round 1 after the turn persists', async () => {
    const sessionId = 'goal-v2-defer-create'
    const session = await createSession(sessionId)
    let releaseHumanTurn = null
    let goalCreatedResolve = null
    const goalCreated = new Promise((resolve) => { goalCreatedResolve = resolve })
    let turnCount = 0

    session.agent.onPrompt = async () => {
      turnCount += 1
      if (turnCount === 1) {
        await toolByName(session, 'create_goal').execute('call-create', {
          objective: 'Long human turn goal',
          max_goal_rounds: 2,
        })
        goalCreatedResolve()
        await new Promise((resolve) => { releaseHumanTurn = resolve })
      } else {
        session.agent.autoEnd = false
      }
    }

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      await agentManager.runPrompt(sessionId, 'Please execute this multi-step task')
      await goalCreated

      await vi.advanceTimersByTimeAsync(20_000)

      expect(session.goal).toMatchObject({ phase: 'active', activation: 'armed', roundsStarted: 0 })
      expect(session.goalContinuationPending).toBe(false)
      expect(session.goalContinuationAfterTurn).toBe(true)
      expect(session.agent.prompts).toHaveLength(1)

      vi.useRealTimers()
      releaseHumanTurn()

      await vi.waitFor(() => expect(session.goal?.roundsStarted).toBe(1), { timeout: 5_000 })
      await vi.waitFor(() => expect(session.goalRun?.kind).toBe('execution'), { timeout: 5_000 })
      expect(session.goal).toMatchObject({ phase: 'active', activation: 'armed', roundsStarted: 1 })
      expect(session.goalContinuationAfterTurn).toBe(false)
      expect(session.agent.prompts).toHaveLength(2)
    } finally {
      vi.useRealTimers()
      releaseHumanTurn?.()
      session.agent.autoEnd = true
      await agentManager.destroyAgent(sessionId)
    }
  })

  it('defers continuation for update_goal(edit) during a streaming human turn longer than 15s', async () => {
    const sessionId = 'goal-v2-defer-edit'
    const session = await createSession(sessionId)
    let releaseHumanTurn = null
    let editedResolve = null
    const edited = new Promise((resolve) => { editedResolve = resolve })
    let turnCount = 0

    session.agent.onPrompt = async () => {
      turnCount += 1
      if (turnCount === 1) {
        await toolByName(session, 'create_goal').execute('call-create', {
          objective: 'Initial objective',
          max_goal_rounds: 4,
        })
        await toolByName(session, 'update_goal').execute('call-edit-active', {
          goal_id: session.goal.id,
          revision: session.goal.revision,
          action: 'edit',
          objective: 'Updated active objective',
        })
        editedResolve()
        await new Promise((resolve) => { releaseHumanTurn = resolve })
      } else {
        session.agent.autoEnd = false
      }
    }

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      await agentManager.runPrompt(sessionId, 'Create and refine the goal')
      await edited

      await vi.advanceTimersByTimeAsync(20_000)

      expect(session.goal).toMatchObject({ phase: 'active', activation: 'armed', objective: 'Updated active objective' })
      expect(session.goalContinuationPending).toBe(false)
      expect(session.goalContinuationAfterTurn).toBe(true)
      expect(session.agent.prompts).toHaveLength(1)

      vi.useRealTimers()
      releaseHumanTurn()

      await vi.waitFor(() => expect(session.goal?.roundsStarted).toBe(1), { timeout: 5_000 })
      await vi.waitFor(() => expect(session.goalRun?.kind).toBe('execution'), { timeout: 5_000 })
      expect(session.goal).toMatchObject({ phase: 'active', activation: 'armed', objective: 'Updated active objective', roundsStarted: 1 })
    } finally {
      vi.useRealTimers()
      releaseHumanTurn?.()
      session.agent.autoEnd = true
      await agentManager.destroyAgent(sessionId)
    }
  })

  it('cancels deferred continuation and pauses when the human turn is aborted', async () => {
    const sessionId = 'goal-v2-defer-abort'
    const session = await createSession(sessionId)
    let releaseHumanTurn = null
    let goalCreatedResolve = null
    const goalCreated = new Promise((resolve) => { goalCreatedResolve = resolve })

    session.agent.onPrompt = async () => {
      await toolByName(session, 'create_goal').execute('call-create', {
        objective: 'Aborted human turn goal',
        max_goal_rounds: 3,
      })
      goalCreatedResolve()
      await new Promise((resolve) => { releaseHumanTurn = resolve })
    }

    try {
      await agentManager.runPrompt(sessionId, 'Start work then stop')
      await goalCreated
      expect(session.goalContinuationAfterTurn).toBe(true)

      await agentManager.abortRun(sessionId)
      expect(session.goalContinuationAfterTurn).toBe(false)
      expect(session.goal).toMatchObject({ phase: 'paused', activation: 'disarmed' })

      releaseHumanTurn()
      await new Promise((resolve) => setTimeout(resolve, 250))
      expect(session.goalRun).toBeNull()
      expect(session.agent.prompts).toHaveLength(1)
      expect(session.goal).toMatchObject({ phase: 'paused', activation: 'disarmed', roundsStarted: 0 })
    } finally {
      releaseHumanTurn?.()
      await agentManager.destroyAgent(sessionId)
    }
  })

  it('disarms deferred continuation when the human turn ends with an error or fails to persist', async () => {
    const errorSessionId = 'goal-v2-defer-error'
    const errorSession = await createSession(errorSessionId)
    errorSession.agent.onPrompt = async (agent) => {
      await toolByName(errorSession, 'create_goal').execute('call-create', {
        objective: 'Errored human turn goal',
        max_goal_rounds: 3,
      })
      agent.state.errorMessage = 'Upstream stream error'
    }

    try {
      await agentManager.runPrompt(errorSessionId, 'Start work that errors')
      await vi.waitFor(() => expect(errorSession.goal?.activation).toBe('disarmed'), { timeout: 5_000 })
      expect(errorSession.goalContinuationAfterTurn).toBe(false)
      expect(errorSession.goal).toMatchObject({ phase: 'active', activation: 'disarmed', roundsStarted: 0 })
      expect(errorSession.agent.prompts).toHaveLength(1)
    } finally {
      await agentManager.destroyAgent(errorSessionId)
    }

    const persistSessionId = 'goal-v2-defer-persist-fail'
    const persistSession = await createSession(persistSessionId)
    let failNextSave = false
    const { configureSessionStateService } = await import('../../server/session-state-service.mjs')
    const originalSave = repository.save
    configureSessionStateService({
      repository: {
        ...repository,
        save: async (record, options) => {
          if (failNextSave) throw new Error('Simulated SQLite failure')
          return originalSave.call(repository, record, options)
        },
      },
    })

    persistSession.agent.onPrompt = async () => {
      await toolByName(persistSession, 'create_goal').execute('call-create', {
        objective: 'Persist failure goal',
        max_goal_rounds: 3,
      })
      failNextSave = true
    }

    try {
      await agentManager.runPrompt(persistSessionId, 'Start work with persist failure')
      await vi.waitFor(() => expect(persistSession.goal?.activation).toBe('disarmed'), { timeout: 5_000 })
      expect(persistSession.goalContinuationAfterTurn).toBe(false)
      expect(persistSession.goal).toMatchObject({ phase: 'active', activation: 'disarmed', roundsStarted: 0 })
      expect(persistSession.agent.prompts).toHaveLength(1)
    } finally {
      failNextSave = false
      configureSessionStateService({ repository })
      await agentManager.destroyAgent(persistSessionId)
    }
  })

  it('allows get_goal, create_goal and update_goal in beforeToolCall without approval in default access mode', async () => {
    const sessionId = 'goal-v2-before-tool-call-allowlist'
    const session = await createSession(sessionId, {
      accessMode: 'default',
      yoloMode: false,
    })
    const { pendingApprovals } = await import('../../server/approval-store.mjs')
    try {
      for (const name of ['get_goal', 'create_goal', 'update_goal']) {
        const result = await session.agent.beforeToolCall({
          toolCall: { id: `tc-${name}`, name },
          args: {},
        })
        expect(result).toBeUndefined()
      }
      expect(pendingApprovals.size).toBe(0)

      const writeApprovalPromise = session.agent.beforeToolCall({
        toolCall: { id: 'tc-write', name: 'write_file' },
        args: { path: 'a.txt', content: 'x' },
      })
      await vi.waitFor(() => expect(pendingApprovals.has('tc-write')).toBe(true))
      pendingApprovals.get('tc-write').resolve(false)
      await expect(writeApprovalPromise).resolves.toEqual({ block: true, reason: 'User rejected write_file' })
    } finally {
      await agentManager.destroyAgent(sessionId)
    }
  })
})
