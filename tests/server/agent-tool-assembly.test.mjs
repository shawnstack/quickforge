import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  activeGoalStatus: vi.fn(),
  createGoalReportTool: vi.fn(),
  createGoalControlTools: vi.fn(),
  currentSessionTurnId: vi.fn(),
  deliverBackgroundCommandNotification: vi.fn(),
  createAskUserPromise: vi.fn(),
  agentSessions: new Map(),
}))

vi.mock('../../server/agent-session-store.mjs', () => ({ agentSessions: mocks.agentSessions }))
vi.mock('../../server/agent-subagent-runner.mjs', () => ({ runSubagent: vi.fn() }))
vi.mock('../../server/agent-workflow-runner.mjs', () => ({ runWorkflow: vi.fn() }))
vi.mock('../../server/agent-approval-orchestrator.mjs', () => ({ createAskUserPromise: mocks.createAskUserPromise }))
vi.mock('../../server/tools/index.mjs', () => ({ loadSkillToolContext: vi.fn(async () => ({ globalSkills: [], projectSkills: [] })) }))
vi.mock('../../server/tools/definitions.mjs', () => ({
  askUserTool: { name: 'ask_user' },
  createSkillTools: vi.fn(async () => []),
  globalMemoryTool: { name: 'global_memory' },
  memoryNoteTools: [],
  workspaceTools: [{ name: 'ask_user' }, { name: 'todo_write' }, { name: 'read_file' }],
}))
vi.mock('../../server/mcp/registry.mjs', () => ({ createMcpToolDefinitions: vi.fn(async () => []) }))
vi.mock('../../server/plugins/registry.mjs', () => ({ createPluginToolDefinitions: vi.fn(async () => []) }))
vi.mock('../../server/skills.mjs', () => ({ mergeSkills: vi.fn(() => []) }))
vi.mock('../../server/global-memory.mjs', () => ({ isGlobalMemoryEnabled: vi.fn(async () => false) }))
vi.mock('../../server/working-memory.mjs', () => ({ isWorkingMemoryEnabled: vi.fn(async () => false) }))
vi.mock('../../server/tool-wiring.mjs', () => ({
  wrapToolDefinition: vi.fn((definition) => definition),
  wrapMcpToolDefinition: vi.fn((definition) => definition),
  wrapPluginToolDefinition: vi.fn((definition) => definition),
  sessionSkillsContext: vi.fn(() => ({})),
}))
vi.mock('../../server/approval-store.mjs', () => ({ createCommandToolPermissions: vi.fn(() => ({})) }))
vi.mock('../../server/goal/engine.mjs', () => ({
  activeGoalStatus: mocks.activeGoalStatus,
  createGoalReportTool: mocks.createGoalReportTool,
  createGoalControlTools: mocks.createGoalControlTools,
}))
vi.mock('../../server/agent-turn-ids.mjs', () => ({ currentSessionTurnId: mocks.currentSessionTurnId }))
vi.mock('../../server/agent-background-commands.mjs', () => ({
  deliverBackgroundCommandNotification: mocks.deliverBackgroundCommandNotification,
}))

const { attachTurnIdGetter, appendGoalTools, createServerTools, supportsInteractiveAsk } = await import('../../server/agent-tool-assembly.mjs')

describe('attachTurnIdGetter', () => {
  it('returns the same context object', () => {
    const context = { a: 1 }

    expect(attachTurnIdGetter(context, () => 'turn-1')).toBe(context)
  })

  it('keeps the getter live instead of freezing the value at build time', () => {
    let turn = null
    const context = { a: 1 }

    attachTurnIdGetter(context, () => turn)

    expect(context.turnId).toBeNull()

    turn = 'turn-2'
    expect(context.turnId).toBe('turn-2')
  })

  it('normalizes a falsy getter result to null', () => {
    const context = attachTurnIdGetter({}, () => undefined)

    expect(context.turnId).toBeNull()
  })

  it('leaves the context untouched when no getter is supplied', () => {
    const context = { a: 1 }

    expect(attachTurnIdGetter(context, null)).toBe(context)
    expect(Object.prototype.hasOwnProperty.call(context, 'turnId')).toBe(false)
  })

  it('defines the property as enumerable so it survives serialization of the context', () => {
    const context = attachTurnIdGetter({ a: 1 }, () => 'turn-1')

    expect(Object.keys(context)).toContain('turnId')
  })
})

describe('Bot tool policy', () => {
  it('omits Todo from Bot project workspace tools', async () => {
    const tools = await createServerTools(
      'bot-project',
      { workspaceRoot: '/repo', project: { id: 'bot-project', kind: 'bot' } },
      { globalSkillNames: [], projectSkillNames: [] },
      true,
      () => null,
      {
        includeAskUserTool: false,
        includeMcpTools: false,
        includePluginTools: false,
        includeSkillTools: false,
        parentSessionId: 'bot-session',
        sessionId: 'bot-session',
      },
    )

    expect(tools.map((tool) => tool.name)).toEqual(['global_memory', 'read_file'])
  })

  it('does not append Goal tools to Bot sessions even with an active Goal', () => {
    const session = {
      sessionId: 'bot-session',
      projectContext: { project: { kind: 'bot' } },
      goalEngine: 'v2',
      goal: { phase: 'executing' },
      agent: { state: { tools: [{ name: 'existing' }] } },
    }

    appendGoalTools(session)

    expect(session.agent.state.tools).toEqual([{ name: 'existing' }])
    expect(mocks.createGoalReportTool).not.toHaveBeenCalled()
    expect(mocks.createGoalControlTools).not.toHaveBeenCalled()
  })
})

describe('appendGoalTools', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.activeGoalStatus.mockReturnValue(null)
    mocks.createGoalReportTool.mockReturnValue(null)
    mocks.createGoalControlTools.mockReturnValue([])
  })

  function makeSession(overrides = {}) {
    return {
      sessionId: 'session-1',
      goalEngine: 'legacy',
      goal: null,
      agent: { state: { tools: [{ name: 'existing' }] } },
      ...overrides,
    }
  }

  it('ignores a missing session', () => {
    expect(() => appendGoalTools(null)).not.toThrow()
    expect(mocks.createGoalReportTool).not.toHaveBeenCalled()
  })

  it('skips sessions that carry another source', () => {
    const session = makeSession({ source: 'subagent' })

    appendGoalTools(session)

    expect(mocks.createGoalReportTool).not.toHaveBeenCalled()
    expect(mocks.createGoalControlTools).not.toHaveBeenCalled()
  })

  it('runs for scheduled sessions', () => {
    const session = makeSession({ source: 'scheduled' })
    mocks.activeGoalStatus.mockReturnValue({ status: 'running' })
    mocks.createGoalReportTool.mockReturnValue({ name: 'goal_report' })

    appendGoalTools(session)

    expect(session.agent.state.tools).toContainEqual({ name: 'goal_report' })
  })

  it('bails out when the session has no tool array', () => {
    const session = makeSession({ agent: { state: {} } })

    expect(() => appendGoalTools(session)).not.toThrow()
    expect(mocks.createGoalReportTool).not.toHaveBeenCalled()
  })

  it('mounts the legacy report tool while a goal is active', () => {
    const session = makeSession()
    mocks.activeGoalStatus.mockReturnValue({ status: 'running' })
    mocks.createGoalReportTool.mockReturnValue({ name: 'goal_report' })

    appendGoalTools(session)

    expect(mocks.createGoalReportTool).toHaveBeenCalledWith(session)
    expect(session.agent.state.tools.map((tool) => tool.name)).toEqual(['existing', 'goal_report'])
  })

  it('does not stack a tool that is already mounted', () => {
    const session = makeSession({ agent: { state: { tools: [{ name: 'goal_report' }] } } })
    mocks.activeGoalStatus.mockReturnValue({ status: 'running' })
    mocks.createGoalReportTool.mockReturnValue({ name: 'goal_report' })

    appendGoalTools(session)

    expect(session.agent.state.tools).toHaveLength(1)
  })

  it('skips the report tool entirely when the engine yields none (v2 sessions)', () => {
    const session = makeSession()
    mocks.activeGoalStatus.mockReturnValue({ status: 'running' })
    mocks.createGoalReportTool.mockReturnValue(null)

    appendGoalTools(session)

    expect(session.agent.state.tools.map((tool) => tool.name)).toEqual(['existing'])
  })

  it('does not even consult the report tool when no goal is active', () => {
    const session = makeSession()

    appendGoalTools(session)

    expect(mocks.createGoalReportTool).not.toHaveBeenCalled()
  })

  it('mounts v2 control tools whenever the engine or the goal phase says v2', () => {
    const byEngine = makeSession({ goalEngine: 'v2' })
    const byPhase = makeSession({ goal: { phase: 'executing' } })
    mocks.createGoalControlTools.mockReturnValue([{ name: 'create_goal' }, { name: 'existing' }])

    appendGoalTools(byEngine)
    appendGoalTools(byPhase)

    for (const session of [byEngine, byPhase]) {
      expect(session.agent.state.tools.map((tool) => tool.name)).toEqual(['existing', 'create_goal'])
    }
  })

  it('leaves legacy sessions without control tools', () => {
    const session = makeSession()

    appendGoalTools(session)

    expect(mocks.createGoalControlTools).not.toHaveBeenCalled()
  })
})

describe('ask_user tool assembly', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.agentSessions.clear()
  })

  it('recognizes non-interactive session sources', () => {
    expect(supportsInteractiveAsk(null)).toBe(true)
    expect(supportsInteractiveAsk('web')).toBe(true)
    expect(supportsInteractiveAsk('acp')).toBe(false)
    expect(supportsInteractiveAsk('scheduled')).toBe(false)
  })

  it('mounts ask_user in global chats without a project context', async () => {
    const tools = await createServerTools(
      null,
      null,
      { globalSkillNames: [], projectSkillNames: [] },
      false,
      () => null,
      {
        includeAskUserTool: true,
        includeMcpTools: false,
        includePluginTools: false,
        includeSkillTools: false,
        parentSessionId: 'global-session-1',
        sessionId: 'global-session-1',
      },
    )

    expect(tools.map((tool) => tool.name)).toEqual(['ask_user'])
  })

  it('omits ask_user when includeAskUserTool is false even with a project context', async () => {
    const tools = await createServerTools(
      'proj-1',
      { workspaceRoot: '/repo', project: { id: 'proj-1', name: 'Repo' } },
      { globalSkillNames: [], projectSkillNames: [] },
      true,
      () => null,
      {
        includeAskUserTool: false,
        includeMcpTools: false,
        includePluginTools: false,
        includeSkillTools: false,
        parentSessionId: 'scheduled-session-1',
        sessionId: 'scheduled-session-1',
      },
    )

    expect(tools.map((tool) => tool.name)).toEqual(['todo_write', 'read_file'])
  })

  it('forwards the execute abort signal to createAskUserPromise', async () => {
    const session = { sessionId: 'sess-sig', agent: {} }
    mocks.agentSessions.set('sess-sig', session)
    mocks.createAskUserPromise.mockResolvedValue({ content: [], details: { askId: 'a1', skipped: false } })
    const tools = await createServerTools(
      null,
      null,
      { globalSkillNames: [], projectSkillNames: [] },
      false,
      () => null,
      {
        includeAskUserTool: true,
        includeMcpTools: false,
        includePluginTools: false,
        includeSkillTools: false,
        parentSessionId: 'sess-sig',
        sessionId: 'sess-sig',
      },
    )
    const askTool = tools.find((tool) => tool.name === 'ask_user')
    const controller = new AbortController()
    await askTool.execute('call-1', { question: 'Ready?' }, controller.signal)
    expect(mocks.createAskUserPromise).toHaveBeenCalledWith(session, 'call-1', { question: 'Ready?' }, { signal: controller.signal })
  })
})
